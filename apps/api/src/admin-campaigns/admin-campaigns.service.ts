import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import * as crypto from 'node:crypto';
import { Connection, FilterQuery, Model, Types } from 'mongoose';
import {
  CAMPAIGN_UPLOAD_LIMITS,
  DEFAULT_APPEAL_CHANNEL,
  DEFAULT_VERIFICATION_SCOPE,
  canDecideCampaign,
  canRecommendCampaign,
  formatIdrDecimalString,
  type AdminCampaignDetailDto,
  type AdminCampaignQueueItemDto,
  type AdminCampaignDecisionInput,
  type CampaignStatus,
  type DocumentPreviewTokenDto,
  type DocumentType,
  type NotificationType,
  type PaginatedResponseDto,
  type StaffRole,
  type VerificationLogStaffDto,
  type VerifierRecommendationInput,
} from '@smart-sedekah/shared';
import { AuditService } from '../audit/audit.service';
import { CampaignsService } from '../campaigns/campaigns.service';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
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
  StaffUser,
  StaffUserDocument,
  User,
  UserDocument,
  VerificationLog,
  VerificationLogDocument,
} from '../database/schemas';
import { DocumentsService } from '../documents/documents.service';
import { OutboxProcessorService } from '../notifications/outbox-processor.service';
import {
  FileInspectionError,
  inspectUploadedFile,
} from '../storage/file-inspector.util';
import { MalwareScannerService } from '../storage/malware-scanner.service';
import {
  ObjectStorageService,
  resolvePublicMediaUrl,
} from '../storage/object-storage.service';
import { applyDocumentWatermark } from '../storage/watermark.util';
import { AnalyticsService } from '../system/analytics.service';
import { SystemControlsService } from '../system/system-controls.service';

interface StaffActor {
  id: string;
  email: string;
  displayName: string;
  roles: string[];
  sessionVersion: number;
}

