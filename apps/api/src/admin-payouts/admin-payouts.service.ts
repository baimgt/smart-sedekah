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
  canApprovePayout,
  formatIdrDecimalString,
  formatIdrDisplay,
  parseIdrDecimalString,
  type ApprovePayoutInput,
  type CampaignBalanceBreakdownDto,
  type ConfirmPayoutBankInput,
  type CreatePayoutInput,
  type PaginatedResponseDto,
  type PayoutDto,
  type ReconciliationItemDto,
  type ReconciliationRunDto,
  type RecordPayoutTransferInput,
  type RejectPayoutInput,
  type RunDailyReconciliationInput,
  type StaffRole,
  type UpdatePayoutDestinationInput,
  type VerifyPayoutDestinationInput,
} from '@smart-sedekah/shared';
import { AuditService } from '../audit/audit.service';
import {
  encryptSensitiveField,
  maskBankDestination,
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
  ReconciliationRun,
  ReconciliationRunDocument,
  Report,
  ReportDocument,
  StaffUser,
  StaffUserDocument,
  User,
  UserDocument,
} from '../database/schemas';
import { OutboxProcessorService } from '../notifications/outbox-processor.service';
import { toBigIntSafe } from '../payments/midtrans.util';
import {
  FileInspectionError,
  inspectUploadedFile,
} from '../storage/file-inspector.util';
import { MalwareScannerService } from '../storage/malware-scanner.service';
import { ObjectStorageService } from '../storage/object-storage.service';
import { applyDocumentWatermark } from '../storage/watermark.util';
import { AnalyticsService } from '../system/analytics.service';
import { SystemControlsService } from '../system/system-controls.service';
import {
  computeCampaignBalanceFromDb,
  toBalanceBreakdownDto,
} from './balance.util';

interface StaffActor {
  id: string;
  email: string;
  displayName: string;
  roles: string[];
}

function isMongoWriteConflict(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as {
    code?: number;
    codeName?: string;
    hasErrorLabel?: (label: string) => boolean;
    errorLabels?: string[];
  };
  if (e.code === 112 || e.codeName === 'WriteConflict') return true;
  if (
    typeof e.hasErrorLabel === 'function' &&
    e.hasErrorLabel('TransientTransactionError')
  ) {
    return true;
  }
  if (
    Array.isArray(e.errorLabels) &&
    e.errorLabels.includes('TransientTransactionError')
  ) {
    return true;
  }
  return false;
}

function sanitizeFileName(raw: string): string {
  const base = path.basename(raw.trim() || 'bukti-transfer.pdf');
  return base.replace(/[^a-zA-Z0-9._\-\s]/g, '_').slice(0, 140) || 'bukti-transfer.pdf';
}

function mimeToExt(mimeType: string): string {
  if (mimeType === 'application/pdf') return '.pdf';
  if (mimeType === 'image/png') return '.png';
  return '.jpg';
}

function isOlderThanOneBusinessDay(date: Date, now: Date): boolean {
  const diffHours = (now.getTime() - date.getTime()) / 3600_000;
  return diffHours > 24;
}

