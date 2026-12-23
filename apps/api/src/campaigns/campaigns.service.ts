import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import * as crypto from 'node:crypto';
import { Connection, FilterQuery, Model, Types } from 'mongoose';
import {
  CAMPAIGN_UPLOAD_LIMITS,
  computeCampaignProgress,
  formatIdrDecimalString,
  formatIdrDisplay,
  parseIdrDecimalString,
  validateBudgetMatchesTarget,
  type CampaignOwnerDetailDto,
  type CampaignPublicDto,
  type CampaignSummaryDto,
  type CampaignVersionContentDto,
  type CreateCampaignDraftInput,
  type DocumentType,
  type PublicCampaignListResponseDto,
  type StartCampaignRevisionInput,
  type UpdateCampaignDraftInput,
  type VerificationLogPublicDto,
} from '@smart-sedekah/shared';
import { AuditService } from '../audit/audit.service';
import {
  runInMongoTransaction,
  sessionOpt,
} from '../database/mongo-transaction.util';
import {
  Campaign,
  CampaignDocument,
  CampaignVersion,
  CampaignVersionDocument,
  DocumentAsset,
  DocumentAssetDocument,
  OutboxEvent,
  OutboxEventDocument,
  User,
  UserDocument,
  VerificationLog,
  VerificationLogDocument,
} from '../database/schemas';
import { toDocumentAssetDto } from '../documents/documents.service';
import { resolvePublicMediaUrl } from '../storage/object-storage.service';
import { OutboxProcessorService } from '../notifications/outbox-processor.service';
import { AnalyticsService } from '../system/analytics.service';

function makeSlug(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 60);
  const suffix = crypto.randomBytes(4).toString('hex');
  return `${base || 'kampanye'}-${suffix}`;
}