interface PreviewTokenPayload {
  sub: string;
  sv: number;
  docId: string;
  campaignId: string;
  version: number;
  watermarkText: string;
  jti: string;
  aud: 'smart-sedekah-doc-preview';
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

@Injectable()
export class AdminCampaignsService {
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
    @InjectModel(StaffUser.name)
    private readonly staffModel: Model<StaffUserDocument>,
    private readonly jwtService: JwtService,
    private readonly campaignsService: CampaignsService,
    private readonly documentsService: DocumentsService,
    private readonly storageService: ObjectStorageService,
    private readonly malwareScanner: MalwareScannerService,
    private readonly outboxProcessor: OutboxProcessorService,
    private readonly auditService: AuditService,
    private readonly systemControls: SystemControlsService,
    private readonly analytics: AnalyticsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async listQueue(params: {
    status?: string;
    category?: string;
    assignedVerifierId?: string;
    unassigned?: boolean;
    minAgeHours?: number;
    maxAgeHours?: number;
    q?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResponseDto<AdminCampaignQueueItemDto>> {
    const filter: FilterQuery<CampaignDocument> = {};

    if (params.status && params.status.trim()) {
      filter.status = params.status.trim().toUpperCase();
    } else {
      filter.status = { $ne: 'DRAFT' };
    }

    if (params.category && params.category.trim()) {
      filter.category = params.category.trim().toUpperCase();
    }

    if (params.unassigned) {
      filter.assignedVerifierId = null;
    } else if (
      params.assignedVerifierId &&
      Types.ObjectId.isValid(params.assignedVerifierId)
    ) {
      filter.assignedVerifierId = new Types.ObjectId(params.assignedVerifierId);
    }

    const nowMs = Date.now();
    if (
      params.minAgeHours !== undefined &&
      Number.isFinite(params.minAgeHours) &&
      params.minAgeHours >= 0
    ) {
      filter.submittedAt = {
        ...(filter.submittedAt as Record<string, unknown>),
        $lte: new Date(nowMs - params.minAgeHours * 3600_000),
      };
    }
    if (
      params.maxAgeHours !== undefined &&
      Number.isFinite(params.maxAgeHours) &&
      params.maxAgeHours >= 0
    ) {
      filter.submittedAt = {
        ...(filter.submittedAt as Record<string, unknown>),
        $gte: new Date(nowMs - params.maxAgeHours * 3600_000),
      };
    }

    if (params.q && params.q.trim()) {
      const q = params.q.trim();
      const rx = new RegExp(escapeRegex(q), 'i');
      const orClauses: FilterQuery<CampaignDocument>[] = [
        { title: rx },
        { slug: rx },
        { submissionNumber: rx },
      ];
      if (Types.ObjectId.isValid(q)) {
        orClauses.push({ _id: new Types.ObjectId(q) });
      }
      filter.$or = orClauses;
    }

    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(100, Math.max(1, params.limit ?? 20));
    const skip = (page - 1) * limit;

    const [docs, total] = await Promise.all([
      this.campaignModel
        .find(filter)
        .sort({ submittedAt: 1, createdAt: 1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.campaignModel.countDocuments(filter),
    ]);

    const ownerIds = docs.map((d) => d.ownerId);
    const verifierIds = docs
      .map((d) => d.assignedVerifierId)
      .filter((id): id is Types.ObjectId => Boolean(id));

    const [owners, verifiers] = await Promise.all([
      this.userModel
        .find({ _id: { $in: ownerIds } })
        .select('_id displayName email')
        .lean(),
      verifierIds.length > 0
        ? this.staffModel
            .find({ _id: { $in: verifierIds } })
            .select('_id displayName')
            .lean()
        : Promise.resolve([]),
    ]);

    const ownerMap = new Map(owners.map((u) => [String(u._id), u]));
    const verifierMap = new Map(verifiers.map((s) => [String(s._id), s]));

    const items: AdminCampaignQueueItemDto[] = docs.map((doc) => {
      const owner = ownerMap.get(String(doc.ownerId));
      const verifier = doc.assignedVerifierId
        ? verifierMap.get(String(doc.assignedVerifierId))
        : null;
      const baseTime = doc.submittedAt
        ? new Date(doc.submittedAt).getTime()
        : new Date(doc.createdAt).getTime();
      const ageHours = Math.max(
        0,
        Number(((nowMs - baseTime) / 3600_000).toFixed(1)),
      );

      return {
        id: String(doc._id),
        slug: doc.slug,
        submissionNumber: doc.submissionNumber ?? null,
        title: doc.title || '(Tanpa judul)',
        category: doc.category,
        targetIdr: formatIdrDecimalString(toBigInt(doc.targetIdr)),
        endsAt: doc.endsAt ? new Date(doc.endsAt).toISOString() : null,
        status: doc.status,
        version: doc.version,
        ownerId: String(doc.ownerId),
        ownerDisplayName: owner?.displayName || 'Penggalang',
        ownerEmail: owner?.email || '-',
        assignedVerifierId: doc.assignedVerifierId
          ? String(doc.assignedVerifierId)
          : null,
        assignedVerifierName: verifier?.displayName || null,
        assignedAt: doc.assignedAt
          ? new Date(doc.assignedAt).toISOString()
          : null,
        submittedAt: doc.submittedAt
          ? new Date(doc.submittedAt).toISOString()
          : null,
        ageHours,
        latestRecommendation: doc.latestRecommendation ?? null,
        latestRecommendationVersion: doc.latestRecommendationVersion ?? null,
        lastDecisionAt: doc.lastDecisionAt
          ? new Date(doc.lastDecisionAt).toISOString()
          : null,
        updatedAt: new Date(doc.updatedAt).toISOString(),
      };
    });

    return { items, total, page, limit };
  }

  async getCampaignDetail(campaignId: string): Promise<AdminCampaignDetailDto> {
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

    const [owner, verifier, versionsRaw, logsRaw] = await Promise.all([
      this.userModel
        .findById(campaign.ownerId)
        .select('_id displayName email')
        .lean(),
      campaign.assignedVerifierId
        ? this.staffModel
            .findById(campaign.assignedVerifierId)
            .select('_id displayName')
            .lean()
        : Promise.resolve(null),
      this.versionModel
        .find({ campaignId: campaign._id })
        .sort({ version: -1 })
        .lean(),
      this.verificationLogModel
        .find({ campaignId: campaign._id })
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const staffActorIds = logsRaw
      .filter((l) => l.role !== 'CAMPAIGNER')
      .map((l) => l.actorId);
    const staffActors =
      staffActorIds.length > 0
        ? await this.staffModel
            .find({ _id: { $in: staffActorIds } })
            .select('_id displayName')
            .lean()
        : [];
    const staffNameMap = new Map(
      staffActors.map((s) => [String(s._id), s.displayName]),
    );

    const versions = await Promise.all(
      versionsRaw.map((v) =>
        this.campaignsService.hydrateVersionContent(v, {
          useOwnerPhotoEndpoint: false,
        }),
      ),
    );

    const verificationLogs: VerificationLogStaffDto[] = logsRaw.map((log) => ({
      id: String(log._id),
      version: log.version,
      actorId: String(log.actorId),
      actorDisplayName:
        log.role === 'CAMPAIGNER'
          ? owner?.displayName || 'Penggalang'
          : staffNameMap.get(String(log.actorId)) || 'Staf',
      role: log.role,
      action: log.action,
      fromStatus: log.fromStatus,
      toStatus: log.toStatus,
      recommendation: log.recommendation ?? null,
      verificationScope: log.verificationScope ?? null,
      checks: (log.checks || []).map((c) => ({
        documentId: String(c.documentId),
        docType: c.docType,
        status: c.status,
        issuerConfirmationSource: c.issuerConfirmationSource ?? null,
        note: c.note ?? null,
      })),
      fieldNotes: (log.fieldNotes || []).map((f) => ({
        field: f.field,
        status: f.status,
        note: f.note ?? null,
      })),
      publicNote: log.publicNote ?? null,
      internalNote: log.internalNote ?? null,
      requestId: log.requestId,
      createdAt: new Date(log.createdAt).toISOString(),
    }));

    const baseTime = campaign.submittedAt
      ? new Date(campaign.submittedAt).getTime()
      : new Date(campaign.createdAt).getTime();
    const ageHours = Math.max(
      0,
      Number(((Date.now() - baseTime) / 3600_000).toFixed(1)),
    );

    return {
      id: String(campaign._id),
      slug: campaign.slug,
      submissionNumber: campaign.submissionNumber ?? null,
      title: campaign.title || '(Tanpa judul)',
      category: campaign.category,
      targetIdr: formatIdrDecimalString(toBigInt(campaign.targetIdr)),
      endsAt: campaign.endsAt ? new Date(campaign.endsAt).toISOString() : null,
      status: campaign.status,
      version: campaign.version,
      ownerId: String(campaign.ownerId),
      ownerDisplayName: owner?.displayName || 'Penggalang',
      ownerEmail: owner?.email || '-',
      assignedVerifierId: campaign.assignedVerifierId
        ? String(campaign.assignedVerifierId)
        : null,
      assignedVerifierName: verifier?.displayName || null,
      assignedAt: campaign.assignedAt
        ? new Date(campaign.assignedAt).toISOString()
        : null,
      submittedAt: campaign.submittedAt
        ? new Date(campaign.submittedAt).toISOString()
        : null,
      ageHours,
      latestRecommendation: campaign.latestRecommendation ?? null,
      latestRecommendationVersion: campaign.latestRecommendationVersion ?? null,
      lastDecisionAt: campaign.lastDecisionAt
        ? new Date(campaign.lastDecisionAt).toISOString()
        : null,
      updatedAt: new Date(campaign.updatedAt).toISOString(),
      verificationScope: campaign.verificationScope ?? null,
      appealChannel: campaign.appealChannel ?? null,
      publicVersionId: campaign.publicVersionId
        ? String(campaign.publicVersionId)
        : null,
      approvedBy: campaign.approvedBy ? String(campaign.approvedBy) : null,
      approvedAt: campaign.approvedAt
        ? new Date(campaign.approvedAt).toISOString()
        : null,
      versions,
      verificationLogs,
    };
  }

  async claimTask(
    campaignId: string,
    actor: StaffActor,
    requestId: string,
  ): Promise<AdminCampaignDetailDto> {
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
    if (campaign.status !== 'PENDING_VERIFICATION') {
      throw new BadRequestException({
        code: 'CAMPAIGN_NOT_IN_QUEUE',
        message: `Tugas hanya dapat diambil untuk kampanye berstatus Menunggu Verifikasi (saat ini: ${campaign.status})`,
      });
    }

    const owner = await this.userModel
      .findById(campaign.ownerId)
      .select('emailNormalized')
      .lean();
    const sod = canRecommendCampaign(
      owner?.emailNormalized || '',
      actor.email,
      actor.roles as StaffRole[],
    );
    if (!sod.allowed) {
      await this.auditService.record({
        actorId: actor.id,
        actorType: 'STAFF',
        actorRoles: actor.roles,
        action: 'CAMPAIGN_TASK_CLAIM',
        resourceType: 'campaign',
        resourceId: campaignId,
        outcome: 'DENIED',
        reason: sod.reason,
        requestId,
      });
      throw new ForbiddenException({
        code: 'SELF_VERIFICATION_FORBIDDEN',
        message: sod.reason,
      });
    }

    const staffObjectId = new Types.ObjectId(actor.id);
    const updated = await this.campaignModel.findOneAndUpdate(
      {
        _id: campaign._id,
        status: 'PENDING_VERIFICATION',
        $or: [
          { assignedVerifierId: null },
          { assignedVerifierId: staffObjectId },
        ],
      },
      {
        $set: {
          assignedVerifierId: staffObjectId,
          assignedAt: new Date(),
        },
      },
      { new: true },
    );

    if (!updated) {
      throw new ConflictException({
        code: 'TASK_ALREADY_CLAIMED',
        message: 'Pengajuan ini sudah diambil oleh Verifikator lain',
      });
    }

    await this.verificationLogModel.create({
      campaignId: campaign._id,
      version: campaign.version,
      actorId: staffObjectId,
      role: 'VERIFIER',
      action: 'TASK_CLAIMED',
      fromStatus: campaign.status,
      toStatus: campaign.status,
      checks: [],
      fieldNotes: [],
      publicNote: null,
      internalNote: `Tugas diambil oleh ${actor.displayName}`,
      requestId,
    });

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'CAMPAIGN_TASK_CLAIM',
      resourceType: 'campaign',
      resourceId: campaignId,
      outcome: 'SUCCESS',
      requestId,
      changes: { version: campaign.version },
    });

    return this.getCampaignDetail(campaignId);
  }

  async issueDocumentPreviewToken(
    documentId: string,
    actor: StaffActor,
    requestId: string,
  ): Promise<DocumentPreviewTokenDto> {
    if (!Types.ObjectId.isValid(documentId)) {
      throw new NotFoundException({
        code: 'DOCUMENT_NOT_FOUND',
        message: 'Dokumen tidak ditemukan',
      });
    }

    const doc = await this.documentModel.findById(documentId).lean();
    if (!doc || doc.scanStatus !== 'CLEAN' || doc.uploadStatus !== 'UPLOADED') {
      throw new NotFoundException({
        code: 'DOCUMENT_NOT_AVAILABLE',
        message: 'Dokumen tidak ditemukan atau belum lolos pemeriksaan teknis',
      });
    }

    const campaign = await this.campaignModel.findById(doc.campaignId).lean();
    if (!campaign) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    // PRD 3.2: Verifikator hanya memeriksa berkas yang ditugaskan kepadanya
    const isAdmin = actor.roles.includes('ADMIN');
    if (
      !isAdmin &&
      (!campaign.assignedVerifierId ||
        String(campaign.assignedVerifierId) !== actor.id)
    ) {
      await this.auditService.record({
        actorId: actor.id,
        actorType: 'STAFF',
        actorRoles: actor.roles,
        action: 'DOCUMENT_PREVIEW_ACCESS',
        resourceType: 'document',
        resourceId: documentId,
        outcome: 'DENIED',
        reason:
          'Verifikator mencoba mengakses berkas privat pada pengajuan yang belum diklaim',
        requestId,
        changes: {
          campaignId: String(campaign._id),
          version: doc.version,
          docType: doc.docType,
        },
      });
      throw new ForbiddenException({
        code: 'DOCUMENT_PREVIEW_ASSIGNMENT_REQUIRED',
        message:
          'Ambil tugas verifikasi pada kampanye ini terlebih dahulu sebelum membuka berkas privat',
      });
    }

    const ttlSeconds = CAMPAIGN_UPLOAD_LIMITS.PREVIEW_TOKEN_TTL_SECONDS; // maks 60 detik
    const now = new Date();
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
    const watermarkText = `RAHASIA | ${actor.email} | v${doc.version} | ${now.toISOString()} | ${requestId.slice(0, 8)}`;

    const token = await this.jwtService.signAsync(
      {
        sub: actor.id,
        sv: actor.sessionVersion,
        docId: String(doc._id),
        campaignId: String(campaign._id),
        version: doc.version,
        watermarkText,
        jti: crypto.randomUUID(),
        aud: 'smart-sedekah-doc-preview',
      } satisfies PreviewTokenPayload,
      {
        secret: this.config.jwtStaffSecret,
        expiresIn: ttlSeconds,
      },
    );

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'DOCUMENT_PREVIEW_TOKEN_ISSUED',
      resourceType: 'document',
      resourceId: String(doc._id),
      outcome: 'SUCCESS',
      requestId,
      changes: {
        campaignId: String(campaign._id),
        version: doc.version,
        docType: doc.docType,
        ttlSeconds,
        expiresAt: expiresAt.toISOString(),
      },
    });

    return {
      documentId: String(doc._id),
      previewUrl: `/v1/admin/documents/${String(doc._id)}/preview?token=${encodeURIComponent(token)}`,
      expiresAt: expiresAt.toISOString(),
      ttlSeconds,
      mimeType: doc.mimeType,
      watermarkText,
    };
  }

  async renderWatermarkedDocumentPreview(params: {
    documentId: string;
    token: string;
    actor: StaffActor;
    requestId: string;
  }): Promise<{
    buffer: Buffer;
    contentType: string;
    watermarkText: string;
  }> {
    const { documentId, token, actor, requestId } = params;
    if (!token || !Types.ObjectId.isValid(documentId)) {
      throw new UnauthorizedException({
        code: 'PREVIEW_TOKEN_REQUIRED',
        message: 'Token pratinjau dokumen berumur 60 detik diperlukan',
      });
    }

    let payload: PreviewTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<PreviewTokenPayload>(token, {
        secret: this.config.jwtStaffSecret,
        audience: 'smart-sedekah-doc-preview',
      });
    } catch {
      await this.auditService.record({
        actorId: actor.id,
        actorType: 'STAFF',
        actorRoles: actor.roles,
        action: 'DOCUMENT_PREVIEW_RENDER',
        resourceType: 'document',
        resourceId: documentId,
        outcome: 'DENIED',
        reason: 'Token pratinjau dokumen telah kedaluwarsa (>60 detik) atau tidak valid',
        requestId,
      });
      throw new UnauthorizedException({
        code: 'PREVIEW_TOKEN_EXPIRED',
        message:
          'Tautan pratinjau dokumen telah kedaluwarsa (maksimal 60 detik). Minta pratinjau baru.',
      });
    }

    if (
      payload.docId !== documentId ||
      payload.sub !== actor.id ||
      payload.sv !== actor.sessionVersion
    ) {
      await this.auditService.record({
        actorId: actor.id,
        actorType: 'STAFF',
        actorRoles: actor.roles,
        action: 'DOCUMENT_PREVIEW_RENDER',
        resourceType: 'document',
        resourceId: documentId,
        outcome: 'DENIED',
        reason: 'Token pratinjau tidak cocok dengan akun atau sesi staf aktif',
        requestId,
      });
      throw new ForbiddenException({
        code: 'PREVIEW_TOKEN_MISMATCH',
        message: 'Token pratinjau bukan milik sesi staf Anda',
      });
    }

    const doc = await this.documentModel.findById(documentId).lean();
    if (!doc || doc.scanStatus !== 'CLEAN') {
      throw new NotFoundException({
        code: 'DOCUMENT_NOT_FOUND',
        message: 'Dokumen tidak ditemukan',
      });
    }

    const campaign = await this.campaignModel.findById(doc.campaignId).lean();
    const isAdmin = actor.roles.includes('ADMIN');
    if (
      !isAdmin &&
      (!campaign || String(campaign.assignedVerifierId) !== actor.id)
    ) {
      throw new ForbiddenException({
        code: 'DOCUMENT_PREVIEW_ASSIGNMENT_REQUIRED',
        message: 'Akses pratinjau dibatasi untuk Verifikator yang ditugaskan',
      });
    }

    const plainBytes = await this.storageService.readPrivateDecrypted(
      doc.objectKey,
    );
    const watermarked = await applyDocumentWatermark({
      buffer: plainBytes,
      mimeType: doc.mimeType,
      watermarkText: payload.watermarkText,
    });

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'DOCUMENT_PREVIEW_RENDER',
      resourceType: 'document',
      resourceId: documentId,
      outcome: 'SUCCESS',
      requestId,
      changes: {
        campaignId: String(doc.campaignId),
        version: doc.version,
        docType: doc.docType,
      },
    });

