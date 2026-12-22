import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import * as crypto from 'node:crypto';
import * as path from 'node:path';
import { Connection, FilterQuery, Model, Types } from 'mongoose';
import {
  formatIdrDecimalString,
  formatIdrDisplay,
  parseIdrDecimalString,
  type AbuseReportAdminDto,
  type AbuseReportSubmitResponseDto,
  type CampaignCategory,
  type CampaignTransparencyDto,
  type CreateAbuseReportInput,
  type CreateUsageReportInput,
  type DailyReportPointDto,
  type PauseCampaignInput,
  type ReportBreakdownItemDto,
  type ReportBreakdownResponseDto,
  type ReportsSummaryDto,
  type ResumeCampaignInput,
  type ReviewUsageReportInput,
  type UpdateAbuseReportInput,
  type UsageReportAdminDto,
  type UsageReportMediaDto,
  type UsageReportOwnerDto,
} from '@smart-sedekah/shared';
import { AuditService } from '../audit/audit.service';
import {
  encryptSensitiveField,
  maskContactString,
} from '../common/crypto/field-crypto.util';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import {
  runInMongoTransaction,
  sessionOpt,
} from '../database/mongo-transaction.util';
import {
  Campaign,
  CampaignDocument,
  DocumentAsset,
  DocumentAssetDocument,
  Donation,
  DonationDocument,
  LedgerEntry,
  LedgerEntryDocument,
  OutboxEvent,
  OutboxEventDocument,
  Payout,
  PayoutDocument,
  Report,
  ReportDocument,
  User,
  UserDocument,
  VerificationLog,
  VerificationLogDocument,
} from '../database/schemas';
import { OutboxProcessorService } from '../notifications/outbox-processor.service';
import { toBigIntSafe } from '../payments/midtrans.util';
import { applyDocumentWatermark } from '../storage/watermark.util';
import { AnalyticsService } from '../system/analytics.service';
import {
  FileInspectionError,
  inspectUploadedFile,
} from '../storage/file-inspector.util';
import { MalwareScannerService } from '../storage/malware-scanner.service';
import {
  ObjectStorageService,
  resolvePublicMediaUrl,
} from '../storage/object-storage.service';

interface StaffActor {
  id: string;
  email: string;
  displayName: string;
  roles: string[];
}

function makeCaseId(): string {
  const year = new Date().getUTCFullYear();
  const code = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `ABU-${year}-${code}`;
}

function sanitizeFileName(raw: string): string {
  const base = path.basename(raw.trim() || 'bukti-penggunaan.pdf');
  return base.replace(/[^a-zA-Z0-9._\-\s]/g, '_').slice(0, 140) || 'bukti.pdf';
}

function mimeToExt(mimeType: string): string {
  if (mimeType === 'application/pdf') return '.pdf';
  if (mimeType === 'image/png') return '.png';
  return '.jpg';
}