@Injectable()
export class AdminPayoutsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Payout.name)
    private readonly payoutModel: Model<PayoutDocument>,
    @InjectModel(Campaign.name)
    private readonly campaignModel: Model<CampaignDocument>,
    @InjectModel(Donation.name)
    private readonly donationModel: Model<DonationDocument>,
    @InjectModel(LedgerEntry.name)
    private readonly ledgerModel: Model<LedgerEntryDocument>,
    @InjectModel(DocumentAsset.name)
    private readonly documentModel: Model<DocumentAssetDocument>,
    @InjectModel(Report.name)
    private readonly reportModel: Model<ReportDocument>,
    @InjectModel(ReconciliationRun.name)
    private readonly reconciliationModel: Model<ReconciliationRunDocument>,
    @InjectModel(OutboxEvent.name)
    private readonly outboxModel: Model<OutboxEventDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(StaffUser.name)
    private readonly staffModel: Model<StaffUserDocument>,
    private readonly storageService: ObjectStorageService,
    private readonly malwareScanner: MalwareScannerService,
    private readonly outboxProcessor: OutboxProcessorService,
    private readonly auditService: AuditService,
    private readonly systemControls: SystemControlsService,
    private readonly analytics: AnalyticsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async listCampaignBalances(): Promise<CampaignBalanceBreakdownDto[]> {
    const campaigns = await this.campaignModel
      .find({ status: { $in: ['ACTIVE', 'PAUSED', 'CLOSED'] } })
      .sort({ updatedAt: -1 })
      .limit(100)
      .lean();

    const results: CampaignBalanceBreakdownDto[] = [];
    for (const c of campaigns) {
      const bal = await computeCampaignBalanceFromDb({
        campaignId: c._id,
        donationModel: this.donationModel,
        ledgerModel: this.ledgerModel,
        reportModel: this.reportModel,
      });
      results.push(toBalanceBreakdownDto(c, bal));
    }
    return results;
  }

  async getCampaignBalance(
    campaignId: string,
  ): Promise<CampaignBalanceBreakdownDto> {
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
    const bal = await computeCampaignBalanceFromDb({
      campaignId: campaign._id,
      donationModel: this.donationModel,
      ledgerModel: this.ledgerModel,
      reportModel: this.reportModel,
    });
    return toBalanceBreakdownDto(campaign, bal);
  }

  async listPayouts(params: {
    campaignId?: string;
    status?: string;
    q?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResponseDto<PayoutDto>> {
    const filter: FilterQuery<PayoutDocument> = {};
    if (params.campaignId && Types.ObjectId.isValid(params.campaignId)) {
      filter.campaignId = new Types.ObjectId(params.campaignId);
    }
    if (params.status && params.status.trim()) {
      filter.status = params.status.trim().toUpperCase();
    }
    if (params.q && params.q.trim()) {
      const q = params.q.trim();
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp(escaped, 'i');
      const clauses: FilterQuery<PayoutDocument>[] = [
        { bankReference: rx },
        { recipientLabelMasked: rx },
        { maskedDestination: rx },
      ];
      if (Types.ObjectId.isValid(q)) {
        clauses.push({ _id: new Types.ObjectId(q) });
        clauses.push({ campaignId: new Types.ObjectId(q) });
      }
      filter.$or = clauses;
    }

    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(100, Math.max(1, params.limit ?? 25));
    const skip = (page - 1) * limit;

    const [docs, total] = await Promise.all([
      this.payoutModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.payoutModel.countDocuments(filter),
    ]);

    return {
      items: await this.hydratePayoutDtos(docs),
      total,
      page,
      limit,
    };
  }

  async getPayoutById(payoutId: string): Promise<PayoutDto> {
    if (!Types.ObjectId.isValid(payoutId)) {
      throw new NotFoundException({
        code: 'PAYOUT_NOT_FOUND',
        message: 'Permintaan pencairan tidak ditemukan',
      });
    }
    const doc = await this.payoutModel.findById(payoutId).lean();
    if (!doc) {
      throw new NotFoundException({
        code: 'PAYOUT_NOT_FOUND',
        message: 'Permintaan pencairan tidak ditemukan',
      });
    }
    const [dto] = await this.hydratePayoutDtos([doc]);
    return dto;
  }

  /**
   * A04 — Buat permintaan pencairan & tahan saldo secara atomik dalam transaksi MongoDB.
   * Mengunci dokumen kampanye via $inc balanceLockVersion agar dua permintaan serentak
   * yang secara gabungan melebihi saldo tersedia tidak dapat sama-sama diterima!
   */
  async createPayout(
    input: CreatePayoutInput,
    actor: StaffActor,
    requestId: string,
  ): Promise<PayoutDto> {
    // PRD 7.1: Tombol penghentian pencairan
    await this.systemControls.assertNotPaused('payoutsPaused');

    if (!Types.ObjectId.isValid(input.campaignId)) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const amountIdr = parseIdrDecimalString(input.amountIdr);
    const campaignObjectId = new Types.ObjectId(input.campaignId);
    const destinationPlain = JSON.stringify({
      bankName: input.bankName,
      accountNumber: input.accountNumber,
      accountHolderName: input.accountHolderName,
    });
    const destinationEncrypted = encryptSensitiveField(
      destinationPlain,
      this.config.storageEncryptionKeyHex,
    );
    const maskedDestination = maskBankDestination(
      input.bankName,
      input.accountNumber,
      input.accountHolderName,
    );

    let createdPayoutId = '';

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await runInMongoTransaction(this.connection, async (session) => {
          // 1. Ambil write lock per kampanye untuk serialisasi reservasi saldo atomik
          const lockedCampaign = await this.campaignModel.findOneAndUpdate(
            { _id: campaignObjectId },
            { $inc: { balanceLockVersion: 1 } },
            { new: true, ...sessionOpt(session) },
          );
          if (!lockedCampaign) {
            throw new NotFoundException({
              code: 'CAMPAIGN_NOT_FOUND',
              message: 'Kampanye tidak ditemukan',
            });
          }

          // A02a: Kampanye dijeda -> hentikan pencairan
          if (lockedCampaign.status === 'PAUSED') {
            throw new ConflictException({
              code: 'CAMPAIGN_PAUSED_PAYOUT_BLOCKED',
              message:
                'Pencairan dihentikan sementara karena kampanye sedang dijeda (A02a). Pulihkan kampanye terlebih dahulu melalui keputusan tercatat.',
            });
          }
          if (
            lockedCampaign.status !== 'ACTIVE' &&
            lockedCampaign.status !== 'CLOSED'
          ) {
            throw new BadRequestException({
              code: 'CAMPAIGN_NOT_ELIGIBLE_FOR_PAYOUT',
              message: `Pencairan tidak dapat diajukan pada status kampanye ${lockedCampaign.status}`,
            });
          }

          // PRD 6.3 langkah 4: Defisit setelah pencairan membekukan pembayaran berikutnya
          if (lockedCampaign.payoutFrozen) {
            throw new ConflictException({
              code: 'CAMPAIGN_PAYOUT_FROZEN',
              message: `Pencairan dibekukan untuk kampanye ini: ${lockedCampaign.payoutFreezeReason || 'terdeteksi defisit saldo pasca-koreksi'}`,
            });
          }

          // 2. Hitung saldo tersedia aktual di dalam transaksi (setelah write lock)
          const bal = await computeCampaignBalanceFromDb({
            campaignId: campaignObjectId,
            donationModel: this.donationModel,
            ledgerModel: this.ledgerModel,
            reportModel: this.reportModel,
            session,
          });

          if (amountIdr > bal.availableBalanceIdr) {
            throw new BadRequestException({
              code: 'INSUFFICIENT_AVAILABLE_BALANCE',
              message: `Saldo tersedia tidak mencukupi. Tersedia: ${formatIdrDisplay(bal.availableBalanceIdr > 0n ? bal.availableBalanceIdr : 0n)}, diminta: ${formatIdrDisplay(amountIdr)}. Tidak ada reservasi baru yang dibuat.`,
              details: {
                availableBalanceIdr: formatIdrDecimalString(bal.availableBalanceIdr),
                requestedAmountIdr: formatIdrDecimalString(amountIdr),
              },
            });
          }

          // 3. Simpan permintaan pencairan (PENDING_APPROVAL) + reservasi HOLD_PAYOUT atomik
          const [payoutDoc] = await this.payoutModel.create(
            [
              {
                campaignId: campaignObjectId,
                amountIdr,
                bankName: input.bankName,
                destinationEncrypted,
                maskedDestination,
                recipientLabelMasked: input.recipientLabelMasked,
                mandateNote: input.mandateNote,
                destinationVerifiedAt: null,
                destinationVerifiedByStaffId: null,
                destinationVerificationSource: null,
                createdByStaffId: new Types.ObjectId(actor.id),
                approvedByStaffId: null,
                approvedAt: null,
                status: 'PENDING_APPROVAL',
                bankReference: null,
                proofDocumentId: null,
                transferredAt: null,
                reconciledAt: null,
                rejectionReason: null,
                bankCheckNote: null,
              },
            ],
            sessionOpt(session),
          );

          await this.ledgerModel.create(
            [
              {
                campaignId: campaignObjectId,
                sourceKey: `payout:${String(payoutDoc._id)}:hold`,
                entryType: 'HOLD_PAYOUT',
                direction: 'DEBIT',
                amountIdr,
                refId: String(payoutDoc._id),
              },
            ],
            sessionOpt(session),
          );

          createdPayoutId = String(payoutDoc._id);
        });
        break;
      } catch (err) {
        if (isMongoWriteConflict(err) && attempt < 2) {
          continue;
        }
        if (isMongoWriteConflict(err)) {
          throw new ConflictException({
            code: 'PAYOUT_CONCURRENT_RESERVATION',
            message:
              'Terjadi permintaan pencairan bersamaan pada kampanye ini. Silakan periksa saldo terbaru dan coba kembali.',
          });
        }
        throw err;
      }
    }

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'PAYOUT_REQUEST_CREATED',
      resourceType: 'payout',
      resourceId: createdPayoutId,
      outcome: 'SUCCESS',
      requestId,
      changes: {
        campaignId: input.campaignId,
        amountIdr: formatIdrDecimalString(amountIdr),
        maskedDestination,
        // Nomor rekening mentah TIDAK PERNAH dicatat ke audit_logs
      },
    });

    return this.getPayoutById(createdPayoutId);
  }

  async verifyDestination(
    payoutId: string,
    input: VerifyPayoutDestinationInput,
    actor: StaffActor,
    requestId: string,
  ): Promise<PayoutDto> {
    if (!Types.ObjectId.isValid(payoutId)) {
      throw new NotFoundException({
        code: 'PAYOUT_NOT_FOUND',
        message: 'Permintaan pencairan tidak ditemukan',
      });
    }

    const updated = await this.payoutModel.findOneAndUpdate(
      {
        _id: new Types.ObjectId(payoutId),
        status: 'PENDING_APPROVAL',
      },
      {
        $set: {
          destinationVerifiedAt: new Date(),
          destinationVerifiedByStaffId: new Types.ObjectId(actor.id),
          destinationVerificationSource: input.verificationSource,
        },
      },
      { new: true },
    );

    if (!updated) {
      throw new ConflictException({
        code: 'PAYOUT_NOT_PENDING_APPROVAL',
        message:
          'Verifikasi rekening tujuan hanya dapat dilakukan pada permintaan berstatus PENDING_APPROVAL',
      });
    }

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'PAYOUT_DESTINATION_VERIFIED',
      resourceType: 'payout',
      resourceId: payoutId,
      outcome: 'SUCCESS',
      reason: input.verificationSource,
      requestId,
      changes: { maskedDestination: updated.maskedDestination },
    });

    return this.getPayoutById(payoutId);
  }

  /**
   * PRD 6.3 langkah 1:
   * "Perubahan rekening membatalkan persetujuan lama dan memicu verifikasi ulang."
   */
  async updateDestination(
    payoutId: string,
    input: UpdatePayoutDestinationInput,
    actor: StaffActor,
    requestId: string,
  ): Promise<PayoutDto> {
    if (!Types.ObjectId.isValid(payoutId)) {
      throw new NotFoundException({
        code: 'PAYOUT_NOT_FOUND',
        message: 'Permintaan pencairan tidak ditemukan',
      });
    }

    const destinationEncrypted = encryptSensitiveField(
      JSON.stringify({
        bankName: input.bankName,
        accountNumber: input.accountNumber,
        accountHolderName: input.accountHolderName,
      }),
      this.config.storageEncryptionKeyHex,
    );
    const maskedDestination = maskBankDestination(
      input.bankName,
      input.accountNumber,
      input.accountHolderName,
    );

    const updated = await this.payoutModel.findOneAndUpdate(
      {
        _id: new Types.ObjectId(payoutId),
        status: { $in: ['PENDING_APPROVAL', 'APPROVED'] },
      },
      {
        $set: {
          bankName: input.bankName,
          destinationEncrypted,
          maskedDestination,
          recipientLabelMasked: input.recipientLabelMasked,
          status: 'PENDING_APPROVAL',
          approvedByStaffId: null,
          approvedAt: null,
          destinationVerifiedAt: null,
          destinationVerifiedByStaffId: null,
          destinationVerificationSource: null,
        },
      },
      { new: true },
    );

    if (!updated) {
      throw new ConflictException({
        code: 'PAYOUT_DESTINATION_CHANGE_NOT_ALLOWED',
        message:
          'Rekening tujuan tidak dapat diubah setelah transfer dimulai atau selesai',
      });
    }

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'PAYOUT_DESTINATION_CHANGED_APPROVAL_RESET',
      resourceType: 'payout',
      resourceId: payoutId,
      outcome: 'SUCCESS',
      reason: input.reason,
      requestId,
      changes: {
        maskedDestination,
        approvalReset: true,
      },
    });

    return this.getPayoutById(payoutId);
  }

  /**
   * A04 — Persetujuan dual-control oleh FINANCE_APPROVER yang BERBEDA dari pembuat.
   */
  async approvePayout(
    payoutId: string,
    input: ApprovePayoutInput,
    actor: StaffActor,
    requestId: string,
  ): Promise<PayoutDto> {
    // PRD 7.1: Tombol penghentian pencairan
    await this.systemControls.assertNotPaused('payoutsPaused');

    if (!Types.ObjectId.isValid(payoutId)) {
      throw new NotFoundException({
        code: 'PAYOUT_NOT_FOUND',
        message: 'Permintaan pencairan tidak ditemukan',
      });
    }

    const payout = await this.payoutModel.findById(payoutId).lean();
    if (!payout) {
      throw new NotFoundException({
        code: 'PAYOUT_NOT_FOUND',
        message: 'Permintaan pencairan tidak ditemukan',
      });
    }

    const sod = canApprovePayout(
      String(payout.createdByStaffId),
      actor.id,
      actor.roles as StaffRole[],
    );
    if (!sod.allowed) {
      await this.auditService.record({
        actorId: actor.id,
        actorType: 'STAFF',
        actorRoles: actor.roles,
        action: 'PAYOUT_APPROVAL',
        resourceType: 'payout',
        resourceId: payoutId,
        outcome: 'DENIED',
        reason: sod.reason,
        requestId,
      });
      throw new ForbiddenException({
        code: 'PAYOUT_SELF_APPROVAL_FORBIDDEN',
        message: sod.reason,
      });
    }

    if (payout.status !== 'PENDING_APPROVAL') {
      throw new ConflictException({
        code: 'PAYOUT_STATUS_CONFLICT',
        message: `Pencairan berstatus ${payout.status} tidak dapat disetujui`,
      });
    }

    if (!payout.destinationVerifiedAt) {
      throw new BadRequestException({
        code: 'DESTINATION_VERIFICATION_REQUIRED',
        message:
          'Tujuan rekening dan mandat penerima wajib diverifikasi terlebih dahulu sebelum persetujuan pencairan',
      });
    }

    const campaign = await this.campaignModel.findById(payout.campaignId).lean();
    if (!campaign || campaign.status === 'PAUSED' || campaign.payoutFrozen) {
      throw new ConflictException({
        code: 'CAMPAIGN_PAYOUT_BLOCKED',
        message:
          campaign?.status === 'PAUSED'
            ? 'Pencairan dihentikan sementara karena kampanye sedang dijeda (A02a)'
            : 'Pencairan dibekukan karena status kasus/defisit kampanye',
      });
    }

    const now = new Date();
    const updated = await this.payoutModel.findOneAndUpdate(
      {
        _id: payout._id,
        status: 'PENDING_APPROVAL',
        destinationVerifiedAt: { $ne: null },
      },
      {
        $set: {
          status: 'APPROVED',
          approvedByStaffId: new Types.ObjectId(actor.id),
          approvedAt: now,
        },
      },
      { new: true },
    );

    if (!updated) {
      throw new ConflictException({
        code: 'PAYOUT_CONCURRENT_DECISION',
        message: 'Status pencairan berubah secara bersamaan. Muat ulang data.',
      });
    }

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'PAYOUT_APPROVED',
      resourceType: 'payout',
      resourceId: payoutId,
      outcome: 'SUCCESS',
      reason: input.note || null,
      requestId,
      changes: {
        campaignId: String(payout.campaignId),
        amountIdr: formatIdrDecimalString(toBigIntSafe(payout.amountIdr)),
      },
    });

    return this.getPayoutById(payoutId);
  }

  /**
   * Penolakan pencairan oleh Penyetuju Keuangan -> melepas reservasi saldo atomik (RELEASE_HOLD).
   */
  async rejectPayout(
    payoutId: string,
    input: RejectPayoutInput,
    actor: StaffActor,
    requestId: string,
  ): Promise<PayoutDto> {
    if (!Types.ObjectId.isValid(payoutId)) {
      throw new NotFoundException({
        code: 'PAYOUT_NOT_FOUND',
        message: 'Permintaan pencairan tidak ditemukan',
      });
    }

    const payout = await this.payoutModel.findById(payoutId).lean();
    if (!payout) {
      throw new NotFoundException({
        code: 'PAYOUT_NOT_FOUND',
        message: 'Permintaan pencairan tidak ditemukan',
      });
    }

    const amountIdr = toBigIntSafe(payout.amountIdr);
    await runInMongoTransaction(this.connection, async (session) => {
      const updated = await this.payoutModel.findOneAndUpdate(
        {
          _id: payout._id,
          status: 'PENDING_APPROVAL',
        },
        {
          $set: {
            status: 'REJECTED',
            approvedByStaffId: new Types.ObjectId(actor.id),
            approvedAt: new Date(),
            rejectionReason: input.reason,
          },
        },
        { new: true, ...sessionOpt(session) },
      );
      if (!updated) {
        throw new ConflictException({
          code: 'PAYOUT_STATUS_CONFLICT',
          message: `Pencairan berstatus ${payout.status} tidak dapat ditolak`,
        });
      }

      await this.campaignModel.updateOne(
        { _id: payout.campaignId },
        { $inc: { balanceLockVersion: 1 } },
        sessionOpt(session),
      );

      await this.ledgerModel.create(
        [
          {
            campaignId: payout.campaignId,
            sourceKey: `payout:${String(payout._id)}:release`,
            entryType: 'RELEASE_HOLD',
            direction: 'CREDIT',
            amountIdr,
            refId: String(payout._id),
          },
        ],
        sessionOpt(session),
      );
    });

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'PAYOUT_REJECTED_HOLD_RELEASED',
      resourceType: 'payout',
      resourceId: payoutId,
      outcome: 'SUCCESS',
      reason: input.reason,
      requestId,
      changes: { amountIdr: formatIdrDecimalString(amountIdr) },
    });

    return this.getPayoutById(payoutId);
  }

  /**
   * Unggah bukti transfer bank privat terenkripsi (PDF/JPEG/PNG maks 5 MB, magic bytes, scan malware).
   */
  async uploadPayoutProof(params: {
    payoutId: string;
    fileName: string;
    mimeType: string;
    buffer: Buffer;
    actor: StaffActor;
    requestId: string;
  }): Promise<{ proofDocumentId: string; fileName: string; scanStatus: string }> {
    const { payoutId, fileName, mimeType, buffer, actor, requestId } = params;
    if (!Types.ObjectId.isValid(payoutId)) {
      throw new NotFoundException({
        code: 'PAYOUT_NOT_FOUND',
        message: 'Permintaan pencairan tidak ditemukan',
      });
    }

    const payout = await this.payoutModel.findById(payoutId).lean();
    if (!payout) {
      throw new NotFoundException({
        code: 'PAYOUT_NOT_FOUND',
        message: 'Permintaan pencairan tidak ditemukan',
      });
    }
    if (payout.status !== 'APPROVED' && payout.status !== 'PROCESSING') {
      throw new ConflictException({
        code: 'PAYOUT_PROOF_UPLOAD_NOT_ALLOWED',
        message:
          'Bukti transfer hanya dapat diunggah setelah pencairan disetujui Penyetuju Keuangan (APPROVED)',
      });
    }

    const safeName = sanitizeFileName(fileName);
    let inspection;
    try {
      inspection = inspectUploadedFile({
        buffer,
        fileName: safeName,
        declaredMimeType: mimeType,
        isPublicPhoto: false,
      });
    } catch (err) {
      throw new BadRequestException({
        code: err instanceof FileInspectionError ? err.code : 'FILE_INVALID',
        message:
          err instanceof Error
            ? err.message
            : 'Berkas bukti transfer tidak valid',
      });
    }

    const objectKey = `payouts/${payoutId}/${crypto.randomUUID()}${mimeToExt(inspection.detectedMimeType)}`;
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
          'Bukti transfer ditolak karena gagal pemeriksaan malware',
      });
    }

    const campaign = await this.campaignModel.findById(payout.campaignId).lean();
    const now = new Date();
    const retentionUntil = new Date(
      now.getTime() + this.config.documentRetentionDays * 24 * 60 * 60 * 1000,
    );

    if (scanResult.status === 'CLEAN') {
      await this.storageService.promoteToPrivateEncrypted(
        objectKey,
        objectKey,
        inspection.cleanedBuffer,
      );
    }

    const proofDoc = await this.documentModel.create({
      ownerId: campaign!.ownerId,
      campaignId: payout.campaignId,
      version: campaign!.version,
      visibility: 'PRIVATE',
      docType: 'DOCUMENTATION',
      purpose: 'PAYOUT_PROOF',
      uploadedByStaffId: new Types.ObjectId(actor.id),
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
      retentionUntil,
    });

    await this.payoutModel.updateOne(
      { _id: payout._id },
      { $set: { proofDocumentId: proofDoc._id } },
    );

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'PAYOUT_PROOF_UPLOADED',
      resourceType: 'payout',
      resourceId: payoutId,
      outcome: 'SUCCESS',
      requestId,
      changes: {
        proofDocumentId: String(proofDoc._id),
        scanStatus: scanResult.status,
      },
    });

    return {
      proofDocumentId: String(proofDoc._id),
      fileName: safeName,
      scanStatus: scanResult.status,
    };
  }

  async renderPayoutProofPreview(
    payoutId: string,
    actor: StaffActor,
    requestId: string,
  ): Promise<{ buffer: Buffer; contentType: string; watermarkText: string }> {
    if (!Types.ObjectId.isValid(payoutId)) {
      throw new NotFoundException({
        code: 'PAYOUT_NOT_FOUND',
        message: 'Permintaan pencairan tidak ditemukan',
      });
    }
    const payout = await this.payoutModel.findById(payoutId).lean();
    if (!payout || !payout.proofDocumentId) {
      throw new NotFoundException({
        code: 'PROOF_NOT_FOUND',
        message: 'Bukti transfer belum tersedia',
      });
    }
    const doc = await this.documentModel.findById(payout.proofDocumentId).lean();
    if (!doc || doc.purpose !== 'PAYOUT_PROOF' || doc.scanStatus !== 'CLEAN') {
      throw new NotFoundException({
        code: 'PROOF_NOT_AVAILABLE',
        message: 'Bukti transfer tidak tersedia atau belum lolos pemindaian',
      });
    }

    const plainBytes = await this.storageService.readPrivateDecrypted(
      doc.objectKey,
    );
    const watermarkText = `BUKTI TRANSFER | ${actor.email} | ${new Date().toISOString()} | ${requestId.slice(0, 8)}`;
    const watermarked = await applyDocumentWatermark({
      buffer: plainBytes,
      mimeType: doc.mimeType,
      watermarkText,
    });

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'PAYOUT_PROOF_PREVIEW',
      resourceType: 'document',
      resourceId: String(doc._id),
      outcome: 'SUCCESS',
      requestId,
      changes: { payoutId },
    });

    return {
      buffer: watermarked.buffer,
      contentType: watermarked.contentType,
      watermarkText,
    };
  }

  /**
   * PRD 6.3 langkah 3: Catat transfer bank dengan referensi bank unik + bukti terverifikasi.
   * Menjaga reservasi saldo tetap aktif hingga konfirmasi bank final (status: PROCESSING).
   */
  async recordTransfer(
    payoutId: string,
    input: RecordPayoutTransferInput,
    actor: StaffActor,
    requestId: string,
  ): Promise<PayoutDto> {
    // PRD 7.1: Tombol penghentian pencairan
    await this.systemControls.assertNotPaused('payoutsPaused');

    if (!Types.ObjectId.isValid(payoutId)) {
      throw new NotFoundException({
        code: 'PAYOUT_NOT_FOUND',
        message: 'Permintaan pencairan tidak ditemukan',
      });
    }
    if (!Types.ObjectId.isValid(input.proofDocumentId)) {
      throw new BadRequestException({
        code: 'INVALID_PROOF_DOCUMENT_ID',
        message: 'ID bukti transfer tidak valid',
      });
    }

    const proofDoc = await this.documentModel
      .findById(input.proofDocumentId)
      .lean();
    if (
      !proofDoc ||
      proofDoc.purpose !== 'PAYOUT_PROOF' ||
      proofDoc.scanStatus !== 'CLEAN' ||
      proofDoc.uploadStatus !== 'UPLOADED'
    ) {
      throw new BadRequestException({
        code: 'VERIFIED_PROOF_REQUIRED',
        message:
          'Bukti transfer harus berupa dokumen bukti pencairan yang sudah lolos pemindaian (CLEAN)',
      });
    }

    const now = input.transferredAt ? new Date(input.transferredAt) : new Date();
    let updated: PayoutDocument | null = null;
    try {
      updated = await this.payoutModel.findOneAndUpdate(
        {
          _id: new Types.ObjectId(payoutId),
          status: 'APPROVED',
        },
        {
          $set: {
            status: 'PROCESSING',
            bankReference: input.bankReference,
            proofDocumentId: proofDoc._id,
            transferredAt: now,
            bankCheckNote: input.note || null,
          },
        },
        { new: true },
      );
    } catch (err) {
      if ((err as { code?: number })?.code === 11000) {
        throw new ConflictException({
          code: 'DUPLICATE_BANK_REFERENCE',
          message: `Referensi bank "${input.bankReference}" sudah digunakan oleh pencairan lain`,
        });
      }
      throw err;
    }

    if (!updated) {
      throw new ConflictException({
        code: 'PAYOUT_NOT_APPROVED',
        message:
          'Transfer hanya dapat dicatat pada pencairan yang sudah disetujui Penyetuju Keuangan (APPROVED)',
      });
    }

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'PAYOUT_TRANSFER_RECORDED',
      resourceType: 'payout',
      resourceId: payoutId,
      outcome: 'SUCCESS',
      reason: input.note || null,
      requestId,
      changes: {
        bankReference: input.bankReference,
        proofDocumentId: String(proofDoc._id),
      },
    });

    return this.getPayoutById(payoutId);
  }

  /**
   * PRD 6.3 langkah 4: Konfirmasi hasil mutasi bank:
   * - PAID: ubah reservasi menjadi debit final (RELEASE_HOLD + DEBIT_PAYOUT), naikkan paidOutIdr.
   * - FAILED: gagal definitif -> lepas reservasi (RELEASE_HOLD).
   * - UNCERTAIN: hasil belum jelas -> pertahankan status PROCESSING dan reservasi!
   */
  async confirmBankOutcome(
    payoutId: string,
    input: ConfirmPayoutBankInput,
    actor: StaffActor,
    requestId: string,
  ): Promise<PayoutDto> {
    if (!Types.ObjectId.isValid(payoutId)) {
      throw new NotFoundException({
        code: 'PAYOUT_NOT_FOUND',
        message: 'Permintaan pencairan tidak ditemukan',
      });
    }

    const payout = await this.payoutModel.findById(payoutId).lean();
    if (!payout) {
      throw new NotFoundException({
        code: 'PAYOUT_NOT_FOUND',
        message: 'Permintaan pencairan tidak ditemukan',
      });
    }
    if (payout.status !== 'PROCESSING') {
      throw new ConflictException({
        code: 'PAYOUT_NOT_PROCESSING',
        message: `Konfirmasi bank hanya berlaku pada status PROCESSING (saat ini: ${payout.status})`,
      });
    }

    if (input.outcome === 'PAID') {
      const effectiveRef = input.bankReference || payout.bankReference;
      if (!effectiveRef || effectiveRef.trim().length < 6) {
        throw new BadRequestException({
          code: 'BANK_REFERENCE_REQUIRED',
          message: 'Status dibayar (PAID) memerlukan referensi bank unik',
        });
      }
      if (!payout.proofDocumentId) {
        throw new BadRequestException({
          code: 'VERIFIED_PROOF_REQUIRED',
          message: 'Status dibayar (PAID) memerlukan bukti transfer terverifikasi',
        });
      }
      const proofDoc = await this.documentModel
        .findById(payout.proofDocumentId)
        .lean();
      if (!proofDoc || proofDoc.scanStatus !== 'CLEAN') {
        throw new BadRequestException({
          code: 'VERIFIED_PROOF_REQUIRED',
          message: 'Bukti transfer belum berstatus CLEAN terverifikasi',
        });
      }

      const amountIdr = toBigIntSafe(payout.amountIdr);
      const now = new Date();
      const campaign = await this.campaignModel.findById(payout.campaignId).lean();
      const owner = campaign
        ? await this.userModel.findById(campaign.ownerId).select('email').lean()
        : null;

      try {
        await runInMongoTransaction(this.connection, async (session) => {
          const updated = await this.payoutModel.findOneAndUpdate(
            { _id: payout._id, status: 'PROCESSING' },
            {
              $set: {
                status: 'PAID',
                bankReference: effectiveRef,
                reconciledAt: now,
                bankCheckNote: input.note,
              },
            },
            { new: true, ...sessionOpt(session) },
          );
          if (!updated) {
            throw new ConflictException({
              code: 'PAYOUT_CONCURRENT_DECISION',
              message: 'Status pencairan berubah secara bersamaan',
            });
          }

          await this.ledgerModel.create(
            [
              {
                campaignId: payout.campaignId,
                sourceKey: `payout:${String(payout._id)}:release`,
                entryType: 'RELEASE_HOLD',
                direction: 'CREDIT',
                amountIdr,
                refId: effectiveRef,
              },
              {
                campaignId: payout.campaignId,
                sourceKey: `payout:${String(payout._id)}:debit`,
                entryType: 'DEBIT_PAYOUT',
                direction: 'DEBIT',
                amountIdr,
                refId: effectiveRef,
              },
            ],
            { ...sessionOpt(session), ordered: true },
          );

          const campDoc = await this.campaignModel
            .findById(payout.campaignId)
            .session(session ?? null);
          if (campDoc) {
            campDoc.paidOutIdr = toBigIntSafe(campDoc.paidOutIdr) + amountIdr;
            campDoc.balanceLockVersion = (campDoc.balanceLockVersion || 0) + 1;
            await campDoc.save(sessionOpt(session));
          }

          if (owner && campaign) {
            await this.outboxModel.create(
              [
                {
                  eventKey: `payout:${String(payout._id)}:paid`,
                  eventType: 'CAMPAIGN_NOTIFICATION',
                  payload: {
                    userId: String(campaign.ownerId),
                    userEmail: owner.email,
                    type: 'PAYOUT_PAID',
                    title: `Pencairan ${formatIdrDisplay(amountIdr)} Telah Ditransfer`,
                    message: `Dana sebesar ${formatIdrDisplay(amountIdr)} untuk kampanye "${campaign.title}" telah dikonfirmasi bank. Mohon segera kirim laporan penggunaan dana (U08) dalam 24 jam.`,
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
      } catch (err) {
        if ((err as { code?: number })?.code === 11000) {
          throw new ConflictException({
            code: 'DUPLICATE_BANK_REFERENCE',
            message: `Referensi bank "${effectiveRef}" sudah pernah digunakan`,
          });
        }
        throw err;
      }

      await this.outboxProcessor.processPending();

      await this.analytics.recordServerEvent({
        eventName: 'payout_confirmed',
        actorId: actor.id,
        entityId: payoutId,
        status: 'PAID',
      });

      await this.auditService.record({
        actorId: actor.id,
        actorType: 'STAFF',
        actorRoles: actor.roles,
        action: 'PAYOUT_CONFIRMED_PAID',
        resourceType: 'payout',
        resourceId: payoutId,
        outcome: 'SUCCESS',
        reason: input.note,
        requestId,
        changes: {
          amountIdr: formatIdrDecimalString(amountIdr),
          bankReference: effectiveRef,
        },
      });

      return this.getPayoutById(payoutId);
    }

    if (input.outcome === 'FAILED') {
      const amountIdr = toBigIntSafe(payout.amountIdr);
      await runInMongoTransaction(this.connection, async (session) => {
        const updated = await this.payoutModel.findOneAndUpdate(
          { _id: payout._id, status: 'PROCESSING' },
          {
            $set: {
              status: 'FAILED',
              bankCheckNote: input.note,
            },
          },
          { new: true, ...sessionOpt(session) },
        );
        if (!updated) {
          throw new ConflictException({
            code: 'PAYOUT_CONCURRENT_DECISION',
            message: 'Status pencairan berubah secara bersamaan',
          });
        }

        await this.campaignModel.updateOne(
          { _id: payout.campaignId },
          { $inc: { balanceLockVersion: 1 } },
          sessionOpt(session),
        );

        await this.ledgerModel.create(
          [
            {
              campaignId: payout.campaignId,
              sourceKey: `payout:${String(payout._id)}:release`,
              entryType: 'RELEASE_HOLD',
              direction: 'CREDIT',
              amountIdr,
              refId: payout.bankReference || payoutId,
            },
          ],
          sessionOpt(session),
        );
      });

      await this.auditService.record({
        actorId: actor.id,
        actorType: 'STAFF',
        actorRoles: actor.roles,
        action: 'PAYOUT_FAILED_HOLD_RELEASED',
        resourceType: 'payout',
        resourceId: payoutId,
        outcome: 'SUCCESS',
        reason: input.note,
        requestId,
        changes: { amountIdr: formatIdrDecimalString(amountIdr) },
      });

      return this.getPayoutById(payoutId);
    }

    // UNCERTAIN: hasil belum jelas -> pertahankan PROCESSING & reservasi saldo!
    await this.payoutModel.updateOne(
      { _id: payout._id },
      { $set: { bankCheckNote: `[UNCERTAIN] ${input.note}` } },
    );

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'PAYOUT_TRANSFER_UNCERTAIN_HOLD_KEPT',
      resourceType: 'payout',
      resourceId: payoutId,
      outcome: 'SUCCESS',
      reason: input.note,
      requestId,
    });

    return this.getPayoutById(payoutId);
  }

  /**
   * Rekonsiliasi Harian (PRD 7.1 & Sprint 4):
   * Mencocokkan buku internal, laporan penerimaan Midtrans, dan mutasi bank per periode.
   * Memisahkan perbedaan waktu dari selisih nilai dan menandai selisih > 1 hari kerja.
   */
  async runDailyReconciliation(
    input: RunDailyReconciliationInput,
    actor: StaffActor,
    requestId: string,
  ): Promise<ReconciliationRunDto> {
    const startUtc = new Date(`${input.periodDate}T00:00:00.000Z`);
    const endUtc = new Date(`${input.periodDate}T23:59:59.999Z`);
    const now = new Date();

    const [donations, payouts] = await Promise.all([
      this.donationModel
        .find({
          status: { $in: ['SETTLEMENT', 'PARTIAL_REFUND', 'REFUND', 'REVERSAL'] },
          settledAt: { $gte: startUtc, $lte: endUtc },
        })
        .lean(),
      this.payoutModel
        .find({
          status: { $in: ['PROCESSING', 'PAID'] },
          $or: [
            { transferredAt: { $gte: startUtc, $lte: endUtc } },
            { reconciledAt: { $gte: startUtc, $lte: endUtc } },
          ],
        })
        .lean(),
    ]);

    const providerMap = new Map(
      (input.providerSettlements || []).map((p) => [p.orderId, p]),
    );
    const hasExplicitProviderReport = Boolean(
      input.providerSettlements && input.providerSettlements.length > 0,
    );

    const bankMap = new Map(
      (input.bankPayoutConfirmations || []).map((b) => [b.bankReference, b]),
    );
    const hasExplicitBankReport = Boolean(
      input.bankPayoutConfirmations && input.bankPayoutConfirmations.length > 0,
    );

    const items: ReconciliationItemDto[] = [];
    let matchedDonationsCount = 0;
    let matchedPayoutsCount = 0;
    let timingDifferencesCount = 0;
    let valueDiscrepanciesCount = 0;
    let overdueDiscrepanciesCount = 0;
    let totalMatchedDonationsIdr = 0n;
    let totalFeesRecordedIdr = 0n;
    let totalMatchedPayoutsIdr = 0n;

    for (const d of donations) {
      const expected = toBigIntSafe(d.amountIdr);
      const prov = providerMap.get(d.orderId);
      const settledDate = d.settledAt ? new Date(d.settledAt) : d.createdAt;
      const overdue = isOlderThanOneBusinessDay(settledDate, now);

      if (!hasExplicitProviderReport && !d.discrepancyFlag) {
        // Tanpa file eksternal, cocokkan langsung dengan catatan GET Status terverifikasi
        await this.donationModel.updateOne(
          { _id: d._id, reconciledAt: null },
          { $set: { reconciledAt: now } },
        );
        matchedDonationsCount += 1;
        totalMatchedDonationsIdr += expected;
        items.push({
          source: 'DONATION',
          referenceId: d.orderId,
          campaignId: String(d.campaignId),
          expectedIdr: formatIdrDecimalString(expected),
          actualIdr: formatIdrDecimalString(expected),
          feeIdr: formatIdrDecimalString(toBigIntSafe(d.actualFeeIdr)),
          status: 'MATCHED',
          reason: 'Cocok dengan catatan settlement terverifikasi',
          overdueOneBusinessDay: false,
        });
        continue;
      }

      if (!prov) {
        timingDifferencesCount += 1;
        if (overdue) overdueDiscrepanciesCount += 1;
        items.push({
          source: 'DONATION',
          referenceId: d.orderId,
          campaignId: String(d.campaignId),
          expectedIdr: formatIdrDecimalString(expected),
          actualIdr: null,
          feeIdr: '0',
          status: 'TIMING_DIFFERENCE',
          reason: 'Belum tercantum di laporan penerimaan periode ini (perbedaan waktu)',
          overdueOneBusinessDay: overdue,
        });
        continue;
      }

      const actualAmt = parseIdrDecimalString(prov.settledAmountIdr);
      const feeAmt = parseIdrDecimalString(prov.feeIdr || '0');
      if (actualAmt !== expected) {
        valueDiscrepanciesCount += 1;
        if (overdue) overdueDiscrepanciesCount += 1;
        items.push({
          source: 'DONATION',
          referenceId: d.orderId,
          campaignId: String(d.campaignId),
          expectedIdr: formatIdrDecimalString(expected),
          actualIdr: formatIdrDecimalString(actualAmt),
          feeIdr: formatIdrDecimalString(feeAmt),
          status: 'VALUE_DISCREPANCY',
          reason: `Selisih nilai: buku ${formatIdrDisplay(expected)}, laporan ${formatIdrDisplay(actualAmt)}`,
          overdueOneBusinessDay: overdue,
        });
        continue;
      }

      // Cocok -> tandai reconciledAt & catat DEBIT_FEE idempoten bila fee > 0
      await this.donationModel.updateOne(
        { _id: d._id },
        { $set: { reconciledAt: now, actualFeeIdr: feeAmt } },
      );
      if (feeAmt > 0n) {
        const feeKey = `donation:${d.orderId}:fee`;
        const feeExists = await this.ledgerModel.exists({ sourceKey: feeKey });
        if (!feeExists) {
          await this.ledgerModel.create({
            campaignId: d.campaignId,
            sourceKey: feeKey,
            entryType: 'DEBIT_FEE',
            direction: 'DEBIT',
            amountIdr: feeAmt,
            refId: d.orderId,
          });
          totalFeesRecordedIdr += feeAmt;
        }
      }

      matchedDonationsCount += 1;
      totalMatchedDonationsIdr += expected;
      items.push({
        source: 'DONATION',
        referenceId: d.orderId,
        campaignId: String(d.campaignId),
        expectedIdr: formatIdrDecimalString(expected),
        actualIdr: formatIdrDecimalString(actualAmt),
        feeIdr: formatIdrDecimalString(feeAmt),
        status: 'MATCHED',
        reason: 'Cocok dengan laporan penerimaan penyedia',
        overdueOneBusinessDay: false,
      });
    }

    for (const p of payouts) {
      const expected = toBigIntSafe(p.amountIdr);
      const ref = p.bankReference || String(p._id);
      const bankItem = p.bankReference ? bankMap.get(p.bankReference) : undefined;
      const baseDate = p.transferredAt ? new Date(p.transferredAt) : p.createdAt;
      const overdue = isOlderThanOneBusinessDay(baseDate, now);

      if (!hasExplicitBankReport && p.status === 'PAID') {
        matchedPayoutsCount += 1;
        totalMatchedPayoutsIdr += expected;
        items.push({
          source: 'PAYOUT',
          referenceId: ref,
          campaignId: String(p.campaignId),
          expectedIdr: formatIdrDecimalString(expected),
          actualIdr: formatIdrDecimalString(expected),
          feeIdr: '0',
          status: 'MATCHED',
          reason: 'Cocok dengan konfirmasi bank pencairan',
          overdueOneBusinessDay: false,
        });
        continue;
      }

      if (!bankItem) {
        timingDifferencesCount += 1;
        if (overdue) overdueDiscrepanciesCount += 1;
        items.push({
          source: 'PAYOUT',
          referenceId: ref,
          campaignId: String(p.campaignId),
          expectedIdr: formatIdrDecimalString(expected),
          actualIdr: null,
          feeIdr: '0',
          status: 'TIMING_DIFFERENCE',
          reason: 'Mutasi bank belum tercatat pada periode ini (perbedaan waktu)',
          overdueOneBusinessDay: overdue,
        });
        continue;
      }

      const bankAmt = parseIdrDecimalString(bankItem.amountIdr);
      if (bankAmt !== expected) {
        valueDiscrepanciesCount += 1;
        if (overdue) overdueDiscrepanciesCount += 1;
        items.push({
          source: 'PAYOUT',
          referenceId: ref,
          campaignId: String(p.campaignId),
          expectedIdr: formatIdrDecimalString(expected),
          actualIdr: formatIdrDecimalString(bankAmt),
          feeIdr: '0',
          status: 'VALUE_DISCREPANCY',
          reason: `Selisih pencairan bank: tercatat ${formatIdrDisplay(expected)}, mutasi ${formatIdrDisplay(bankAmt)}`,
          overdueOneBusinessDay: overdue,
        });
        continue;
      }

      matchedPayoutsCount += 1;
      totalMatchedPayoutsIdr += expected;
      items.push({
        source: 'PAYOUT',
        referenceId: ref,
        campaignId: String(p.campaignId),
        expectedIdr: formatIdrDecimalString(expected),
        actualIdr: formatIdrDecimalString(bankAmt),
        feeIdr: '0',
        status: 'MATCHED',
        reason: 'Cocok dengan mutasi bank',
        overdueOneBusinessDay: false,
      });
    }

    const runDoc = await this.reconciliationModel.create({
      periodDate: input.periodDate,
      runByStaffId: new Types.ObjectId(actor.id),
      matchedDonationsCount,
      matchedPayoutsCount,
      timingDifferencesCount,
      valueDiscrepanciesCount,
      overdueDiscrepanciesCount,
      totalMatchedDonationsIdr,
      totalFeesRecordedIdr,
      totalMatchedPayoutsIdr,
      items,
      note: input.note || null,
    });

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'DAILY_RECONCILIATION_RUN',
      resourceType: 'reconciliation_run',
      resourceId: String(runDoc._id),
      outcome: 'SUCCESS',
      requestId,
      changes: {
        periodDate: input.periodDate,
        matchedDonationsCount,
        matchedPayoutsCount,
        timingDifferencesCount,
        valueDiscrepanciesCount,
      },
    });

    return this.toReconciliationRunDto(runDoc.toObject());
  }

  async listReconciliationRuns(limit = 20): Promise<ReconciliationRunDto[]> {
    const docs = await this.reconciliationModel
      .find({})
      .sort({ createdAt: -1 })
      .limit(Math.min(50, Math.max(1, limit)))
      .lean();
    return docs.map((d) => this.toReconciliationRunDto(d));
  }

  private toReconciliationRunDto(
    d: ReconciliationRun & { _id: Types.ObjectId },
  ): ReconciliationRunDto {
    return {
      id: String(d._id),
      periodDate: d.periodDate,
      runByStaffId: String(d.runByStaffId),
      matchedDonationsCount: d.matchedDonationsCount,
      matchedPayoutsCount: d.matchedPayoutsCount,
      timingDifferencesCount: d.timingDifferencesCount,
      valueDiscrepanciesCount: d.valueDiscrepanciesCount,
      overdueDiscrepanciesCount: d.overdueDiscrepanciesCount,
      totalMatchedDonationsIdr: formatIdrDecimalString(
        toBigIntSafe(d.totalMatchedDonationsIdr),
      ),
      totalFeesRecordedIdr: formatIdrDecimalString(
        toBigIntSafe(d.totalFeesRecordedIdr),
      ),
      totalMatchedPayoutsIdr: formatIdrDecimalString(
        toBigIntSafe(d.totalMatchedPayoutsIdr),
      ),
      items: d.items || [],
      note: d.note ?? null,
      createdAt: new Date(d.createdAt).toISOString(),
    };
  }

  private async hydratePayoutDtos(
    docs: Array<Payout & { _id: Types.ObjectId }>,
  ): Promise<PayoutDto[]> {
    if (docs.length === 0) return [];
    const campaignIds = docs.map((d) => d.campaignId);
    const staffIds = docs
      .flatMap((d) => [d.createdByStaffId, d.approvedByStaffId])
      .filter((id): id is Types.ObjectId => Boolean(id));
    const proofIds = docs
      .map((d) => d.proofDocumentId)
      .filter((id): id is Types.ObjectId => Boolean(id));

    const [campaigns, staffs, proofs] = await Promise.all([
      this.campaignModel
        .find({ _id: { $in: campaignIds } })
        .select('_id title')
        .lean(),
      staffIds.length > 0
        ? this.staffModel
            .find({ _id: { $in: staffIds } })
            .select('_id displayName')
            .lean()
        : Promise.resolve([]),
      proofIds.length > 0
        ? this.documentModel
            .find({ _id: { $in: proofIds } })
            .select('_id originalFileName')
            .lean()
        : Promise.resolve([]),
    ]);

    const campMap = new Map(campaigns.map((c) => [String(c._id), c.title]));
    const staffMap = new Map(staffs.map((s) => [String(s._id), s.displayName]));
    const proofMap = new Map(proofs.map((p) => [String(p._id), p.originalFileName]));

    // STRICT PROJECTION: destinationEncrypted TIDAK PERNAH dikembalikan ke API respons!
    return docs.map((d) => ({
      id: String(d._id),
      campaignId: String(d.campaignId),
      campaignTitle: campMap.get(String(d.campaignId)) || 'Kampanye',
      amountIdr: formatIdrDecimalString(toBigIntSafe(d.amountIdr)),
      bankName: d.bankName,
      maskedDestination: d.maskedDestination,
      recipientLabelMasked: d.recipientLabelMasked,
      mandateNote: d.mandateNote,
      destinationVerifiedAt: d.destinationVerifiedAt
        ? new Date(d.destinationVerifiedAt).toISOString()
        : null,
      destinationVerifiedByStaffId: d.destinationVerifiedByStaffId
        ? String(d.destinationVerifiedByStaffId)
        : null,
      destinationVerificationSource: d.destinationVerificationSource ?? null,
      createdByStaffId: String(d.createdByStaffId),
      createdByStaffName: staffMap.get(String(d.createdByStaffId)),
      approvedByStaffId: d.approvedByStaffId
        ? String(d.approvedByStaffId)
        : null,
      approvedByStaffName: d.approvedByStaffId
        ? staffMap.get(String(d.approvedByStaffId))
        : null,
      approvedAt: d.approvedAt ? new Date(d.approvedAt).toISOString() : null,
      status: d.status,
      bankReference: d.bankReference ?? null,
      proofDocumentId: d.proofDocumentId ? String(d.proofDocumentId) : null,
      proofFileName: d.proofDocumentId
        ? proofMap.get(String(d.proofDocumentId)) || null
        : null,
      transferredAt: d.transferredAt
        ? new Date(d.transferredAt).toISOString()
        : null,
      reconciledAt: d.reconciledAt
        ? new Date(d.reconciledAt).toISOString()
        : null,
      rejectionReason: d.rejectionReason ?? null,
      bankCheckNote: d.bankCheckNote ?? null,
      createdAt: new Date(d.createdAt).toISOString(),
      updatedAt: new Date(d.updatedAt).toISOString(),
    }));
  }
}