    return {
      buffer: watermarked.buffer,
      contentType: watermarked.contentType,
      watermarkText: payload.watermarkText,
    };
  }

  async submitVerifierRecommendation(
    campaignId: string,
    input: VerifierRecommendationInput,
    actor: StaffActor,
    requestId: string,
  ): Promise<AdminCampaignDetailDto> {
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
    if (campaign.status !== 'PENDING_VERIFICATION') {
      throw new ConflictException({
        code: 'CAMPAIGN_NOT_PENDING_VERIFICATION',
        message: `Rekomendasi tidak dapat dikirim untuk status ${campaign.status}`,
      });
    }
    if (campaign.version !== input.version) {
      throw new ConflictException({
        code: 'CAMPAIGN_VERSION_CONFLICT',
        message: `Versi kampanye tidak cocok (diminta v${input.version}, terkini v${campaign.version})`,
      });
    }

    if (
      !campaign.assignedVerifierId ||
      String(campaign.assignedVerifierId) !== actor.id
    ) {
      throw new ForbiddenException({
        code: 'TASK_NOT_CLAIMED',
        message:
          'Ambil tugas verifikasi terlebih dahulu sebelum mengirim rekomendasi',
      });
    }

    const owner = await this.userModel
      .findById(campaign.ownerId)
      .select('emailNormalized')
      .lean();
    const sod = canRecommendCampaign(
      owner?.emailNormalized || '',
      actor.email,
      actor.roles as StaffRole[],
    );
    if (!sod.allowed) {
      await this.auditService.record({
        actorId: actor.id,
        actorType: 'STAFF',
        actorRoles: actor.roles,
        action: 'CAMPAIGN_RECOMMENDATION',
        resourceType: 'campaign',
        resourceId: campaignId,
        outcome: 'DENIED',
        reason: sod.reason,
        requestId,
      });
      throw new ForbiddenException({
        code: 'SELF_VERIFICATION_FORBIDDEN',
        message: sod.reason,
      });
    }

    const currentVersion = await this.versionModel
      .findOne({ campaignId: campaign._id, version: campaign.version })
      .lean();
    if (!currentVersion) {
      throw new NotFoundException({
        code: 'CAMPAIGN_VERSION_NOT_FOUND',
        message: 'Versi kampanye tidak ditemukan',
      });
    }

    // PRD A01: "Rekomendasi belum dapat dikirim jika ada pemeriksaan wajib yang kosong."
    const expectedDocIds = new Set(
      (currentVersion.documentIds || []).map((id) => String(id)),
    );
    const providedDocIds = new Set(input.checks.map((c) => c.documentId));

    const missingCheckIds = Array.from(expectedDocIds).filter(
      (docId) => !providedDocIds.has(docId),
    );
    if (missingCheckIds.length > 0) {
      throw new BadRequestException({
        code: 'INCOMPLETE_DOCUMENT_CHECKS',
        message:
          'Seluruh berkas wajib pada versi ini harus memiliki hasil pemeriksaan sebelum mengirim rekomendasi',
        details: { missingDocumentIds: missingCheckIds },
      });
    }

    for (const check of input.checks) {
      if (!expectedDocIds.has(check.documentId)) {
        throw new BadRequestException({
          code: 'INVALID_DOCUMENT_CHECK_TARGET',
          message: `Berkas ${check.documentId} bukan bagian dari versi ${campaign.version}`,
        });
      }
    }

    if (input.recommendation === 'APPROVE') {
      const hasNonValid = input.checks.some((c) => c.status !== 'VALID');
      const validTypes = new Set<DocumentType>(
        input.checks
          .filter((c) => c.status === 'VALID')
          .map((c) => c.docType),
      );
      const missingMandatory = CAMPAIGN_UPLOAD_LIMITS.MANDATORY_DOC_TYPES.filter(
        (t) => !validTypes.has(t),
      );
      if (hasNonValid || missingMandatory.length > 0) {
        throw new BadRequestException({
          code: 'APPROVE_RECOMMENDATION_REQUIRES_ALL_VALID',
          message:
            'Rekomendasi Setujui mensyaratkan keempat kelompok berkas wajib dan seluruh berkas terlampir berstatus VALID',
          details: { missingMandatory },
        });
      }
    }

    const now = new Date();
    try {
      await runInMongoTransaction(this.connection, async (session) => {
        const updated = await this.campaignModel.findOneAndUpdate(
          {
            _id: campaign._id,
            version: input.version,
            status: 'PENDING_VERIFICATION',
          },
          {
            $set: {
              latestRecommendation: input.recommendation,
              latestRecommendationVersion: input.version,
              latestRecommendedBy: new Types.ObjectId(actor.id),
              latestRecommendedAt: now,
            },
          },
          { new: true, ...sessionOpt(session) },
        );
        if (!updated) {
          throw new ConflictException({
            code: 'CAMPAIGN_CONCURRENT_UPDATE',
            message: 'Status atau versi kampanye berubah saat menyimpan rekomendasi',
          });
        }

        await this.verificationLogModel.create(
          [
            {
              campaignId: campaign._id,
              version: input.version,
              actorId: new Types.ObjectId(actor.id),
              role: 'VERIFIER',
              action: 'VERIFIER_RECOMMENDATION',
              fromStatus: 'PENDING_VERIFICATION',
              toStatus: 'PENDING_VERIFICATION',
              recommendation: input.recommendation,
              checks: input.checks.map((c) => ({
                documentId: new Types.ObjectId(c.documentId),
                docType: c.docType,
                status: c.status,
                issuerConfirmationSource:
                  c.issuerConfirmationSource?.trim() || null,
                note: c.note?.trim() || null,
              })),
              fieldNotes: (input.fieldNotes || []).map((f) => ({
                field: f.field,
                status: f.status,
                note: f.note?.trim() || null,
              })),
              publicNote: input.publicNote?.trim() || null,
              internalNote: input.internalNote?.trim() || null,
              requestId,
            },
          ],
          sessionOpt(session),
        );
      });
    } catch (err) {
      if (isMongoWriteConflict(err)) {
        throw new ConflictException({
          code: 'CAMPAIGN_CONCURRENT_UPDATE',
          message: 'Terjadi konflik pembaruan bersamaan. Silakan muat ulang.',
        });
      }
      throw err;
    }

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'CAMPAIGN_RECOMMENDATION_SUBMITTED',
      resourceType: 'campaign',
      resourceId: campaignId,
      outcome: 'SUCCESS',
      requestId,
      changes: {
        version: input.version,
        recommendation: input.recommendation,
      },
    });

    return this.getCampaignDetail(campaignId);
  }

  /**
   * A02 — Keputusan Publikasi Admin dengan kontrol versi optimistik (_id + version + status):
   * - Dua keputusan bersamaan -> tepat satu berubah, permintaan kedua mendapat 409 Conflict.
   * - Versi lama tidak bisa disetujui (409).
   * - Persetujuan mensyaratkan semua hasil pemeriksaan valid & versi terkini.
   * - Revisi / penolakan tanpa alasan ditolak (400).
   * - Memisahkan publicNote vs internalNote; menyimpan VerificationLog + Outbox dalam transaksi.
   */
  async decideCampaign(
    campaignId: string,
    input: AdminCampaignDecisionInput,
    actor: StaffActor,
    requestId: string,
  ): Promise<AdminCampaignDetailDto> {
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

    const owner = await this.userModel
      .findById(campaign.ownerId)
      .select('email emailNormalized displayName')
      .lean();
    if (!owner) {
      throw new NotFoundException({
        code: 'OWNER_NOT_FOUND',
        message: 'Akun penggalang tidak ditemukan',
      });
    }

    // Pemisahan wewenang: larang persetujuan kampanye sendiri (PRD 3.2)
    const sod = canDecideCampaign(
      owner.emailNormalized,
      actor.email,
      actor.roles as StaffRole[],
    );
    if (!sod.allowed) {
      await this.auditService.record({
        actorId: actor.id,
        actorType: 'STAFF',
        actorRoles: actor.roles,
        action: `CAMPAIGN_DECISION_${input.action}`,
        resourceType: 'campaign',
        resourceId: campaignId,
        outcome: 'DENIED',
        reason: sod.reason,
        requestId,
      });
      throw new ForbiddenException({
        code: 'SELF_APPROVAL_FORBIDDEN',
        message: sod.reason,
      });
    }

    // Tolak versi lama / tidak sinkron -> 409 Conflict (PRD A02 & Sprint 2 Exit Criteria)
    if (campaign.version !== input.version) {
      throw new ConflictException({
        code: 'CAMPAIGN_VERSION_CONFLICT',
        message: `Versi kampanye sudah tidak terkini (diminta v${input.version}, terkini v${campaign.version}). Versi lama tidak dapat diputuskan.`,
      });
    }

    if (campaign.status !== 'PENDING_VERIFICATION') {
      throw new ConflictException({
        code: 'CAMPAIGN_STATUS_CONFLICT',
        message: `Kampanye sudah diputuskan atau tidak berada pada status Menunggu Verifikasi (status saat ini: ${campaign.status}).`,
      });
    }

    const currentVersion = await this.versionModel.findOne({
      campaignId: campaign._id,
      version: input.version,
    });
    if (!currentVersion || currentVersion.lockedAt === null) {
      throw new ConflictException({
        code: 'CAMPAIGN_VERSION_NOT_LOCKED',
        message: 'Versi kampanye belum terkunci untuk diputuskan',
      });
    }

    const latestVerifierLog = await this.verificationLogModel
      .findOne({
        campaignId: campaign._id,
        version: input.version,
        action: 'VERIFIER_RECOMMENDATION',
      })
      .sort({ createdAt: -1 })
      .lean();

    let approvedPublicPhotoKeys: string[] = [];
    const verificationScope =
      input.verificationScope?.trim() || DEFAULT_VERIFICATION_SCOPE;
    const appealChannel =
      input.appealChannel?.trim() || DEFAULT_APPEAL_CHANNEL;

    if (input.action === 'APPROVE') {
      // PRD 7.1: Tombol penghentian publikasi (revisi/penolakan tetap boleh diproses)
      await this.systemControls.assertNotPaused('publicationsPaused');

      // PRD A02: "Persetujuan memerlukan semua hasil valid dan versi terkini."
      if (
        !latestVerifierLog ||
        campaign.latestRecommendationVersion !== input.version
      ) {
        throw new BadRequestException({
          code: 'VERIFICATION_RECOMMENDATION_REQUIRED',
          message:
            'Persetujuan memerlukan hasil pemeriksaan Verifikator yang lengkap pada versi terkini terlebih dahulu',
        });
      }

      const expectedDocIds = (currentVersion.documentIds || []).map((id) =>
        String(id),
      );
      const checkMap = new Map(
        (latestVerifierLog.checks || []).map((c) => [String(c.documentId), c]),
      );

      const invalidOrMissing = expectedDocIds.filter((docId) => {
        const chk = checkMap.get(docId);
        return !chk || chk.status !== 'VALID';
      });
      const validTypes = new Set<DocumentType>(
        (latestVerifierLog.checks || [])
          .filter((c) => c.status === 'VALID')
          .map((c) => c.docType),
      );
      const missingMandatory =
        CAMPAIGN_UPLOAD_LIMITS.MANDATORY_DOC_TYPES.filter(
          (t) => !validTypes.has(t),
        );
      const officialLetterValid = (latestVerifierLog.checks || []).some(
        (c) =>
          c.docType === 'OFFICIAL_LETTER' &&
          c.status === 'VALID' &&
          Boolean(c.issuerConfirmationSource?.trim()),
      );

      if (
        invalidOrMissing.length > 0 ||
        missingMandatory.length > 0 ||
        !officialLetterValid
      ) {
        throw new BadRequestException({
          code: 'VERIFICATION_CHECKS_NOT_ALL_VALID',
          message:
            'Persetujuan ditolak: seluruh 4 kelompok berkas wajib dan hasil konfirmasi penerbit surat resmi pada versi terkini harus berstatus VALID',
          details: {
            invalidOrMissingDocumentIds: invalidOrMissing,
            missingMandatory,
            officialLetterConfirmed: officialLetterValid,
          },
        });
      }

      if (
        !currentVersion.endsAt ||
        new Date(currentVersion.endsAt).getTime() <= Date.now()
      ) {
        throw new BadRequestException({
          code: 'CAMPAIGN_PERIOD_EXPIRED',
          message:
            'Periode kampanye telah berakhir. Minta revisi tenggat sebelum menyetujui publikasi.',
        });
      }

      // Promosikan hanya foto publik ter-strip EXIF ke penyimpanan publik / Cloudinary (KTP/surat tidak pernah dipromosikan)
      const promoted =
        await this.documentsService.promoteApprovedPublicPhotos(currentVersion);
      approvedPublicPhotoKeys = Array.from(
        new Set([...(currentVersion.publicPhotoKeys || []), ...promoted]),
      );
    }

    const toStatus: CampaignStatus =
      input.action === 'APPROVE'
        ? 'ACTIVE'
        : input.action === 'NEEDS_REVISION'
          ? 'NEEDS_REVISION'
          : 'REJECTED';

    const notificationType: NotificationType =
      input.action === 'APPROVE'
        ? 'CAMPAIGN_APPROVED'
        : input.action === 'NEEDS_REVISION'
          ? 'CAMPAIGN_NEEDS_REVISION'
          : 'CAMPAIGN_REJECTED';

    const publicNote =
      input.publicNote?.trim() ||
      (input.action === 'APPROVE'
        ? 'Selamat, kampanye Anda telah lolos verifikasi dan kini aktif untuk menerima donasi.'
        : '');

    const checksToSave =
      input.checks && input.checks.length > 0
        ? input.checks.map((c) => ({
            documentId: new Types.ObjectId(c.documentId),
            docType: c.docType,
            status: c.status,
            issuerConfirmationSource:
              c.issuerConfirmationSource?.trim() || null,
            note: c.note?.trim() || null,
          }))
        : (latestVerifierLog?.checks || []).map((c) => ({
            documentId: c.documentId,
            docType: c.docType,
            status: c.status,
            issuerConfirmationSource: c.issuerConfirmationSource ?? null,
            note: c.note ?? null,
          }));

    const fieldNotesToSave =
      input.fieldNotes && input.fieldNotes.length > 0
        ? input.fieldNotes.map((f) => ({
            field: f.field,
            status: f.status,
            note: f.note?.trim() || null,
          }))
        : latestVerifierLog?.fieldNotes || [];

    const now = new Date();

    try {
      await runInMongoTransaction(this.connection, async (session) => {
        const updateSet: Record<string, unknown> = {
          status: toStatus,
          lastDecisionAt: now,
          lastPublicNote: publicNote,
        };

        if (input.action === 'APPROVE') {
          updateSet.publicVersionId = currentVersion._id;
          updateSet.approvedBy = new Types.ObjectId(actor.id);
          updateSet.approvedAt = now;
          updateSet.verificationScope = verificationScope;
          updateSet.appealChannel = null;
        } else if (input.action === 'REJECT') {
          updateSet.appealChannel = appealChannel;
        }

        // Kontrol versi optimistik atomik berdasarkan _id + version + status (PRD 6.2 & A02)
        const updatedCampaign = await this.campaignModel.findOneAndUpdate(
          {
            _id: campaign._id,
            version: input.version,
            status: 'PENDING_VERIFICATION',
          },
          { $set: updateSet },
          { new: true, ...sessionOpt(session) },
        );

        if (!updatedCampaign) {
          throw new ConflictException({
            code: 'CAMPAIGN_CONCURRENT_DECISION',
            message:
              'Konflik keputusan: kampanye ini baru saja diputuskan oleh Admin lain atau versinya telah berubah.',
          });
        }

        if (input.action === 'APPROVE') {
          await this.versionModel.updateOne(
            { _id: currentVersion._id },
            {
              $set: {
                verifiedAt: now,
                verificationScope,
                publicPhotoKeys: approvedPublicPhotoKeys,
              },
            },
            sessionOpt(session),
          );
        }

        await this.verificationLogModel.create(
          [
            {
              campaignId: campaign._id,
              version: input.version,
              actorId: new Types.ObjectId(actor.id),
              role: 'ADMIN',
              action: `ADMIN_DECISION_${input.action}`,
              fromStatus: 'PENDING_VERIFICATION',
              toStatus,
              recommendation: latestVerifierLog?.recommendation ?? null,
              verificationScope:
                input.action === 'APPROVE' ? verificationScope : null,
              checks: checksToSave,
              fieldNotes: fieldNotesToSave,
              publicNote,
              internalNote: input.internalNote?.trim() || null,
              requestId,
            },
          ],
          sessionOpt(session),
        );

        const notifTitle =
          input.action === 'APPROVE'
            ? `Kampanye "${currentVersion.title}" Disetujui & Aktif`
            : input.action === 'NEEDS_REVISION'
              ? `Kampanye "${currentVersion.title}" Memerlukan Revisi`
              : `Pengajuan "${currentVersion.title}" Ditolak`;

        const notifMessage =
          input.action === 'REJECT'
            ? `${publicNote} | Kanal keberatan: ${appealChannel}`
            : publicNote;

        await this.outboxModel.create(
          [
            {
              eventKey: `campaign:${String(campaign._id)}:v${input.version}:decision:${toStatus}`,
              eventType: 'CAMPAIGN_NOTIFICATION',
              payload: {
                userId: String(campaign.ownerId),
                userEmail: owner.email,
                type: notificationType,
                title: notifTitle,
                message: notifMessage,
                campaignId: String(campaign._id),
                campaignVersion: input.version,
              },
              status: 'PENDING',
              attempts: 0,
              nextRunAt: now,
            },
          ],
          sessionOpt(session),
        );
      });
    } catch (err) {
      if (isMongoWriteConflict(err)) {
        throw new ConflictException({
          code: 'CAMPAIGN_CONCURRENT_DECISION',
          message:
            'Konflik keputusan bersamaan: keputusan lain sudah memproses kampanye ini. Silakan muat ulang.',
        });
      }
      throw err;
    }

    await this.outboxProcessor.processPending();

    await this.analytics.recordServerEvent({
      eventName: 'review_decided',
      actorId: actor.id,
      entityId: campaignId,
      status: input.action,
    });

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: `CAMPAIGN_DECISION_${input.action}`,
      resourceType: 'campaign',
      resourceId: campaignId,
      outcome: 'SUCCESS',
      reason: publicNote,
      requestId,
      changes: {
        version: input.version,
        fromStatus: 'PENDING_VERIFICATION',
        toStatus,
      },
    });

    return this.getCampaignDetail(campaignId);
  }

  /**
   * Unggah foto publik kampanye oleh Admin langsung ke Cloudinary (atau penyimpanan publik lokal jika Cloudinary belum diisi).
   * Memvalidasi magic bytes JPEG/PNG (maks. 5 MB), menghapus metadata EXIF/GPS, dan memindai malware.
   */
  async uploadCampaignPublicPhoto(params: {
    campaignId: string;
    fileName: string;
    mimeType: string;
    buffer: Buffer;
    actor: StaffActor;
    requestId: string;
  }): Promise<{
    url: string;
    storageDriver: 'cloudinary' | 's3' | 'local';
    campaign: AdminCampaignDetailDto;
  }> {
    const { campaignId, fileName, mimeType, buffer, actor, requestId } = params;
    if (!actor.roles.includes('ADMIN')) {
      throw new ForbiddenException({
        code: 'STAFF_PERMISSION_DENIED',
        message: 'Hanya peran Admin yang berwenang mengelola foto publik kampanye',
      });
    }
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

    const targetVersion =
      campaign.status === 'ACTIVE' && campaign.publicVersionId
        ? await this.versionModel.findById(campaign.publicVersionId)
        : await this.versionModel.findOne({
            campaignId: campaign._id,
            version: campaign.version,
          });

    if (!targetVersion) {
      throw new NotFoundException({
        code: 'CAMPAIGN_VERSION_NOT_FOUND',
        message: 'Versi kampanye tidak ditemukan',
      });
    }

    const existingKeys = targetVersion.publicPhotoKeys || [];
    if (existingKeys.length >= CAMPAIGN_UPLOAD_LIMITS.MAX_PUBLIC_PHOTOS_PER_VERSION) {
      throw new BadRequestException({
        code: 'MAX_PUBLIC_PHOTOS_EXCEEDED',
        message: `Maksimal ${CAMPAIGN_UPLOAD_LIMITS.MAX_PUBLIC_PHOTOS_PER_VERSION} foto publik per kampanye. Hapus salah satu foto lama terlebih dahulu.`,
      });
    }

    const safeFileName = (fileName || 'cover.jpg').trim();
    const normalizedMime =
      mimeType === 'image/png' || safeFileName.toLowerCase().endsWith('.png')
        ? 'image/png'
        : 'image/jpeg';

    let inspection;
    try {
      inspection = inspectUploadedFile({
        buffer,
        fileName: safeFileName,
        declaredMimeType: normalizedMime,
        isPublicPhoto: true,
      });
    } catch (err) {
      const code =
        err instanceof FileInspectionError ? err.code : 'FILE_INVALID';
      const message =
        err instanceof Error ? err.message : 'Berkas foto tidak valid';
      throw new BadRequestException({ code, message });
    }

    const scanResult = await this.malwareScanner.scanBuffer(
      inspection.cleanedBuffer,
      inspection.detectedMimeType,
    );
    if (scanResult.status !== 'CLEAN') {
      throw new BadRequestException({
        code: 'DOCUMENT_INFECTED',
        message:
          scanResult.reason ||
          'Foto ditolak oleh pemeriksaan keamanan. Harap unggah gambar lain.',
      });
    }

    const ext = inspection.detectedMimeType === 'image/png' ? '.png' : '.jpg';
    const approvedKey = `approved/${String(campaign._id)}/v${targetVersion.version}/cover-${crypto.randomUUID()}${ext}`;
    const storedRef = await this.storageService.putPublicDerivative(
      approvedKey,
      inspection.cleanedBuffer,
      inspection.detectedMimeType,
    );

    targetVersion.publicPhotoKeys = [...existingKeys, storedRef];
    await targetVersion.save();

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'ADMIN_CAMPAIGN_PHOTO_UPLOADED',
      resourceType: 'campaign',
      resourceId: campaignId,
      outcome: 'SUCCESS',
      requestId,
      changes: {
        version: targetVersion.version,
        storageDriver: this.storageService.publicMediaDriver,
        photoUrl: resolvePublicMediaUrl(storedRef),
      },
    });

    return {
      url: resolvePublicMediaUrl(storedRef),
      storageDriver: this.storageService.publicMediaDriver,
      campaign: await this.getCampaignDetail(campaignId),
    };
  }

  async deleteCampaignPublicPhoto(params: {
    campaignId: string;
    photoUrl: string;
    actor: StaffActor;
    requestId: string;
  }): Promise<AdminCampaignDetailDto> {
    const { campaignId, photoUrl, actor, requestId } = params;
    if (!actor.roles.includes('ADMIN')) {
      throw new ForbiddenException({
        code: 'STAFF_PERMISSION_DENIED',
        message: 'Hanya peran Admin yang berwenang menghapus foto publik kampanye',
      });
    }
    if (!Types.ObjectId.isValid(campaignId)) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }
    const targetUrl = (photoUrl || '').trim();
    if (!targetUrl) {
      throw new BadRequestException({
        code: 'PHOTO_URL_REQUIRED',
        message: 'URL foto yang ingin dihapus wajib disertakan',
      });
    }

    const campaign = await this.campaignModel.findById(campaignId).lean();
    if (!campaign) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const targetVersion =
      campaign.status === 'ACTIVE' && campaign.publicVersionId
        ? await this.versionModel.findById(campaign.publicVersionId)
        : await this.versionModel.findOne({
            campaignId: campaign._id,
            version: campaign.version,
          });

    if (!targetVersion) {
      throw new NotFoundException({
        code: 'CAMPAIGN_VERSION_NOT_FOUND',
        message: 'Versi kampanye tidak ditemukan',
      });
    }

    const existingKeys = targetVersion.publicPhotoKeys || [];
    const matchedKey = existingKeys.find(
      (k) => k === targetUrl || resolvePublicMediaUrl(k) === targetUrl,
    );
    if (!matchedKey) {
      throw new NotFoundException({
        code: 'PHOTO_NOT_FOUND',
        message: 'Foto publik tidak ditemukan pada kampanye ini',
      });
    }

    targetVersion.publicPhotoKeys = existingKeys.filter((k) => k !== matchedKey);
    await targetVersion.save();

    await this.storageService.deletePublicDerivative(matchedKey);

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'ADMIN_CAMPAIGN_PHOTO_DELETED',
      resourceType: 'campaign',
      resourceId: campaignId,
      outcome: 'SUCCESS',
      requestId,
      changes: {
        version: targetVersion.version,
        removedPhoto: matchedKey,
      },
    });

    return this.getCampaignDetail(campaignId);
  }
}