function makeSubmissionNumber(): string {
  const year = new Date().getUTCFullYear();
  const code = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `SS-${year}-${code}`;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toBigInt(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return BigInt(Math.trunc(value));
  if (typeof value === 'string' && /^-?[0-9]+$/.test(value)) {
    return BigInt(value);
  }
  if (value && typeof value === 'object') {
    const str = String(value);
    if (/^-?[0-9]+$/.test(str)) return BigInt(str);
  }
  return 0n;
}

export function toCampaignSummaryDto(
  campaign: CampaignDocument | (Campaign & { _id: Types.ObjectId }),
): CampaignSummaryDto {
  return {
    id: String(campaign._id),
    slug: campaign.slug,
    submissionNumber: campaign.submissionNumber ?? null,
    title: campaign.title || '',
    category: campaign.category,
    targetIdr: formatIdrDecimalString(toBigInt(campaign.targetIdr)),
    raisedIdr: formatIdrDecimalString(toBigInt(campaign.raisedIdr)),
    paidOutIdr: formatIdrDecimalString(toBigInt(campaign.paidOutIdr)),
    endsAt: campaign.endsAt ? new Date(campaign.endsAt).toISOString() : null,
    status: campaign.status,
    version: campaign.version,
    submittedAt: campaign.submittedAt
      ? new Date(campaign.submittedAt).toISOString()
      : null,
    approvedAt: campaign.approvedAt
      ? new Date(campaign.approvedAt).toISOString()
      : null,
    lastDecisionAt: campaign.lastDecisionAt
      ? new Date(campaign.lastDecisionAt).toISOString()
      : null,
    lastPublicNote: campaign.lastPublicNote ?? null,
    updatedAt: new Date(campaign.updatedAt).toISOString(),
  };
}

export function toPublicVerificationLogDto(
  log: VerificationLog & { _id: Types.ObjectId },
): VerificationLogPublicDto {
  // STRICT PROJECTION: tidak pernah menyertakan internalNote, actorId, atau issuerConfirmationSource
  return {
    id: String(log._id),
    version: log.version,
    action: log.action,
    fromStatus: log.fromStatus,
    toStatus: log.toStatus,
    checks: (log.checks || []).map((c) => ({
      documentId: String(c.documentId),
      docType: c.docType,
      status: c.status,
      note: c.note ?? null,
    })),
    fieldNotes: (log.fieldNotes || []).map((f) => ({
      field: f.field,
      status: f.status,
      note: f.note ?? null,
    })),
    publicNote: log.publicNote ?? null,
    createdAt: new Date(log.createdAt).toISOString(),
  };
}

@Injectable()
export class CampaignsService implements OnModuleInit {
  private readonly logger = new Logger(CampaignsService.name);

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Campaign.name)
    private readonly campaignModel: Model<CampaignDocument>,
    @InjectModel(CampaignVersion.name)
    private readonly versionModel: Model<CampaignVersionDocument>,
    @InjectModel(DocumentAsset.name)
    private readonly documentModel: Model<DocumentAssetDocument>,
    @InjectModel(VerificationLog.name)
    private readonly verificationLogModel: Model<VerificationLogDocument>,
    @InjectModel(OutboxEvent.name)
    private readonly outboxModel: Model<OutboxEventDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly outboxProcessor: OutboxProcessorService,
    private readonly auditService: AuditService,
    private readonly analytics: AnalyticsService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Perbaiki indeks lama submissionNumber_1 (sparse: true) yang menolak >1 draf bernilai null.
    // partialFilterExpression hanya mengindeks dokumen saat submissionNumber bertipe string.
    try {
      const indexes = await this.campaignModel.collection.indexes();
      const legacyIdx = indexes.find(
        (idx) => idx.name === 'submissionNumber_1' && idx.sparse === true,
      );
      if (legacyIdx) {
        await this.campaignModel.collection.dropIndex('submissionNumber_1');
        this.logger.log(
          'Indeks lama submissionNumber_1 (sparse) dihapus dan diperbarui ke partialFilterExpression.',
        );
      }
      await this.campaignModel.collection.createIndex(
        { submissionNumber: 1 },
        {
          name: 'submissionNumber_1',
          unique: true,
          partialFilterExpression: { submissionNumber: { $type: 'string' } },
        },
      );
    } catch (err) {
      this.logger.warn(
        `Migrasi indeks submissionNumber_1 dilewati: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async createDraft(
    ownerId: string,
    input: CreateCampaignDraftInput,
    requestId: string,
  ): Promise<CampaignOwnerDetailDto> {
    const user = await this.userModel.findById(ownerId).lean();
    if (!user || !user.emailVerifiedAt) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message:
          'Verifikasi alamat email Anda terlebih dahulu sebelum membuat pengajuan kampanye',
      });
    }

    const title = (input.title || '').trim();
    const category = input.category || 'SOSIAL';
    const organizerType = input.organizerType || 'INDIVIDUAL';
    const slug = makeSlug(title || 'draf-kampanye');
    const privacyAckAt = input.privacyNoticeAcknowledged ? new Date() : null;

    let createdCampaignId = '';
    await runInMongoTransaction(this.connection, async (session) => {
      const [campaign] = await this.campaignModel.create(
        [
          {
            ownerId: new Types.ObjectId(ownerId),
            slug,
            title,
            category,
            targetIdr: 0n,
            endsAt: null,
            status: 'DRAFT',
            version: 1,
            publicVersionId: null,
            raisedIdr: 0n,
            paidOutIdr: 0n,
          },
        ],
        sessionOpt(session),
      );

      await this.versionModel.create(
        [
          {
            campaignId: campaign._id,
            version: 1,
            title,
            category,
            organizerType,
            purpose: '',
            generalLocation: '',
            beneficiaryRelation: '',
            maskedBeneficiaryLabel: '',
            story: '',
            targetIdr: 0n,
            endsAt: null,
            budgetItems: [],
            documentIds: [],
            publicPhotoDocumentIds: [],
            publicPhotoKeys: [],
            privacyNoticeAcknowledgedAt: privacyAckAt,
            truthDeclarationAccepted: false,
            lockedAt: null,
            submittedAt: null,
          },
        ],
        sessionOpt(session),
      );

      createdCampaignId = String(campaign._id);
    });

    await this.auditService.record({
      actorId: ownerId,
      actorType: 'USER',
      action: 'CAMPAIGN_DRAFT_CREATED',
      resourceType: 'campaign',
      resourceId: createdCampaignId,
      outcome: 'SUCCESS',
      requestId,
    });

    return this.getOwnerCampaignDetail(createdCampaignId, ownerId);
  }

  async listOwnerCampaigns(ownerId: string): Promise<CampaignSummaryDto[]> {
    const docs = await this.campaignModel
      .find({ ownerId: new Types.ObjectId(ownerId) })
      .sort({ updatedAt: -1 })
      .lean();
    return docs.map((doc) => toCampaignSummaryDto(doc));
  }

  async getOwnerCampaignDetail(
    campaignId: string,
    ownerId: string,
  ): Promise<CampaignOwnerDetailDto> {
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

    const [versions, logs] = await Promise.all([
      this.versionModel
        .find({ campaignId: campaign._id })
        .sort({ version: -1 })
        .lean(),
      this.verificationLogModel
        .find({ campaignId: campaign._id })
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const currentVersionDoc =
      versions.find((v) => v.version === campaign.version) || versions[0];
    if (!currentVersionDoc) {
      throw new NotFoundException({
        code: 'CAMPAIGN_VERSION_NOT_FOUND',
        message: 'Versi kampanye tidak ditemukan',
      });
    }

    const currentVersion = await this.hydrateVersionContent(currentVersionDoc, {
      useOwnerPhotoEndpoint: true,
    });

    return {
      ...toCampaignSummaryDto(campaign),
      appealChannel: campaign.appealChannel ?? null,
      verificationScope: campaign.verificationScope ?? null,
      currentVersion,
      versionHistory: versions.map((v) => ({
        id: String(v._id),
        version: v.version,
        title: v.title || '(Belum diberi judul)',
        targetIdr: formatIdrDecimalString(toBigInt(v.targetIdr)),
        submittedAt: v.submittedAt
          ? new Date(v.submittedAt).toISOString()
          : null,
        lockedAt: v.lockedAt ? new Date(v.lockedAt).toISOString() : null,
        documentCount: (v.documentIds || []).length,
      })),
      verificationLogs: logs
        .filter(
          (log) =>
            log.action !== 'TASK_CLAIMED' &&
            log.action !== 'VERIFIER_RECOMMENDATION',
        )
        .map((log) => toPublicVerificationLogDto(log)),
    };
  }

  async updateDraft(
    campaignId: string,
    ownerId: string,
    input: UpdateCampaignDraftInput,
  ): Promise<CampaignOwnerDetailDto> {
    if (!Types.ObjectId.isValid(campaignId)) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const campaign = await this.campaignModel.findById(campaignId);
    if (!campaign || String(campaign.ownerId) !== ownerId) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const currentVersion = await this.versionModel.findOne({
      campaignId: campaign._id,
      version: campaign.version,
    });
    if (!currentVersion || currentVersion.lockedAt !== null) {
      throw new ConflictException({
        code: 'CAMPAIGN_VERSION_LOCKED',
        message:
          'Versi kampanye yang sudah dikirim telah terkunci dan tidak dapat diubah langsung. Buat revisi versi baru terlebih dahulu.',
      });
    }

    if (input.title !== undefined) {
      currentVersion.title = input.title;
      campaign.title = input.title;
    }
    if (input.category !== undefined) {
      currentVersion.category = input.category;
      campaign.category = input.category;
    }
    if (input.organizerType !== undefined) {
      currentVersion.organizerType = input.organizerType;
    }
    if (input.purpose !== undefined) {
      currentVersion.purpose = input.purpose;
    }
    if (input.generalLocation !== undefined) {
      currentVersion.generalLocation = input.generalLocation;
    }
    if (input.beneficiaryRelation !== undefined) {
      currentVersion.beneficiaryRelation = input.beneficiaryRelation;
    }
    if (input.maskedBeneficiaryLabel !== undefined) {
      currentVersion.maskedBeneficiaryLabel = input.maskedBeneficiaryLabel;
    }
    if (input.story !== undefined) {
      currentVersion.story = input.story;
    }
    if (input.targetIdr !== undefined) {
      const targetBig = parseIdrDecimalString(input.targetIdr);
      currentVersion.targetIdr = targetBig;
      campaign.targetIdr = targetBig;
    }
    if (input.endsAt !== undefined) {
      const parsedDate = input.endsAt ? new Date(input.endsAt) : null;
      currentVersion.endsAt = parsedDate;
      campaign.endsAt = parsedDate;
    }
    if (input.budgetItems !== undefined) {
      currentVersion.budgetItems = input.budgetItems.map((item) => ({
        label: item.label,
        amountIdr: parseIdrDecimalString(item.amountIdr),
      }));
    }
    if (
      input.privacyNoticeAcknowledged === true &&
      !currentVersion.privacyNoticeAcknowledgedAt
    ) {
      currentVersion.privacyNoticeAcknowledgedAt = new Date();
    }
    if (input.truthDeclarationAccepted !== undefined) {
      currentVersion.truthDeclarationAccepted = input.truthDeclarationAccepted;
    }

    await Promise.all([currentVersion.save(), campaign.save()]);
    return this.getOwnerCampaignDetail(campaignId, ownerId);
  }

  async getOwnerPublicPreview(
    campaignId: string,
    ownerId: string,
  ): Promise<CampaignPublicDto> {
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

    const [versionDoc, owner] = await Promise.all([
      this.versionModel
        .findOne({ campaignId: campaign._id, version: campaign.version })
        .lean(),
      this.userModel.findById(campaign.ownerId).select('displayName').lean(),
    ]);
    if (!versionDoc) {
      throw new NotFoundException({
        code: 'CAMPAIGN_VERSION_NOT_FOUND',
        message: 'Versi kampanye tidak ditemukan',
      });
    }

    const publicPhotos =
      versionDoc.publicPhotoKeys?.length > 0
        ? versionDoc.publicPhotoKeys.map((key) => ({
            url: resolvePublicMediaUrl(key),
          }))
        : (versionDoc.publicPhotoDocumentIds || []).map((docId) => ({
            url: `/v1/documents/${String(docId)}/owner-photo`,
          }));

    return this.buildPublicCampaignDto({
      campaign,
      versionDoc,
      organizerDisplayName: owner?.displayName || 'Penggalang Dana',
      publicPhotos,
    });
  }

  async submitCampaign(
    campaignId: string,
    ownerId: string,
    requestId: string,
  ): Promise<CampaignOwnerDetailDto> {
    if (!Types.ObjectId.isValid(campaignId)) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const [campaign, owner] = await Promise.all([
      this.campaignModel.findById(campaignId).lean(),
      this.userModel.findById(ownerId).lean(),
    ]);

    if (!campaign || String(campaign.ownerId) !== ownerId) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }
    if (!owner || !owner.emailVerifiedAt) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Verifikasi alamat email Anda sebelum mengirim pengajuan',
      });
    }

    if (campaign.status !== 'DRAFT' && campaign.status !== 'PAUSED') {
      throw new ConflictException({
        code: 'CAMPAIGN_NOT_SUBMITTABLE',
        message: `Kampanye berstatus ${campaign.status} tidak dapat dikirim ulang tanpa membuat revisi versi baru`,
      });
    }

    const currentVersion = await this.versionModel
      .findOne({ campaignId: campaign._id, version: campaign.version })
      .lean();
    if (!currentVersion || currentVersion.lockedAt !== null) {
      throw new ConflictException({
        code: 'CAMPAIGN_VERSION_LOCKED',
        message: 'Versi kampanye ini sudah terkunci',
      });
    }

    // 1. Validasi kelengkapan kolom wajib (PRD 5.2 & U06)
    const fieldErrors: Array<{ field: string; message: string }> = [];
    if (!currentVersion.privacyNoticeAcknowledgedAt) {
      fieldErrors.push({
        field: 'privacyNoticeAcknowledged',
        message: 'Pemberitahuan privasi dan perlindungan data wajib disetujui',
      });
    }
    if (!currentVersion.title || currentVersion.title.trim().length < 10) {
      fieldErrors.push({
        field: 'title',
        message: 'Judul kampanye minimal 10 karakter',
      });
    }
    if (!currentVersion.purpose || currentVersion.purpose.trim().length < 15) {
      fieldErrors.push({
        field: 'purpose',
        message: 'Tujuan penggalangan minimal 15 karakter',
      });
    }
    if (
      !currentVersion.generalLocation ||
      currentVersion.generalLocation.trim().length < 3
    ) {
      fieldErrors.push({
        field: 'generalLocation',
        message: 'Lokasi umum penerima manfaat wajib diisi',
      });
    }
    if (
      !currentVersion.beneficiaryRelation ||
      currentVersion.beneficiaryRelation.trim().length < 3
    ) {
      fieldErrors.push({
        field: 'beneficiaryRelation',
        message: 'Hubungan dengan penerima manfaat wajib diisi',
      });
    }
    if (
      !currentVersion.maskedBeneficiaryLabel ||
      currentVersion.maskedBeneficiaryLabel.trim().length < 3
    ) {
      fieldErrors.push({
        field: 'maskedBeneficiaryLabel',
        message: 'Label penerima tersamarkan wajib diisi',
      });
    }
    if (!currentVersion.story || currentVersion.story.trim().length < 50) {
      fieldErrors.push({
        field: 'story',
        message: 'Cerita dan rencana penggunaan dana minimal 50 karakter',
      });
    }

    const targetIdr = toBigInt(currentVersion.targetIdr);
    if (targetIdr <= 0n) {
      fieldErrors.push({
        field: 'targetIdr',
        message: 'Target rupiah harus bernilai positif',
      });
    }

    if (
      !currentVersion.endsAt ||
      new Date(currentVersion.endsAt).getTime() <= Date.now() + 60_000
    ) {
      fieldErrors.push({
        field: 'endsAt',
        message: 'Tanggal berakhir kampanye harus berada di masa mendatang',
      });
    }

    const budgetCheck = validateBudgetMatchesTarget(
      formatIdrDecimalString(targetIdr),
      (currentVersion.budgetItems || []).map((item) => ({
        amountIdr: formatIdrDecimalString(toBigInt(item.amountIdr)),
      })),
    );
    if (!budgetCheck.valid) {
      fieldErrors.push({
        field: 'budgetItems',
        message:
          currentVersion.budgetItems.length === 0
            ? 'Rincian anggaran wajib diisi minimal satu pos'
            : `Jumlah rincian anggaran (${formatIdrDisplay(budgetCheck.totalBudgetIdr)}) harus sama persis dengan target dana (${formatIdrDisplay(budgetCheck.targetBigInt)})`,
      });
    }

    if (fieldErrors.length > 0) {
      throw new BadRequestException({
        code: 'SUBMISSION_VALIDATION_FAILED',
        message: fieldErrors[0].message,
        details: { fieldErrors },
      });
    }

    // 2. Validasi berkas teknis & 4 kelompok berkas wajib (PRD U06 & Bagian 7)
    if (
      (currentVersion.documentIds || []).length >
      CAMPAIGN_UPLOAD_LIMITS.MAX_FILES_PER_VERSION
    ) {
      throw new BadRequestException({
        code: 'MAX_FILES_PER_VERSION_EXCEEDED',
        message: `Jumlah berkas melebihi batas maksimal ${CAMPAIGN_UPLOAD_LIMITS.MAX_FILES_PER_VERSION} berkas per versi`,
      });
    }

    const allDocIds = [
      ...(currentVersion.documentIds || []),
      ...(currentVersion.publicPhotoDocumentIds || []),
    ];
    const attachedDocs = await this.documentModel
      .find({ _id: { $in: allDocIds } })
      .lean();

    const failedDocs = attachedDocs.filter(
      (doc) => doc.uploadStatus !== 'UPLOADED' || doc.scanStatus !== 'CLEAN',
    );
    if (failedDocs.length > 0) {
      const first = failedDocs[0];
      throw new UnprocessableEntityException({
        code: 'DOCUMENT_TECHNICAL_CHECK_FAILED',
        message: `Pengajuan ditolak: berkas "${first.originalFileName}" (${first.docType || 'FOTO PUBLIK'}) belum lolos pemeriksaan teknis (status: ${first.scanStatus}). Hapus atau unggah ulang berkas tersebut.`,
        details: {
          failedDocuments: failedDocs.map((d) => ({
            documentId: String(d._id),
            docType: d.docType,
            visibility: d.visibility,
            fileName: d.originalFileName,
            uploadStatus: d.uploadStatus,
            scanStatus: d.scanStatus,
            scanError: d.scanError,
          })),
        },
      });
    }

    const cleanPrivateDocTypes = new Set<DocumentType>(
      attachedDocs
        .filter(
          (d) =>
            d.visibility === 'PRIVATE' &&
            d.scanStatus === 'CLEAN' &&
            d.docType !== null,
        )
        .map((d) => d.docType as DocumentType),
    );

    const missingDocTypes = CAMPAIGN_UPLOAD_LIMITS.MANDATORY_DOC_TYPES.filter(
      (docType) => !cleanPrivateDocTypes.has(docType),
    );
    if (missingDocTypes.length > 0) {
      throw new BadRequestException({
        code: 'MISSING_MANDATORY_DOCUMENTS',
        message: `Keempat kelompok berkas wajib harus lengkap dan lolos pemeriksaan. Berkas yang belum ada: ${missingDocTypes.join(', ')}`,
        details: { missingDocTypes },
      });
    }

    // 3. Kunci versi & tulis VerificationLog + Outbox dalam transaksi MongoDB
    const now = new Date();
    const submissionNumber =
      campaign.submissionNumber || makeSubmissionNumber();
    const fromStatus = campaign.status;

    await runInMongoTransaction(this.connection, async (session) => {
      const updatedCampaign = await this.campaignModel.findOneAndUpdate(
        {
          _id: campaign._id,
          version: campaign.version,
          status: fromStatus,
        },
        {
          $set: {
            status: 'PENDING_VERIFICATION',
            submissionNumber,
            submittedAt: now,
            latestRecommendation: null,
            latestRecommendationVersion: null,
            latestRecommendedBy: null,
            latestRecommendedAt: null,
          },
        },
        { new: true, ...sessionOpt(session) },
      );

      if (!updatedCampaign) {
        throw new ConflictException({
          code: 'CAMPAIGN_CONCURRENT_UPDATE',
          message: 'Status kampanye berubah saat pengiriman. Muat ulang halaman.',
        });
      }

      await this.versionModel.updateOne(
        { _id: currentVersion._id, lockedAt: null },
        {
          $set: {
            truthDeclarationAccepted: true,
            lockedAt: now,
            submittedAt: now,
          },
        },
        sessionOpt(session),
      );

      await this.verificationLogModel.create(
        [
          {
            campaignId: campaign._id,
            version: campaign.version,
            actorId: new Types.ObjectId(ownerId),
            role: 'CAMPAIGNER',
            action: 'SUBMITTED',
            fromStatus,
            toStatus: 'PENDING_VERIFICATION',
            checks: [],
            fieldNotes: [],
            publicNote: `Pengajuan versi ${campaign.version} (${submissionNumber}) dikirim untuk verifikasi.`,
            internalNote: null,
            requestId,
          },
        ],
        sessionOpt(session),
      );

      await this.outboxModel.create(
        [
          {
            eventKey: `campaign:${String(campaign._id)}:v${campaign.version}:submitted:${now.getTime()}`,
            eventType: 'CAMPAIGN_NOTIFICATION',
            payload: {
              userId: ownerId,
              userEmail: owner.email,
              type: 'CAMPAIGN_SUBMITTED',
              title: `Pengajuan "${currentVersion.title}" Menunggu Verifikasi`,
              message: `Pengajuan kampanye Anda (Nomor ${submissionNumber}, versi ${campaign.version}) telah dikunci dan masuk antrean verifikasi.`,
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
      eventName: 'submission_sent',
      actorId: ownerId,
      entityId: campaignId,
      status: 'PENDING_VERIFICATION',
    });

    await this.auditService.record({
      actorId: ownerId,
      actorType: 'USER',
      action: 'CAMPAIGN_SUBMITTED',
      resourceType: 'campaign',
      resourceId: campaignId,
      outcome: 'SUCCESS',
      requestId,
      changes: {
        version: campaign.version,
        submissionNumber,
      },
    });

    return this.getOwnerCampaignDetail(campaignId, ownerId);
  }

  async startRevision(
    campaignId: string,
    ownerId: string,
    input: StartCampaignRevisionInput,
    requestId: string,
  ): Promise<CampaignOwnerDetailDto> {
    if (!Types.ObjectId.isValid(campaignId)) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const [campaign, owner] = await Promise.all([
      this.campaignModel.findById(campaignId).lean(),
      this.userModel.findById(ownerId).lean(),
    ]);
    if (!campaign || String(campaign.ownerId) !== ownerId || !owner) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    if (campaign.status !== 'NEEDS_REVISION' && campaign.status !== 'ACTIVE') {
      throw new BadRequestException({
        code: 'REVISION_NOT_ALLOWED',
        message: `Revisi versi baru hanya dapat dibuat saat status Perlu Revisi atau untuk perubahan material pada kampanye Aktif (status saat ini: ${campaign.status})`,
      });
    }

    const isMaterialEditOnActive = campaign.status === 'ACTIVE';
    if (
      isMaterialEditOnActive &&
      (!input.reason || input.reason.trim().length < 10)
    ) {
      throw new BadRequestException({
        code: 'MATERIAL_CHANGE_REASON_REQUIRED',
        message:
          'Alasan perubahan material pada kampanye aktif wajib diisi minimal 10 karakter',
      });
    }

    const prevVersion = await this.versionModel
      .findOne({ campaignId: campaign._id, version: campaign.version })
      .lean();
    if (!prevVersion) {
      throw new NotFoundException({
        code: 'CAMPAIGN_VERSION_NOT_FOUND',
        message: 'Versi sebelumnya tidak ditemukan',
      });
    }

    // Mewarisi hanya berkas berstatus CLEAN agar berkas lama yang valid tidak perlu diunggah ulang,
    // sementara versi lama (prevVersion) tetap utuh & tidak dimodifikasi untuk audit (PRD U07)
    const prevDocs = await this.documentModel
      .find({
        _id: {
          $in: [
            ...(prevVersion.documentIds || []),
            ...(prevVersion.publicPhotoDocumentIds || []),
          ],
        },
        scanStatus: 'CLEAN',
        uploadStatus: 'UPLOADED',
      })
      .select('_id visibility')
      .lean();

    const inheritedPrivateIds = prevDocs
      .filter((d) => d.visibility === 'PRIVATE')
      .map((d) => d._id);
    const inheritedPublicPhotoIds = prevDocs
      .filter((d) => d.visibility === 'PUBLIC_PHOTO')
      .map((d) => d._id);

    const nextVersion = campaign.version + 1;
    const nextStatus = isMaterialEditOnActive ? 'PAUSED' : 'DRAFT';
    const now = new Date();

    await runInMongoTransaction(this.connection, async (session) => {
      const updated = await this.campaignModel.findOneAndUpdate(
        {
          _id: campaign._id,
          version: campaign.version,
          status: campaign.status,
        },
        {
          $set: {
            status: nextStatus,
            version: nextVersion,
            ...(isMaterialEditOnActive ? { publicVersionId: null } : {}),
            latestRecommendation: null,
            latestRecommendationVersion: null,
            latestRecommendedBy: null,
            latestRecommendedAt: null,
          },
        },
        { new: true, ...sessionOpt(session) },
      );

      if (!updated) {
        throw new ConflictException({
          code: 'CAMPAIGN_CONCURRENT_UPDATE',
          message: 'Status kampanye berubah bersamaan. Silakan muat ulang.',
        });
      }

      await this.versionModel.create(
        [
          {
            campaignId: campaign._id,
            version: nextVersion,
            title: prevVersion.title,
            category: prevVersion.category,
            organizerType: prevVersion.organizerType,
            purpose: prevVersion.purpose,
            generalLocation: prevVersion.generalLocation,
            beneficiaryRelation: prevVersion.beneficiaryRelation,
            maskedBeneficiaryLabel: prevVersion.maskedBeneficiaryLabel,
            story: prevVersion.story,
            targetIdr: prevVersion.targetIdr,
            endsAt: prevVersion.endsAt,
            budgetItems: prevVersion.budgetItems,
            documentIds: inheritedPrivateIds,
            publicPhotoDocumentIds: inheritedPublicPhotoIds,
            publicPhotoKeys: [],
            privacyNoticeAcknowledgedAt:
              prevVersion.privacyNoticeAcknowledgedAt || now,
            truthDeclarationAccepted: false,
            lockedAt: null,
            submittedAt: null,
          },
        ],
        sessionOpt(session),
      );

      await this.verificationLogModel.create(
        [
          {
            campaignId: campaign._id,
            version: nextVersion,
            actorId: new Types.ObjectId(ownerId),
            role: 'CAMPAIGNER',
            action: isMaterialEditOnActive
              ? 'MATERIAL_CHANGE_PAUSED'
              : 'REVISION_STARTED',
            fromStatus: campaign.status,
            toStatus: nextStatus,
            checks: [],
            fieldNotes: [],
            publicNote: isMaterialEditOnActive
              ? `Penggalang mengajukan perubahan material (${input.reason!.trim()}). Penerimaan dijeda hingga versi ${nextVersion} diverifikasi ulang.`
              : `Pemohon memulai draf revisi versi ${nextVersion}.`,
            internalNote: null,
            requestId,
          },
        ],
        sessionOpt(session),
      );

      if (isMaterialEditOnActive) {
        await this.outboxModel.create(
          [
            {
              eventKey: `campaign:${String(campaign._id)}:v${nextVersion}:paused:${now.getTime()}`,
              eventType: 'CAMPAIGN_NOTIFICATION',
              payload: {
                userId: ownerId,
                userEmail: owner.email,
                type: 'CAMPAIGN_PAUSED_REVERIFY',
                title: `Kampanye "${prevVersion.title}" Dijeda untuk Verifikasi Ulang`,
                message: `Karena ada perubahan material, publikasi dijeda sementara. Lengkapi dan kirim versi ${nextVersion} agar dapat diaktifkan kembali.`,
                campaignId: String(campaign._id),
                campaignVersion: nextVersion,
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

    if (isMaterialEditOnActive) {
      await this.outboxProcessor.processPending();
    }

    await this.auditService.record({
      actorId: ownerId,
      actorType: 'USER',
      action: isMaterialEditOnActive
        ? 'CAMPAIGN_MATERIAL_REVISION_PAUSED'
        : 'CAMPAIGN_REVISION_STARTED',
      resourceType: 'campaign',
      resourceId: campaignId,
      outcome: 'SUCCESS',
      reason: input.reason || null,
      requestId,
      changes: { previousVersion: campaign.version, nextVersion },
    });

    return this.getOwnerCampaignDetail(campaignId, ownerId);
  }

  /**
   * Katalog Publik (PRD 6.1 & U02):
   * Hanya menampilkan kampanye ACTIVE dalam periode sah, membaca STRICTLY dari publicVersionId.
   * KTP, surat resmi, documentIds, objectKey, dan internalNote TIDAK PERNAH dimuat.
   */
  async listPublicCampaigns(params: {
    q?: string;
    category?: string;
    cursor?: string;
    limit?: number;
  }): Promise<PublicCampaignListResponseDto> {
    const now = new Date();
    const filter: FilterQuery<CampaignDocument> = {
      status: 'ACTIVE',
      publicVersionId: { $ne: null },
      endsAt: { $gt: now },
    };

    if (params.category && params.category.trim()) {
      filter.category = params.category.trim().toUpperCase();
    }
    if (params.q && params.q.trim()) {
      const rx = new RegExp(escapeRegex(params.q.trim()), 'i');
      filter.$or = [{ title: rx }, { slug: rx }];
    }

    const total = await this.campaignModel.countDocuments(filter);

    if (params.cursor && Types.ObjectId.isValid(params.cursor)) {
      filter._id = { $lt: new Types.ObjectId(params.cursor) };
    }

    const limit = Math.min(50, Math.max(1, params.limit ?? 12));
    const campaigns = await this.campaignModel
      .find(filter)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .lean();

    const hasMore = campaigns.length > limit;
    const slice = hasMore ? campaigns.slice(0, limit) : campaigns;
    const nextCursor = hasMore ? String(slice[slice.length - 1]._id) : null;

    if (slice.length === 0) {
      return { items: [], nextCursor: null, total };
    }

    const versionIds = slice
      .map((c) => c.publicVersionId)
      .filter((id): id is Types.ObjectId => Boolean(id));
    const ownerIds = slice.map((c) => c.ownerId);

    const [versions, owners] = await Promise.all([
      this.versionModel.find({ _id: { $in: versionIds } }).lean(),
      this.userModel
        .find({ _id: { $in: ownerIds } })
        .select('_id displayName')
        .lean(),
    ]);

    const versionMap = new Map(versions.map((v) => [String(v._id), v]));
    const ownerMap = new Map(owners.map((u) => [String(u._id), u.displayName]));

    const items: CampaignPublicDto[] = [];
    for (const c of slice) {
      const ver = c.publicVersionId
        ? versionMap.get(String(c.publicVersionId))
        : null;
      if (!ver) continue;
      items.push(
        this.buildPublicCampaignDto({
          campaign: c,
          versionDoc: ver,
          organizerDisplayName:
            ownerMap.get(String(c.ownerId)) || 'Penggalang Dana',
          publicPhotos: (ver.publicPhotoKeys || []).map((key) => ({
            url: resolvePublicMediaUrl(key),
          })),
        }),
      );
    }

    return { items, nextCursor, total };
  }

  /**
   * Detail Kampanye Publik (PRD U02 & Sprint 2 Exit Criteria):
   * Tautan draf / belum aktif / ditolak mengembalikan 404 tanpa membocorkan isi.
   */
  async getPublicCampaign(idOrSlug: string): Promise<CampaignPublicDto> {
    const query: FilterQuery<CampaignDocument> = Types.ObjectId.isValid(idOrSlug)
      ? { $or: [{ _id: new Types.ObjectId(idOrSlug) }, { slug: idOrSlug }] }
      : { slug: idOrSlug.toLowerCase().trim() };

    const campaign = await this.campaignModel
      .findOne({
        ...query,
        status: 'ACTIVE',
        publicVersionId: { $ne: null },
      })
      .lean();

    if (!campaign || !campaign.publicVersionId) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye aktif tidak ditemukan',
      });
    }

    const [versionDoc, owner] = await Promise.all([
      this.versionModel.findById(campaign.publicVersionId).lean(),
      this.userModel.findById(campaign.ownerId).select('displayName').lean(),
    ]);

    if (!versionDoc) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye aktif tidak ditemukan',
      });
    }

    return this.buildPublicCampaignDto({
      campaign,
      versionDoc,
      organizerDisplayName: owner?.displayName || 'Penggalang Dana',
      publicPhotos: (versionDoc.publicPhotoKeys || []).map((key) => ({
        url: resolvePublicMediaUrl(key),
      })),
    });
  }

  async hydrateVersionContent(
    versionDoc: CampaignVersion & { _id: Types.ObjectId },
    options: { useOwnerPhotoEndpoint: boolean },
  ): Promise<CampaignVersionContentDto> {
    const allIds = [
      ...(versionDoc.documentIds || []),
      ...(versionDoc.publicPhotoDocumentIds || []),
    ];
    const docs =
      allIds.length > 0
        ? await this.documentModel.find({ _id: { $in: allIds } }).lean()
        : [];
    const docMap = new Map(docs.map((d) => [String(d._id), d]));

    const privateDocs = (versionDoc.documentIds || [])
      .map((id) => docMap.get(String(id)))
      .filter((d): d is NonNullable<typeof d> => Boolean(d))
      .map((d) => toDocumentAssetDto(d));

    const versionPublicKeys = versionDoc.publicPhotoKeys || [];
    const matchedKeys = new Set<string>();

    const docPublicPhotos = (versionDoc.publicPhotoDocumentIds || [])
      .map((id) => docMap.get(String(id)))
      .filter((d): d is NonNullable<typeof d> => Boolean(d))
      .map((d) => {
        const matchedKey = versionPublicKeys.find((k) =>
          k.includes(String(d._id)),
        );
        if (matchedKey) {
          matchedKeys.add(matchedKey);
        }
        return {
          documentId: String(d._id),
          fileName: d.originalFileName,
          publicUrl: matchedKey
            ? resolvePublicMediaUrl(matchedKey)
            : d.storageArea === 'public'
              ? resolvePublicMediaUrl(d.objectKey)
              : options.useOwnerPhotoEndpoint
                ? `/v1/documents/${String(d._id)}/owner-photo`
                : '',
          scanStatus: d.scanStatus,
        };
      });

    const directPublicPhotos = versionPublicKeys
      .filter((key) => !matchedKeys.has(key))
      .map((key, idx) => {
        const resolved = resolvePublicMediaUrl(key);
        const cleanName =
          resolved.split('/').pop()?.split('?')[0] || `foto-${idx + 1}.jpg`;
        return {
          documentId: `public:${idx}:${cleanName}`,
          fileName: cleanName,
          publicUrl: resolved,
          scanStatus: 'CLEAN' as const,
        };
      });

    const publicPhotos = [...docPublicPhotos, ...directPublicPhotos];

    return {
      id: String(versionDoc._id),
      version: versionDoc.version,
      title: versionDoc.title || '',
      category: versionDoc.category,
      organizerType: versionDoc.organizerType || 'INDIVIDUAL',
      purpose: versionDoc.purpose || '',
      generalLocation: versionDoc.generalLocation || '',
      beneficiaryRelation: versionDoc.beneficiaryRelation || '',
      maskedBeneficiaryLabel: versionDoc.maskedBeneficiaryLabel || '',
      story: versionDoc.story || '',
      targetIdr: formatIdrDecimalString(toBigInt(versionDoc.targetIdr)),
      endsAt: versionDoc.endsAt
        ? new Date(versionDoc.endsAt).toISOString()
        : null,
      budgetItems: (versionDoc.budgetItems || []).map((item) => ({
        label: item.label,
        amountIdr: formatIdrDecimalString(toBigInt(item.amountIdr)),
      })),
      documents: privateDocs,
      publicPhotos,
      privacyNoticeAcknowledgedAt: versionDoc.privacyNoticeAcknowledgedAt
        ? new Date(versionDoc.privacyNoticeAcknowledgedAt).toISOString()
        : null,
      truthDeclarationAccepted: Boolean(versionDoc.truthDeclarationAccepted),
      lockedAt: versionDoc.lockedAt
        ? new Date(versionDoc.lockedAt).toISOString()
        : null,
      submittedAt: versionDoc.submittedAt
        ? new Date(versionDoc.submittedAt).toISOString()
        : null,
      verifiedAt: versionDoc.verifiedAt
        ? new Date(versionDoc.verifiedAt).toISOString()
        : null,
      verificationScope: versionDoc.verificationScope ?? null,
      createdAt: new Date(versionDoc.createdAt).toISOString(),
      updatedAt: new Date(versionDoc.updatedAt).toISOString(),
    };
  }

  private buildPublicCampaignDto(params: {
    campaign: Campaign & { _id: Types.ObjectId };
    versionDoc: CampaignVersion & { _id: Types.ObjectId };
    organizerDisplayName: string;
    publicPhotos: Array<{ url: string }>;
  }): CampaignPublicDto {
    const { campaign, versionDoc, organizerDisplayName, publicPhotos } = params;
    const raised = toBigInt(campaign.raisedIdr);
    const target = toBigInt(versionDoc.targetIdr);
    const paidOut = toBigInt(campaign.paidOutIdr);
    const progress = computeCampaignProgress(raised, target);

    // STRICT WHITELIST: tidak pernah mengekspos KTP, surat resmi, documentIds, objectKey, email, atau internalNote
    return {
      id: String(campaign._id),
      slug: campaign.slug,
      title: versionDoc.title,
      category: versionDoc.category,
      organizerType: versionDoc.organizerType || 'INDIVIDUAL',
      organizerDisplayName,
      purpose: versionDoc.purpose || '',
      generalLocation: versionDoc.generalLocation || '',
      beneficiaryRelation: versionDoc.beneficiaryRelation || '',
      maskedBeneficiaryLabel: versionDoc.maskedBeneficiaryLabel || '',
      story: versionDoc.story || '',
      targetIdr: formatIdrDecimalString(target),
      raisedIdr: formatIdrDecimalString(raised),
      paidOutIdr: formatIdrDecimalString(paidOut),
      progressPercent: progress.rawPercent,
      progressBarPercent: progress.barPercent,
      endsAt: versionDoc.endsAt
        ? new Date(versionDoc.endsAt).toISOString()
        : new Date().toISOString(),
      budgetItems: (versionDoc.budgetItems || []).map((item) => ({
        label: item.label,
        amountIdr: formatIdrDecimalString(toBigInt(item.amountIdr)),
      })),
      publicPhotos,
      verifiedAt: versionDoc.verifiedAt
        ? new Date(versionDoc.verifiedAt).toISOString()
        : campaign.approvedAt
          ? new Date(campaign.approvedAt).toISOString()
          : null,
      verificationScope:
        versionDoc.verificationScope || campaign.verificationScope || null,
      version: versionDoc.version,
    };
  }
}