function enumerateDateKeys(fromStr: string, toStr: string): string[] {
  const out: string[] = [];
  const start = new Date(`${fromStr}T00:00:00.000Z`);
  const end = new Date(`${toStr}T00:00:00.000Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return out;
  }
  const cursor = new Date(start.getTime());
  let guard = 0;
  while (cursor <= end && guard < 366) {
    out.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    guard += 1;
  }
  return out;
}

@Injectable()
export class ReportsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Report.name)
    private readonly reportModel: Model<ReportDocument>,
    @InjectModel(Campaign.name)
    private readonly campaignModel: Model<CampaignDocument>,
    @InjectModel(Payout.name)
    private readonly payoutModel: Model<PayoutDocument>,
    @InjectModel(Donation.name)
    private readonly donationModel: Model<DonationDocument>,
    @InjectModel(LedgerEntry.name)
    private readonly ledgerModel: Model<LedgerEntryDocument>,
    @InjectModel(DocumentAsset.name)
    private readonly documentModel: Model<DocumentAssetDocument>,
    @InjectModel(VerificationLog.name)
    private readonly verificationLogModel: Model<VerificationLogDocument>,
    @InjectModel(OutboxEvent.name)
    private readonly outboxModel: Model<OutboxEventDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly storageService: ObjectStorageService,
    private readonly malwareScanner: MalwareScannerService,
    private readonly outboxProcessor: OutboxProcessorService,
    private readonly auditService: AuditService,
    private readonly analytics: AnalyticsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async findCampaignByIdOrSlug(
    idOrSlug: string,
  ): Promise<CampaignDocument | null> {
    const query: FilterQuery<CampaignDocument> = Types.ObjectId.isValid(idOrSlug)
      ? { $or: [{ _id: new Types.ObjectId(idOrSlug) }, { slug: idOrSlug }] }
      : { slug: idOrSlug.trim().toLowerCase() };
    return this.campaignModel.findOne(query);
  }

  // ==================== U08 TRANSPARANSI PUBLIK ====================

  async getPublicTransparency(
    idOrSlug: string,
  ): Promise<CampaignTransparencyDto> {
    const campaign = await this.findCampaignByIdOrSlug(idOrSlug);
    if (!campaign || campaign.status === 'DRAFT' || campaign.status === 'REJECTED') {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const [paidPayouts, approvedReports] = await Promise.all([
      this.payoutModel
        .find({ campaignId: campaign._id, status: 'PAID' })
        .sort({ reconciledAt: -1, updatedAt: -1 })
        .lean(),
      this.reportModel
        .find({
          campaignId: campaign._id,
          type: 'USAGE_REPORT',
          publicApproved: true,
          status: 'APPROVED',
        })
        .sort({ spentAt: -1 })
        .lean(),
    ]);

    const approvedUsageIdr = approvedReports.reduce(
      (acc, r) => acc + toBigIntSafe(r.amountIdr),
      0n,
    );

    // STRICT WHITELIST: tidak pernah mengekspos nomor rekening, bankReference, bukti privat, atau identitas sensitif
    return {
      campaignId: String(campaign._id),
      slug: campaign.slug,
      title: campaign.title,
      raisedIdr: formatIdrDecimalString(toBigIntSafe(campaign.raisedIdr)),
      paidOutIdr: formatIdrDecimalString(toBigIntSafe(campaign.paidOutIdr)),
      approvedUsageIdr: formatIdrDecimalString(approvedUsageIdr),
      disbursements: paidPayouts.map((p) => ({
        id: String(p._id),
        disbursedAt: new Date(
          p.reconciledAt || p.transferredAt || p.updatedAt,
        ).toISOString(),
        amountIdr: formatIdrDecimalString(toBigIntSafe(p.amountIdr)),
        recipientLabelMasked: p.recipientLabelMasked,
      })),
      usageReports: approvedReports.map((r) => ({
        id: String(r._id),
        spentAt: new Date(r.spentAt || r.createdAt).toISOString(),
        amountIdr: formatIdrDecimalString(toBigIntSafe(r.amountIdr)),
        publicSummary: r.publicSummary || r.summary,
        publicMediaUrls: (r.publicMediaKeys || []).map((key) =>
          resolvePublicMediaUrl(key),
        ),
        approvedAt: new Date(r.reviewedAt || r.updatedAt).toISOString(),
      })),
    };
  }

  // ==================== U08 LAPORAN PENGGUNAAN (PENGGALANG) ====================

  async createUsageReport(
    campaignId: string,
    ownerId: string,
    input: CreateUsageReportInput,
    requestId: string,
  ): Promise<UsageReportOwnerDto> {
    if (!Types.ObjectId.isValid(campaignId)) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }
    const campaign = await this.campaignModel.findById(campaignId).lean();
    if (!campaign || String(campaign.ownerId) !== ownerId) {
      throw new ForbiddenException({
        code: 'CAMPAIGN_OWNERSHIP_REQUIRED',
        message: 'Hanya pemilik kampanye yang dapat mengirim laporan penggunaan dana',
      });
    }

    const amountIdr = parseIdrDecimalString(input.amountIdr);
    const report = await this.reportModel.create({
      campaignId: campaign._id,
      type: 'USAGE_REPORT',
      reporterId: new Types.ObjectId(ownerId),
      spentAt: new Date(input.spentAt),
      amountIdr,
      summary: input.summary,
      publicSummary: input.publicSummary?.trim() || null,
      status: 'SUBMITTED',
      proofDocumentIds: [],
      publicPhotoDocumentIds: [],
      publicMediaKeys: [],
      publicApproved: false,
    });

    await this.auditService.record({
      actorId: ownerId,
      actorType: 'USER',
      action: 'USAGE_REPORT_DRAFT_CREATED',
      resourceType: 'usage_report',
      resourceId: String(report._id),
      outcome: 'SUCCESS',
      requestId,
      changes: {
        campaignId,
        amountIdr: formatIdrDecimalString(amountIdr),
      },
    });

    return this.hydrateOwnerUsageReport(report.toObject(), campaign.title);
  }

  async uploadUsageReportMedia(params: {
    reportId: string;
    ownerId: string;
    visibility: 'PRIVATE' | 'PUBLIC_PHOTO';
    fileName: string;
    mimeType: string;
    buffer: Buffer;
    requestId: string;
  }): Promise<UsageReportMediaDto> {
    const {
      reportId,
      ownerId,
      visibility,
      fileName,
      mimeType,
      buffer,
      requestId,
    } = params;

    if (!Types.ObjectId.isValid(reportId)) {
      throw new NotFoundException({
        code: 'USAGE_REPORT_NOT_FOUND',
        message: 'Laporan penggunaan tidak ditemukan',
      });
    }

    const report = await this.reportModel.findById(reportId);
    if (!report || report.type !== 'USAGE_REPORT') {
      throw new NotFoundException({
        code: 'USAGE_REPORT_NOT_FOUND',
        message: 'Laporan penggunaan tidak ditemukan',
      });
    }

    const campaign = await this.campaignModel.findById(report.campaignId).lean();
    if (!campaign || String(campaign.ownerId) !== ownerId) {
      throw new ForbiddenException({
        code: 'USAGE_REPORT_OWNERSHIP_REQUIRED',
        message: 'Anda tidak berwenang mengunggah bukti pada laporan ini',
      });
    }
    if (report.status === 'APPROVED') {
      throw new ConflictException({
        code: 'USAGE_REPORT_ALREADY_APPROVED',
        message: 'Laporan yang sudah disetujui dan terbit tidak dapat diubah',
      });
    }

    const safeName = sanitizeFileName(fileName);
    const isPublicPhoto = visibility === 'PUBLIC_PHOTO';
    let inspection;
    try {
      inspection = inspectUploadedFile({
        buffer,
        fileName: safeName,
        declaredMimeType: mimeType,
        isPublicPhoto,
      });
    } catch (err) {
      throw new BadRequestException({
        code: err instanceof FileInspectionError ? err.code : 'FILE_INVALID',
        message:
          err instanceof Error
            ? err.message
            : 'Berkas bukti laporan tidak valid',
      });
    }

    const objectKey = `usage/${reportId}/${crypto.randomUUID()}${mimeToExt(inspection.detectedMimeType)}`;
    await this.storageService.putQuarantine(objectKey, inspection.cleanedBuffer);
    const scanResult = await this.malwareScanner.scanBuffer(
      inspection.cleanedBuffer,
      inspection.detectedMimeType,
    );

    if (scanResult.status === 'INFECTED') {
      await this.storageService.deleteQuarantine(objectKey);
      throw new UnprocessableEntityException({
        code: 'DOCUMENT_INFECTED',
        message:
          scanResult.reason ||
          'Berkas ditolak karena gagal pemeriksaan keamanan malware',
      });
    }

    if (scanResult.status === 'CLEAN') {
      await this.storageService.promoteToPrivateEncrypted(
        objectKey,
        objectKey,
        inspection.cleanedBuffer,
      );
    }

    const now = new Date();
    const doc = await this.documentModel.create({
      ownerId: new Types.ObjectId(ownerId),
      campaignId: report.campaignId,
      version: campaign.version,
      visibility,
      docType: 'DOCUMENTATION',
      purpose: isPublicPhoto ? 'USAGE_REPORT_PUBLIC' : 'USAGE_REPORT_PROOF',
      originalFileName: safeName,
      objectKey,
      storageArea: scanResult.status === 'CLEAN' ? 'private' : 'quarantine',
      mimeType: inspection.detectedMimeType,
      sizeBytes: inspection.cleanedBuffer.length,
      checksumSha256: inspection.checksumSha256,
      uploadStatus: 'UPLOADED',
      scanStatus: scanResult.status,
      scanError: scanResult.status === 'PENDING' ? scanResult.reason || null : null,
      isEncryptedAtRest: true,
      uploadedAt: now,
      scannedAt: scanResult.status === 'CLEAN' ? now : null,
      retentionUntil: new Date(
        now.getTime() + this.config.documentRetentionDays * 24 * 60 * 60 * 1000,
      ),
    });

    if (isPublicPhoto) {
      report.publicPhotoDocumentIds.push(doc._id);
    } else {
      report.proofDocumentIds.push(doc._id);
    }
    await report.save();

    await this.auditService.record({
      actorId: ownerId,
      actorType: 'USER',
      action: 'USAGE_REPORT_MEDIA_UPLOADED',
      resourceType: 'usage_report',
      resourceId: reportId,
      outcome: 'SUCCESS',
      requestId,
      changes: {
        documentId: String(doc._id),
        visibility,
        scanStatus: scanResult.status,
      },
    });

    return {
      documentId: String(doc._id),
      fileName: safeName,
      visibility,
      scanStatus: scanResult.status,
      publicUrl: null,
    };
  }

  async submitUsageReportForReview(
    reportId: string,
    ownerId: string,
    requestId: string,
  ): Promise<UsageReportOwnerDto> {
    if (!Types.ObjectId.isValid(reportId)) {
      throw new NotFoundException({
        code: 'USAGE_REPORT_NOT_FOUND',
        message: 'Laporan penggunaan tidak ditemukan',
      });
    }
    const report = await this.reportModel.findById(reportId);
    if (!report || report.type !== 'USAGE_REPORT') {
      throw new NotFoundException({
        code: 'USAGE_REPORT_NOT_FOUND',
        message: 'Laporan penggunaan tidak ditemukan',
      });
    }
    const campaign = await this.campaignModel.findById(report.campaignId).lean();
    if (!campaign || String(campaign.ownerId) !== ownerId) {
      throw new ForbiddenException({
        code: 'USAGE_REPORT_OWNERSHIP_REQUIRED',
        message: 'Anda tidak berwenang mengirim laporan ini',
      });
    }

    const cleanProofCount = await this.documentModel.countDocuments({
      _id: { $in: report.proofDocumentIds || [] },
      scanStatus: 'CLEAN',
    });
    if (cleanProofCount < 1) {
      throw new BadRequestException({
        code: 'USAGE_REPORT_PROOF_REQUIRED',
        message:
          'Minimal satu berkas bukti privat yang lolos pemindaian (CLEAN) wajib dilampirkan sebelum mengirim laporan',
      });
    }

    report.status = 'UNDER_REVIEW';
    await report.save();

    await this.auditService.record({
      actorId: ownerId,
      actorType: 'USER',
      action: 'USAGE_REPORT_SUBMITTED',
      resourceType: 'usage_report',
      resourceId: reportId,
      outcome: 'SUCCESS',
      requestId,
    });

    return this.hydrateOwnerUsageReport(report.toObject(), campaign.title);
  }

  async listOwnerUsageReports(
    campaignId: string,
    ownerId: string,
  ): Promise<UsageReportOwnerDto[]> {
    if (!Types.ObjectId.isValid(campaignId)) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }
    const campaign = await this.campaignModel.findById(campaignId).lean();
    if (!campaign || String(campaign.ownerId) !== ownerId) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }
    const reports = await this.reportModel
      .find({ campaignId: campaign._id, type: 'USAGE_REPORT' })
      .sort({ createdAt: -1 })
      .lean();
    return Promise.all(
      reports.map((r) => this.hydrateOwnerUsageReport(r, campaign.title)),
    );
  }

  // ==================== U08 / A06 TINJAUAN ADMIN ====================

  async listAdminUsageReports(params: {
    status?: string;
    campaignId?: string;
  }): Promise<UsageReportAdminDto[]> {
    const filter: FilterQuery<ReportDocument> = { type: 'USAGE_REPORT' };
    if (params.status && params.status.trim()) {
      filter.status = params.status.trim().toUpperCase();
    }
    if (params.campaignId && Types.ObjectId.isValid(params.campaignId)) {
      filter.campaignId = new Types.ObjectId(params.campaignId);
    }

    const docs = await this.reportModel
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    const results: UsageReportAdminDto[] = [];
    for (const r of docs) {
      const campaign = await this.campaignModel.findById(r.campaignId).lean();
      const owner = campaign
        ? await this.userModel
            .findById(campaign.ownerId)
            .select('displayName email')
            .lean()
        : null;
      const base = await this.hydrateOwnerUsageReport(r, campaign?.title);
      const approvedSiblings = await this.reportModel
        .find({
          campaignId: r.campaignId,
          type: 'USAGE_REPORT',
          publicApproved: true,
          status: 'APPROVED',
        })
        .select('amountIdr')
        .lean();
      const approvedSum = approvedSiblings.reduce(
        (acc, s) => acc + toBigIntSafe(s.amountIdr),
        0n,
      );
      const paidOut = toBigIntSafe(campaign?.paidOutIdr);
      const remaining = paidOut > approvedSum ? paidOut - approvedSum : 0n;

      results.push({
        ...base,
        ownerId: campaign ? String(campaign.ownerId) : '',
        ownerDisplayName: owner?.displayName || 'Penggalang',
        ownerEmail: owner?.email || '-',
        campaignPaidOutIdr: formatIdrDecimalString(paidOut),
        campaignApprovedUsageIdr: formatIdrDecimalString(approvedSum),
        remainingReportableIdr: formatIdrDecimalString(remaining),
        reviewedByStaffId: r.reviewedByStaffId
          ? String(r.reviewedByStaffId)
          : null,
      });
    }

    return results;
  }

  async renderUsageReportProofPreview(
    reportId: string,
    documentId: string,
    actor: StaffActor,
    requestId: string,
  ): Promise<{ buffer: Buffer; contentType: string; watermarkText: string }> {
    if (!Types.ObjectId.isValid(reportId) || !Types.ObjectId.isValid(documentId)) {
      throw new NotFoundException({
        code: 'USAGE_PROOF_NOT_FOUND',
        message: 'Bukti laporan penggunaan tidak ditemukan',
      });
    }
    const report = await this.reportModel.findById(reportId).lean();
    if (
      !report ||
      report.type !== 'USAGE_REPORT' ||
      !report.proofDocumentIds.some((id) => String(id) === documentId)
    ) {
      throw new NotFoundException({
        code: 'USAGE_PROOF_NOT_FOUND',
        message: 'Bukti laporan penggunaan tidak ditemukan',
      });
    }
    const doc = await this.documentModel.findById(documentId).lean();
    if (!doc || doc.scanStatus !== 'CLEAN') {
      throw new NotFoundException({
        code: 'USAGE_PROOF_NOT_AVAILABLE',
        message: 'Bukti belum lolos pemindaian',
      });
    }
    const plainBytes = await this.storageService.readPrivateDecrypted(
      doc.objectKey,
    );
    const watermarkText = `BUKTI PENGGUNAAN | ${actor.email} | ${new Date().toISOString()} | ${requestId.slice(0, 8)}`;
    const watermarked = await applyDocumentWatermark({
      buffer: plainBytes,
      mimeType: doc.mimeType,
      watermarkText,
    });
    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'USAGE_REPORT_PROOF_PREVIEW',
      resourceType: 'document',
      resourceId: documentId,
      outcome: 'SUCCESS',
      requestId,
      changes: { reportId },
    });
    return {
      buffer: watermarked.buffer,
      contentType: watermarked.contentType,
      watermarkText,
    };
  }

  /**
   * PRD 4.1 U08 & A06:
   * "Total laporan yang disetujui tidak boleh melebihi dana tersalurkan.
   *  Publik hanya melihat ringkasan yang disetujui dan media yang sudah disamarkan."
   */
  async reviewUsageReport(
    reportId: string,
    input: ReviewUsageReportInput,
    actor: StaffActor,
    requestId: string,
  ): Promise<UsageReportAdminDto> {
    if (!Types.ObjectId.isValid(reportId)) {
      throw new NotFoundException({
        code: 'USAGE_REPORT_NOT_FOUND',
        message: 'Laporan penggunaan tidak ditemukan',
      });
    }

    const report = await this.reportModel.findById(reportId).lean();
    if (!report || report.type !== 'USAGE_REPORT') {
      throw new NotFoundException({
        code: 'USAGE_REPORT_NOT_FOUND',
        message: 'Laporan penggunaan tidak ditemukan',
      });
    }
    if (report.status === 'APPROVED' || report.status === 'REJECTED') {
      throw new ConflictException({
        code: 'USAGE_REPORT_ALREADY_DECIDED',
        message: `Laporan penggunaan sudah diputuskan (${report.status})`,
      });
    }

    const campaign = await this.campaignModel.findById(report.campaignId).lean();
    const owner = campaign
      ? await this.userModel.findById(campaign.ownerId).select('email').lean()
      : null;

    if (!campaign || !owner) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const now = new Date();
    const reportAmount = toBigIntSafe(report.amountIdr);

    if (input.action === 'APPROVE') {
      // Promosikan hanya media publik (PUBLIC_PHOTO ter-strip EXIF), TIDAK PERNAH bukti privat
      const publicDocs =
        report.publicPhotoDocumentIds?.length > 0
          ? await this.documentModel
              .find({
                _id: { $in: report.publicPhotoDocumentIds },
                visibility: 'PUBLIC_PHOTO',
                scanStatus: 'CLEAN',
              })
              .lean()
          : [];

      const promotedMediaKeys: string[] = [];
      for (const pubDoc of publicDocs) {
        const ext = mimeToExt(pubDoc.mimeType);
        const approvedKey = `approved/usage/${String(report._id)}/${String(pubDoc._id)}${ext}`;
        const rawBytes = await this.storageService.readPrivateDecrypted(
          pubDoc.objectKey,
        );
        const storedRef = await this.storageService.putPublicDerivative(
          approvedKey,
          rawBytes,
          pubDoc.mimeType,
        );
        promotedMediaKeys.push(storedRef);
      }

      await runInMongoTransaction(this.connection, async (session) => {
        // Lock kampanye agar dua persetujuan laporan bersamaan tidak bisa melebihi paidOutIdr
        const lockedCampaign = await this.campaignModel.findOneAndUpdate(
          { _id: campaign._id },
          { $inc: { balanceLockVersion: 1 } },
          { new: true, ...sessionOpt(session) },
        );
        const paidOutIdr = toBigIntSafe(lockedCampaign?.paidOutIdr);

        const approvedReports = await this.reportModel
          .find({
            campaignId: campaign._id,
            type: 'USAGE_REPORT',
            publicApproved: true,
            status: 'APPROVED',
          })
          .select('amountIdr')
          .session(session ?? null)
          .lean();

        const currentApprovedTotal = approvedReports.reduce(
          (sum, r) => sum + toBigIntSafe(r.amountIdr),
          0n,
        );

        if (currentApprovedTotal + reportAmount > paidOutIdr) {
          throw new BadRequestException({
            code: 'USAGE_EXCEEDS_DISBURSED',
            message: `Total laporan yang disetujui (${formatIdrDisplay(currentApprovedTotal + reportAmount)}) tidak boleh melebihi dana tersalurkan (${formatIdrDisplay(paidOutIdr)})`,
            details: {
              paidOutIdr: formatIdrDecimalString(paidOutIdr),
              currentApprovedTotalIdr:
                formatIdrDecimalString(currentApprovedTotal),
              requestedReportIdr: formatIdrDecimalString(reportAmount),
            },
          });
        }

        const updated = await this.reportModel.findOneAndUpdate(
          {
            _id: report._id,
            status: { $in: ['SUBMITTED', 'UNDER_REVIEW'] },
          },
          {
            $set: {
              status: 'APPROVED',
              publicApproved: true,
              publicSummary: input.publicSummary!.trim(),
              publicMediaKeys: promotedMediaKeys,
              reviewedByStaffId: new Types.ObjectId(actor.id),
              reviewedAt: now,
              reviewNote: input.reviewNote?.trim() || null,
            },
          },
          { new: true, ...sessionOpt(session) },
        );
        if (!updated) {
          throw new ConflictException({
            code: 'USAGE_REPORT_CONCURRENT_UPDATE',
            message: 'Status laporan berubah secara bersamaan',
          });
        }

        await this.outboxModel.create(
          [
            {
              eventKey: `usage-report:${String(report._id)}:approved`,
              eventType: 'CAMPAIGN_NOTIFICATION',
              payload: {
                userId: String(campaign.ownerId),
                userEmail: owner.email,
                type: 'USAGE_REPORT_APPROVED',
                title: `Laporan Penggunaan ${formatIdrDisplay(reportAmount)} Diterbitkan`,
                message: `Ringkasan publik laporan penggunaan dana kampanye "${campaign.title}" telah disetujui dan tampil di halaman transparansi.`,
                campaignId: String(campaign._id),
                campaignVersion: campaign.version,
              },
              status: 'PENDING',
              attempts: 0,
              nextRunAt: now,
            },
          ],
          sessionOpt(session),
        );
      });

      await this.outboxProcessor.processPending();

      await this.analytics.recordServerEvent({
        eventName: 'update_published',
        actorId: actor.id,
        entityId: reportId,
        status: 'APPROVED',
      });

      await this.auditService.record({
        actorId: actor.id,
        actorType: 'STAFF',
        actorRoles: actor.roles,
        action: 'USAGE_REPORT_APPROVED_PUBLIC',
        resourceType: 'usage_report',
        resourceId: reportId,
        outcome: 'SUCCESS',
        requestId,
        changes: {
          campaignId: String(campaign._id),
          amountIdr: formatIdrDecimalString(reportAmount),
        },
      });
    } else {
      await this.reportModel.updateOne(
        { _id: report._id },
        {
          $set: {
            status: 'REJECTED',
            publicApproved: false,
            reviewedByStaffId: new Types.ObjectId(actor.id),
            reviewedAt: now,
            reviewNote: input.reviewNote!.trim(),
          },
        },
      );

      await this.outboxModel.create({
        eventKey: `usage-report:${String(report._id)}:rejected:${now.getTime()}`,
        eventType: 'CAMPAIGN_NOTIFICATION',
        payload: {
          userId: String(campaign.ownerId),
          userEmail: owner.email,
          type: 'USAGE_REPORT_REJECTED',
          title: `Laporan Penggunaan Dana Perlu Perbaikan`,
          message: `Laporan penggunaan dana (${formatIdrDisplay(reportAmount)}) untuk "${campaign.title}" belum disetujui: ${input.reviewNote!.trim()}`,
          campaignId: String(campaign._id),
          campaignVersion: campaign.version,
        },
        status: 'PENDING',
        attempts: 0,
        nextRunAt: now,
      });
      await this.outboxProcessor.processPending();

      await this.auditService.record({
        actorId: actor.id,
        actorType: 'STAFF',
        actorRoles: actor.roles,
        action: 'USAGE_REPORT_REJECTED',
        resourceType: 'usage_report',
        resourceId: reportId,
        outcome: 'SUCCESS',
        reason: input.reviewNote!.trim(),
        requestId,
      });
    }

    const list = await this.listAdminUsageReports({
      campaignId: String(campaign._id),
    });
    return list.find((item) => item.id === reportId)!;
  }

  // ==================== A02a LAPORAN PENYALAHGUNAAN & JEDA KAMPANYE ====================

  async submitAbuseReport(params: {
    idOrSlug: string;
    reporterId: string | null;
    input: CreateAbuseReportInput;
    requestId: string;
  }): Promise<AbuseReportSubmitResponseDto> {
    const campaign = await this.findCampaignByIdOrSlug(params.idOrSlug);
    if (!campaign || campaign.status === 'DRAFT') {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const caseId = makeCaseId();
    const encryptedContact = params.input.reporterContact?.trim()
      ? encryptSensitiveField(
          params.input.reporterContact.trim(),
          this.config.storageEncryptionKeyHex,
        )
      : null;
    const maskedContact = params.input.reporterContact?.trim()
      ? maskContactString(params.input.reporterContact.trim())
      : null;

    const doc = await this.reportModel.create({
      campaignId: campaign._id,
      type: 'ABUSE_REPORT',
      reporterId: params.reporterId
        ? new Types.ObjectId(params.reporterId)
        : null,
      reporterContactEncrypted: encryptedContact,
      reporterContactMasked: maskedContact,
      caseId,
      reasonCategory: params.input.reasonCategory,
      summary: params.input.summary,
      status: 'SUBMITTED',
      publicApproved: false,
    });

    await this.auditService.record({
      actorId: params.reporterId,
      actorType: params.reporterId ? 'USER' : 'SYSTEM',
      action: 'ABUSE_REPORT_SUBMITTED',
      resourceType: 'abuse_report',
      resourceId: String(doc._id),
      outcome: 'SUCCESS',
      requestId: params.requestId,
      changes: {
        caseId,
        campaignId: String(campaign._id),
        reasonCategory: params.input.reasonCategory,
      },
    });

    return {
      caseId,
      campaignId: String(campaign._id),
      status: 'SUBMITTED',
      message: `Laporan Anda telah diterima dengan ID kasus ${caseId}. Tim operasional akan meninjau dan menindaklanjuti laporan ini.`,
      createdAt: new Date(doc.createdAt).toISOString(),
    };
  }

  async listAbuseReports(params: {
    status?: string;
    q?: string;
  }): Promise<AbuseReportAdminDto[]> {
    const filter: FilterQuery<ReportDocument> = { type: 'ABUSE_REPORT' };
    if (params.status && params.status.trim()) {
      filter.status = params.status.trim().toUpperCase();
    }
    if (params.q && params.q.trim()) {
      const rx = new RegExp(
        params.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        'i',
      );
      filter.$or = [{ caseId: rx }, { summary: rx }];
    }

    const docs = await this.reportModel
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    const campIds = docs.map((d) => d.campaignId);
    const campaigns =
      campIds.length > 0
        ? await this.campaignModel
            .find({ _id: { $in: campIds } })
            .select('_id title status')
            .lean()
        : [];
    const campMap = new Map(campaigns.map((c) => [String(c._id), c]));

    return docs.map((d) => {
      const camp = campMap.get(String(d.campaignId));
      return {
        id: String(d._id),
        caseId: d.caseId || String(d._id),
        campaignId: String(d.campaignId),
        campaignTitle: camp?.title || 'Kampanye',
        campaignStatus: camp?.status || 'PAUSED',
        reasonCategory: d.reasonCategory || 'LAINNYA',
        summary: d.summary,
        reporterId: d.reporterId ? String(d.reporterId) : null,
        reporterContactMasked: d.reporterContactMasked ?? null,
        status: d.status,
        assignedStaffId: d.assignedStaffId ? String(d.assignedStaffId) : null,
        followUpNote: d.followUpNote ?? null,
        createdAt: new Date(d.createdAt).toISOString(),
        updatedAt: new Date(d.updatedAt).toISOString(),
      };
    });
  }

  async updateAbuseReport(
    reportId: string,
    input: UpdateAbuseReportInput,
    actor: StaffActor,
    requestId: string,
  ): Promise<AbuseReportAdminDto> {
    if (!Types.ObjectId.isValid(reportId)) {
      throw new NotFoundException({
        code: 'ABUSE_REPORT_NOT_FOUND',
        message: 'Laporan penyalahgunaan tidak ditemukan',
      });
    }

    const updated = await this.reportModel.findOneAndUpdate(
      { _id: new Types.ObjectId(reportId), type: 'ABUSE_REPORT' },
      {
        $set: {
          status: input.status,
          followUpNote: input.followUpNote,
          assignedStaffId: new Types.ObjectId(actor.id),
          reviewedByStaffId: new Types.ObjectId(actor.id),
          reviewedAt: new Date(),
        },
      },
      { new: true },
    );

    if (!updated) {
      throw new NotFoundException({
        code: 'ABUSE_REPORT_NOT_FOUND',
        message: 'Laporan penyalahgunaan tidak ditemukan',
      });
    }

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'ABUSE_REPORT_UPDATED',
      resourceType: 'abuse_report',
      resourceId: reportId,
      outcome: 'SUCCESS',
      reason: input.followUpNote,
      requestId,
      changes: { caseId: updated.caseId, status: input.status },
    });

    const list = await this.listAbuseReports({ q: updated.caseId || undefined });
    return list.find((item) => item.id === reportId)!;
  }

  /**
   * A02a: Saat Admin menjeda kampanye:
   * - Hentikan pesanan donasi baru (status = PAUSED, publicVersionId disimpan ke pausedPreviousPublicVersionId lalu dikosongkan).
   * - Hentikan pencairan (PayoutsService mengecek status PAUSED).
   * - Simpan alasan, pemilik kasus, tindak lanjut, dan beri tahu penggalang.
   */
  async pauseCampaign(
    campaignId: string,
    input: PauseCampaignInput,
    actor: StaffActor,
    requestId: string,
  ): Promise<{ id: string; status: string; pausedReason: string; pausedAt: string }> {
    if (!Types.ObjectId.isValid(campaignId)) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const campaign = await this.campaignModel.findById(campaignId).lean();
    if (!campaign) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }
    if (campaign.status !== 'ACTIVE') {
      throw new ConflictException({
        code: 'CAMPAIGN_NOT_ACTIVE',
        message: `Hanya kampanye berstatus ACTIVE yang dapat dijeda (saat ini: ${campaign.status})`,
      });
    }

    const owner = await this.userModel
      .findById(campaign.ownerId)
      .select('email')
      .lean();
    const now = new Date();

    await runInMongoTransaction(this.connection, async (session) => {
      const updated = await this.campaignModel.findOneAndUpdate(
        { _id: campaign._id, status: 'ACTIVE' },
        {
          $set: {
            status: 'PAUSED',
            pausedPreviousPublicVersionId: campaign.publicVersionId,
            publicVersionId: null,
            pausedReason: input.reason,
            pausedCaseId: input.caseId?.trim() || null,
            pausedAt: now,
            pausedBy: new Types.ObjectId(actor.id),
          },
        },
        { new: true, ...sessionOpt(session) },
      );
      if (!updated) {
        throw new ConflictException({
          code: 'CAMPAIGN_CONCURRENT_UPDATE',
          message: 'Status kampanye berubah bersamaan',
        });
      }

      if (input.caseId?.trim()) {
        await this.reportModel.updateOne(
          { caseId: input.caseId.trim(), type: 'ABUSE_REPORT' },
          {
            $set: {
              status: 'UNDER_REVIEW',
              assignedStaffId: new Types.ObjectId(actor.id),
              followUpNote: input.followUpNote || input.reason,
            },
          },
          sessionOpt(session),
        );
      }

      await this.verificationLogModel.create(
        [
          {
            campaignId: campaign._id,
            version: campaign.version,
            actorId: new Types.ObjectId(actor.id),
            role: 'ADMIN',
            action: 'CAMPAIGN_PAUSED_REPORT',
            fromStatus: 'ACTIVE',
            toStatus: 'PAUSED',
            checks: [],
            fieldNotes: [],
            publicNote: `Kampanye dijeda sementara: ${input.reason}`,
            internalNote: input.followUpNote || (input.caseId ? `Kasus: ${input.caseId}` : null),
            requestId,
          },
        ],
        sessionOpt(session),
      );

      if (owner) {
        await this.outboxModel.create(
          [
            {
              eventKey: `campaign:${String(campaign._id)}:paused-report:${now.getTime()}`,
              eventType: 'CAMPAIGN_NOTIFICATION',
              payload: {
                userId: String(campaign.ownerId),
                userEmail: owner.email,
                type: 'CAMPAIGN_PAUSED_REPORT',
                title: `Kampanye "${campaign.title}" Dijeda Sementara`,
                message: `Penerimaan donasi baru dan pencairan dana dihentikan sementara. Alasan: ${input.reason}${input.caseId ? ` (ID Kasus: ${input.caseId})` : ''}. Hubungi bantuan@smartsedekah.local untuk klarifikasi.`,
                campaignId: String(campaign._id),
                campaignVersion: campaign.version,
              },
              status: 'PENDING',
              attempts: 0,
              nextRunAt: now,
            },
          ],
          sessionOpt(session),
        );
      }
    });

    await this.outboxProcessor.processPending();

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'CAMPAIGN_PAUSED_A02A',
      resourceType: 'campaign',
      resourceId: campaignId,
      outcome: 'SUCCESS',
      reason: input.reason,
      requestId,
      changes: { caseId: input.caseId || null },
    });

    return {
      id: campaignId,
      status: 'PAUSED',
      pausedReason: input.reason,
      pausedAt: now.toISOString(),
    };
  }

  /**
   * A02a: Pemulihan kampanye yang dijeda memerlukan keputusan tercatat.
   */
  async resumeCampaign(
    campaignId: string,
    input: ResumeCampaignInput,
    actor: StaffActor,
    requestId: string,
  ): Promise<{ id: string; status: string; resumedAt: string }> {
    if (!Types.ObjectId.isValid(campaignId)) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const campaign = await this.campaignModel.findById(campaignId).lean();
    if (!campaign) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }
    if (campaign.status !== 'PAUSED') {
      throw new ConflictException({
        code: 'CAMPAIGN_NOT_PAUSED',
        message: `Kampanye tidak sedang dijeda (saat ini: ${campaign.status})`,
      });
    }
    if (!campaign.pausedPreviousPublicVersionId) {
      throw new BadRequestException({
        code: 'REVERIFICATION_REQUIRED',
        message:
          'Kampanye ini dijeda karena perubahan material dan harus melewati verifikasi ulang (A02) sebelum diaktifkan kembali',
      });
    }
    if (campaign.endsAt && new Date(campaign.endsAt).getTime() <= Date.now()) {
      throw new BadRequestException({
        code: 'CAMPAIGN_PERIOD_EXPIRED',
        message: 'Tenggat kampanye telah berakhir sehingga tidak dapat dipulihkan ke ACTIVE',
      });
    }

    const owner = await this.userModel
      .findById(campaign.ownerId)
      .select('email')
      .lean();
    const now = new Date();

    await runInMongoTransaction(this.connection, async (session) => {
      await this.campaignModel.updateOne(
        { _id: campaign._id, status: 'PAUSED' },
        {
          $set: {
            status: 'ACTIVE',
            publicVersionId: campaign.pausedPreviousPublicVersionId,
            pausedPreviousPublicVersionId: null,
            pausedReason: null,
            pausedCaseId: null,
            pausedAt: null,
            pausedBy: null,
          },
        },
        sessionOpt(session),
      );

      await this.verificationLogModel.create(
        [
          {
            campaignId: campaign._id,
            version: campaign.version,
            actorId: new Types.ObjectId(actor.id),
            role: 'ADMIN',
            action: 'CAMPAIGN_RESUMED',
            fromStatus: 'PAUSED',
            toStatus: 'ACTIVE',
            checks: [],
            fieldNotes: [],
            publicNote: `Kampanye dipulihkan dan kembali aktif: ${input.reason}`,
            internalNote: null,
            requestId,
          },
        ],
        sessionOpt(session),
      );

      if (owner) {
        await this.outboxModel.create(
          [
            {
              eventKey: `campaign:${String(campaign._id)}:resumed:${now.getTime()}`,
              eventType: 'CAMPAIGN_NOTIFICATION',
              payload: {
                userId: String(campaign.ownerId),
                userEmail: owner.email,
                type: 'CAMPAIGN_RESUMED',
                title: `Kampanye "${campaign.title}" Dipulihkan`,
                message: `Kampanye Anda telah dipulihkan setelah peninjauan. Catatan: ${input.reason}`,
                campaignId: String(campaign._id),
                campaignVersion: campaign.version,
              },
              status: 'PENDING',
              attempts: 0,
              nextRunAt: now,
            },
          ],
          sessionOpt(session),
        );
      }
    });

    await this.outboxProcessor.processPending();

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'CAMPAIGN_RESUMED_A02A',
      resourceType: 'campaign',
      resourceId: campaignId,
      outcome: 'SUCCESS',
      reason: input.reason,
      requestId,
    });

    return {
      id: campaignId,
      status: 'ACTIVE',
      resumedAt: now.toISOString(),
    };
  }

  // ==================== A06 LAPORAN, GRAFIK HARIAN & BREAKDOWN ====================

  async getReportsSummary(params: {
    from?: string;
    to?: string;
    category?: CampaignCategory;
  }): Promise<ReportsSummaryDto> {
    const todayIso = new Date().toISOString().slice(0, 10);
    const defaultFrom = new Date(Date.now() - 13 * 86400_000)
      .toISOString()
      .slice(0, 10);
    const from = params.from || defaultFrom;
    const to = params.to || todayIso;

    const startUtc = new Date(`${from}T00:00:00.000Z`);
    const endUtc = new Date(`${to}T23:59:59.999Z`);
    if (startUtc > endUtc) {
      throw new BadRequestException({
        code: 'INVALID_DATE_RANGE',
        message: 'Tanggal awal tidak boleh lebih besar dari tanggal akhir',
      });
    }

    const campFilter: FilterQuery<CampaignDocument> = {};
    if (params.category) {
      campFilter.category = params.category;
    }

    const matchingCampaigns = await this.campaignModel
      .find(campFilter)
      .select('_id status category title')
      .lean();
    const campIds = matchingCampaigns.map((c) => c._id);
    const activeCampaignCount = matchingCampaigns.filter(
      (c) => c.status === 'ACTIVE',
    ).length;

    const ledgerEntries =
      campIds.length > 0
        ? await this.ledgerModel
            .find({
              campaignId: { $in: campIds },
              createdAt: { $gte: startUtc, $lte: endUtc },
            })
            .lean()
        : [];

    const allTimeHolds =
      campIds.length > 0
        ? await this.ledgerModel
            .find({
              campaignId: { $in: campIds },
              entryType: { $in: ['HOLD_PAYOUT', 'RELEASE_HOLD'] },
            })
            .lean()
        : [];

    let totalDonationsIdr = 0n;
    let donationCount = 0;
    let totalFeesIdr = 0n;
    let totalRefundsIdr = 0n;
    let totalDisbursedIdr = 0n;

    const dayBuckets = new Map<
      string,
      {
        donations: bigint;
        fees: bigint;
        refunds: bigint;
        disbursed: bigint;
        txCount: number;
      }
    >();
    for (const dateKey of enumerateDateKeys(from, to)) {
      dayBuckets.set(dateKey, {
        donations: 0n,
        fees: 0n,
        refunds: 0n,
        disbursed: 0n,
        txCount: 0,
      });
    }

    for (const entry of ledgerEntries) {
      const amt = toBigIntSafe(entry.amountIdr);
      const dayKey = new Date(entry.createdAt).toISOString().slice(0, 10);
      const bucket = dayBuckets.get(dayKey);

      if (entry.entryType === 'CREDIT_DONATION') {
        totalDonationsIdr += amt;
        donationCount += 1;
        if (bucket) {
          bucket.donations += amt;
          bucket.txCount += 1;
        }
      } else if (entry.entryType === 'DEBIT_FEE') {
        totalFeesIdr += amt;
        if (bucket) bucket.fees += amt;
      } else if (entry.entryType === 'DEBIT_REFUND') {
        totalRefundsIdr += amt;
        if (bucket) bucket.refunds += amt;
      } else if (entry.entryType === 'DEBIT_PAYOUT') {
        totalDisbursedIdr += amt;
        if (bucket) bucket.disbursed += amt;
      }
    }

    let holdsPlaced = 0n;
    let holdsReleased = 0n;
    for (const h of allTimeHolds) {
      const amt = toBigIntSafe(h.amountIdr);
      if (h.entryType === 'HOLD_PAYOUT') holdsPlaced += amt;
      if (h.entryType === 'RELEASE_HOLD') holdsReleased += amt;
    }
    const totalReservedHoldsIdr =
      holdsPlaced > holdsReleased ? holdsPlaced - holdsReleased : 0n;

    const dailySeries: DailyReportPointDto[] = Array.from(
      dayBuckets.entries(),
    ).map(([date, b]) => ({
      date,
      donationsIdr: formatIdrDecimalString(b.donations),
      feesIdr: formatIdrDecimalString(b.fees),
      refundsIdr: formatIdrDecimalString(b.refunds),
      disbursedIdr: formatIdrDecimalString(b.disbursed),
      transactionCount: b.txCount,
    }));

    return {
      from,
      to,
      category: params.category ?? null,
      cards: {
        totalDonationsIdr: formatIdrDecimalString(totalDonationsIdr),
        donationCount,
        activeCampaignCount,
        totalFeesIdr: formatIdrDecimalString(totalFeesIdr),
        totalRefundsIdr: formatIdrDecimalString(totalRefundsIdr),
        totalDisbursedIdr: formatIdrDecimalString(totalDisbursedIdr),
        totalReservedHoldsIdr: formatIdrDecimalString(totalReservedHoldsIdr),
      },
      dailySeries,
      lastSyncedAt: new Date().toISOString(),
      syncStatus: 'OK',
      syncWarning: null,
    };
  }

  /**
   * PRD 4.2 A06: "Total dapat diurai per transaksi."
   */
  async getReportsBreakdown(params: {
    from?: string;
    to?: string;
    category?: CampaignCategory;
    type: 'donations' | 'refunds' | 'fees' | 'payouts';
  }): Promise<ReportBreakdownResponseDto> {
    const todayIso = new Date().toISOString().slice(0, 10);
    const defaultFrom = new Date(Date.now() - 13 * 86400_000)
      .toISOString()
      .slice(0, 10);
    const from = params.from || defaultFrom;
    const to = params.to || todayIso;

    const startUtc = new Date(`${from}T00:00:00.000Z`);
    const endUtc = new Date(`${to}T23:59:59.999Z`);

    const entryTypeMap = {
      donations: 'CREDIT_DONATION',
      refunds: 'DEBIT_REFUND',
      fees: 'DEBIT_FEE',
      payouts: 'DEBIT_PAYOUT',
    } as const;

    const campFilter: FilterQuery<CampaignDocument> = {};
    if (params.category) campFilter.category = params.category;
    const campaigns = await this.campaignModel
      .find(campFilter)
      .select('_id title category')
      .lean();
    const campMap = new Map(campaigns.map((c) => [String(c._id), c]));
    const campIds = campaigns.map((c) => c._id);

    const entries =
      campIds.length > 0
        ? await this.ledgerModel
            .find({
              campaignId: { $in: campIds },
              entryType: entryTypeMap[params.type],
              createdAt: { $gte: startUtc, $lte: endUtc },
            })
            .sort({ createdAt: -1 })
            .lean()
        : [];

    let totalIdr = 0n;
    const items: ReportBreakdownItemDto[] = entries.map((e) => {
      const amt = toBigIntSafe(e.amountIdr);
      totalIdr += amt;
      const camp = campMap.get(String(e.campaignId));
      return {
        id: String(e._id),
        type: params.type,
        date: new Date(e.createdAt).toISOString(),
        campaignId: String(e.campaignId),
        campaignTitle: camp?.title || 'Kampanye',
        category: camp?.category || 'LAINNYA',
        reference: e.refId || e.sourceKey,
        amountIdr: formatIdrDecimalString(amt),
        detail: e.sourceKey,
      };
    });

    return {
      from,
      to,
      category: params.category ?? null,
      type: params.type,
      totalIdr: formatIdrDecimalString(totalIdr),
      items,
    };
  }

  private async hydrateOwnerUsageReport(
    r: Report & { _id: Types.ObjectId },
    campaignTitle?: string,
  ): Promise<UsageReportOwnerDto> {
    const allDocIds = [
      ...(r.proofDocumentIds || []),
      ...(r.publicPhotoDocumentIds || []),
    ];
    const docs =
      allDocIds.length > 0
        ? await this.documentModel.find({ _id: { $in: allDocIds } }).lean()
        : [];
    const docMap = new Map(docs.map((d) => [String(d._id), d]));

    const proofs: UsageReportMediaDto[] = [];
    for (const id of r.proofDocumentIds || []) {
      const d = docMap.get(String(id));
      if (!d) continue;
      proofs.push({
        documentId: String(d._id),
        fileName: d.originalFileName,
        visibility: 'PRIVATE',
        scanStatus: d.scanStatus,
        publicUrl: null,
      });
    }
    for (const id of r.publicPhotoDocumentIds || []) {
      const d = docMap.get(String(id));
      if (!d) continue;
      const matchingKey = (r.publicMediaKeys || []).find((k) =>
        k.includes(String(d._id)),
      );
      proofs.push({
        documentId: String(d._id),
        fileName: d.originalFileName,
        visibility: 'PUBLIC_PHOTO',
        scanStatus: d.scanStatus,
        publicUrl: matchingKey ? resolvePublicMediaUrl(matchingKey) : null,
      });
    }

    return {
      id: String(r._id),
      campaignId: String(r.campaignId),
      campaignTitle,
      spentAt: new Date(r.spentAt || r.createdAt).toISOString(),
      amountIdr: formatIdrDecimalString(toBigIntSafe(r.amountIdr)),
      summary: r.summary,
      publicSummary: r.publicSummary ?? null,
      status: r.status,
      publicApproved: Boolean(r.publicApproved),
      reviewNote: r.reviewNote ?? null,
      reviewedAt: r.reviewedAt ? new Date(r.reviewedAt).toISOString() : null,
      proofs,
      createdAt: new Date(r.createdAt).toISOString(),
      updatedAt: new Date(r.updatedAt).toISOString(),
    };
  }
}
