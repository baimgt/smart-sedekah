import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import * as crypto from 'node:crypto';
import * as path from 'node:path';
import { Model, Types } from 'mongoose';
import {
  CAMPAIGN_UPLOAD_LIMITS,
  type DocumentAssetDto,
  type DocumentUploadTicketDto,
  type RequestDocumentUploadUrlInput,
} from '@smart-sedekah/shared';
import { AuditService } from '../audit/audit.service';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import {
  Campaign,
  CampaignDocument,
  CampaignVersion,
  CampaignVersionDocument,
  DocumentAsset,
  DocumentAssetDocument,
  User,
  UserDocument,
} from '../database/schemas';
import {
  FileInspectionError,
  inspectUploadedFile,
} from '../storage/file-inspector.util';
import { MalwareScannerService } from '../storage/malware-scanner.service';
import {
  ObjectStorageService,
  resolvePublicMediaUrl,
} from '../storage/object-storage.service';

interface UploadTokenPayload {
  sub: string;
  docId: string;
  objectKey: string;
  jti: string;
  aud: 'smart-sedekah-doc-upload';
}

const MIME_TO_DEFAULT_EXT: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
};

function sanitizeOriginalFileName(raw: string): string {
  const base = path.basename(raw.trim());
  return base.replace(/[^a-zA-Z0-9._\-\s]/g, '_').slice(0, 160) || 'berkas';
}

export function toDocumentAssetDto(
  doc: Pick<
    DocumentAsset,
    | 'campaignId'
    | 'version'
    | 'visibility'
    | 'docType'
    | 'originalFileName'
    | 'mimeType'
    | 'sizeBytes'
    | 'checksumSha256'
    | 'uploadStatus'
    | 'scanStatus'
    | 'scanError'
    | 'uploadedAt'
    | 'scannedAt'
    | 'retentionUntil'
    | 'storageArea'
    | 'objectKey'
  > & { _id: Types.ObjectId | string },
): DocumentAssetDto {
  return {
    id: String(doc._id),
    campaignId: String(doc.campaignId),
    version: doc.version,
    visibility: doc.visibility,
    docType: doc.docType ?? null,
    originalFileName: doc.originalFileName,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    checksumSha256: doc.checksumSha256 ?? null,
    uploadStatus: doc.uploadStatus,
    scanStatus: doc.scanStatus,
    scanError: doc.scanError ?? null,
    uploadedAt: doc.uploadedAt ? new Date(doc.uploadedAt).toISOString() : null,
    scannedAt: doc.scannedAt ? new Date(doc.scannedAt).toISOString() : null,
    retentionUntil: new Date(doc.retentionUntil).toISOString(),
    publicUrl:
      doc.visibility === 'PUBLIC_PHOTO' && doc.storageArea === 'public'
        ? resolvePublicMediaUrl(doc.objectKey)
        : null,
  };
}

@Injectable()
export class DocumentsService {
  constructor(
    @InjectModel(DocumentAsset.name)
    private readonly documentModel: Model<DocumentAssetDocument>,
    @InjectModel(Campaign.name)
    private readonly campaignModel: Model<CampaignDocument>,
    @InjectModel(CampaignVersion.name)
    private readonly versionModel: Model<CampaignVersionDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    private readonly jwtService: JwtService,
    private readonly storageService: ObjectStorageService,
    private readonly malwareScanner: MalwareScannerService,
    private readonly auditService: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async requestUploadUrl(
    ownerId: string,
    input: RequestDocumentUploadUrlInput,
    requestId: string,
  ): Promise<DocumentUploadTicketDto> {
    if (!Types.ObjectId.isValid(input.campaignId)) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const user = await this.userModel.findById(ownerId).lean();
    if (!user || !user.emailVerifiedAt) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message:
          'Verifikasi alamat email Anda terlebih dahulu sebelum mengunggah dokumen kampanye',
      });
    }

    const campaign = await this.campaignModel.findById(input.campaignId).lean();
    if (!campaign || String(campaign.ownerId) !== ownerId) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Draf kampanye tidak ditemukan',
      });
    }

    const currentVersion = await this.versionModel
      .findOne({ campaignId: campaign._id, version: campaign.version })
      .lean();
    if (!currentVersion || currentVersion.lockedAt !== null) {
      throw new BadRequestException({
        code: 'CAMPAIGN_VERSION_LOCKED',
        message:
          'Versi kampanye ini sudah terkunci. Buat revisi versi baru terlebih dahulu untuk mengganti berkas.',
      });
    }

    if (
      input.visibility === 'PRIVATE' &&
      !currentVersion.privacyNoticeAcknowledgedAt
    ) {
      throw new BadRequestException({
        code: 'PRIVACY_NOTICE_REQUIRED',
        message:
          'Harap baca dan setujui pemberitahuan privasi serta perlindungan data terlebih dahulu sebelum mengunggah dokumen.',
      });
    }

    if (input.visibility === 'PRIVATE') {
      if (
        currentVersion.documentIds.length >=
        CAMPAIGN_UPLOAD_LIMITS.MAX_FILES_PER_VERSION
      ) {
        throw new BadRequestException({
          code: 'MAX_FILES_PER_VERSION_EXCEEDED',
          message: `Batas maksimal ${CAMPAIGN_UPLOAD_LIMITS.MAX_FILES_PER_VERSION} berkas per versi kampanye telah tercapai. Hapus berkas lama yang tidak diperlukan terlebih dahulu.`,
        });
      }
    } else if (
      currentVersion.publicPhotoDocumentIds.length >=
      CAMPAIGN_UPLOAD_LIMITS.MAX_PUBLIC_PHOTOS_PER_VERSION
    ) {
      throw new BadRequestException({
        code: 'MAX_PUBLIC_PHOTOS_EXCEEDED',
        message: `Maksimal ${CAMPAIGN_UPLOAD_LIMITS.MAX_PUBLIC_PHOTOS_PER_VERSION} foto publik per versi kampanye.`,
      });
    }

    const ext = MIME_TO_DEFAULT_EXT[input.mimeType] || '.bin';
    const randomKey = `${String(campaign._id)}/v${campaign.version}/${crypto.randomUUID()}${ext}`;
    const jti = crypto.randomUUID();
    const now = Date.now();
    const expiresAt = new Date(
      now + CAMPAIGN_UPLOAD_LIMITS.UPLOAD_URL_TTL_SECONDS * 1000,
    );
    const retentionUntil = new Date(
      now + this.config.documentRetentionDays * 24 * 60 * 60 * 1000,
    );

    const doc = await this.documentModel.create({
      ownerId: new Types.ObjectId(ownerId),
      campaignId: campaign._id,
      version: campaign.version,
      visibility: input.visibility,
      docType: input.visibility === 'PRIVATE' ? input.docType! : null,
      originalFileName: sanitizeOriginalFileName(input.fileName),
      objectKey: randomKey,
      storageArea: 'quarantine',
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      checksumSha256: null,
      uploadStatus: 'PRESIGNED',
      scanStatus: 'PENDING',
      scanError: null,
      isEncryptedAtRest: true,
      uploadTokenJti: jti,
      uploadTokenExpiresAt: expiresAt,
      uploadedAt: null,
      scannedAt: null,
      retentionUntil,
    });

    const token = await this.jwtService.signAsync(
      {
        sub: ownerId,
        docId: String(doc._id),
        objectKey: randomKey,
        jti,
        aud: 'smart-sedekah-doc-upload',
      } satisfies UploadTokenPayload,
      {
        secret: this.config.jwtUserSecret,
        expiresIn: CAMPAIGN_UPLOAD_LIMITS.UPLOAD_URL_TTL_SECONDS,
      },
    );

    await this.auditService.record({
      actorId: ownerId,
      actorType: 'USER',
      action: 'DOCUMENT_UPLOAD_URL_ISSUED',
      resourceType: 'document',
      resourceId: String(doc._id),
      outcome: 'SUCCESS',
      requestId,
      changes: {
        campaignId: String(campaign._id),
        version: campaign.version,
        visibility: input.visibility,
        docType: doc.docType,
        mimeType: doc.mimeType,
      },
    });

    return {
      documentId: String(doc._id),
      uploadUrl: `/v1/documents/${String(doc._id)}/upload?token=${encodeURIComponent(token)}`,
      method: 'PUT',
      expiresAt: expiresAt.toISOString(),
      maxBytes: CAMPAIGN_UPLOAD_LIMITS.MAX_FILE_SIZE_BYTES,
      mimeType: input.mimeType,
    };
  }

  async uploadDocumentBinary(params: {
    documentId: string;
    token: string;
    ownerId: string;
    buffer: Buffer;
    requestId: string;
  }): Promise<DocumentAssetDto> {
    const { documentId, token, ownerId, buffer, requestId } = params;
    if (!Types.ObjectId.isValid(documentId) || !token) {
      throw new BadRequestException({
        code: 'UPLOAD_TOKEN_INVALID',
        message: 'Tautan unggah tidak valid atau telah kedaluwarsa',
      });
    }

    let payload: UploadTokenPayload;
    try {
      payload = await this.jwtService.verifyAsync<UploadTokenPayload>(token, {
        secret: this.config.jwtUserSecret,
        audience: 'smart-sedekah-doc-upload',
      });
    } catch {
      throw new BadRequestException({
        code: 'UPLOAD_TOKEN_EXPIRED',
        message:
          'Tautan unggah telah kedaluwarsa (batas 5 menit) atau tidak valid. Silakan minta tautan unggah baru.',
      });
    }

    if (payload.docId !== documentId || payload.sub !== ownerId) {
      throw new ForbiddenException({
        code: 'UPLOAD_TOKEN_MISMATCH',
        message: 'Tautan unggah tidak cocok dengan berkas atau pemilik akun',
      });
    }

    // Konsumsi token sekali pakai secara atomik
    const doc = await this.documentModel.findOneAndUpdate(
      {
        _id: new Types.ObjectId(documentId),
        ownerId: new Types.ObjectId(ownerId),
        uploadTokenJti: payload.jti,
        uploadStatus: 'PRESIGNED',
        uploadTokenExpiresAt: { $gt: new Date() },
      },
      { $set: { uploadTokenJti: null } },
      { new: true },
    );

    if (!doc) {
      throw new BadRequestException({
        code: 'UPLOAD_TOKEN_USED_OR_EXPIRED',
        message:
          'Tautan unggah sudah digunakan atau melampaui batas 5 menit. Silakan ulangi unggahan berkas ini.',
      });
    }

    const versionDoc = await this.versionModel.findOne({
      campaignId: doc.campaignId,
      version: doc.version,
      lockedAt: null,
    });
    if (!versionDoc) {
      throw new BadRequestException({
        code: 'CAMPAIGN_VERSION_LOCKED',
        message: 'Versi kampanye sudah terkunci dan tidak dapat menerima berkas baru',
      });
    }

    if (
      doc.visibility === 'PRIVATE' &&
      versionDoc.documentIds.length >=
        CAMPAIGN_UPLOAD_LIMITS.MAX_FILES_PER_VERSION
    ) {
      throw new BadRequestException({
        code: 'MAX_FILES_PER_VERSION_EXCEEDED',
        message: `Batas maksimal ${CAMPAIGN_UPLOAD_LIMITS.MAX_FILES_PER_VERSION} berkas per versi telah tercapai`,
      });
    }

    // 1. Inspeksi ekstensi + MIME + magic bytes + PDF lock/korupsi + strip EXIF foto publik
    let inspection;
    try {
      inspection = inspectUploadedFile({
        buffer,
        fileName: doc.originalFileName,
        declaredMimeType: doc.mimeType,
        isPublicPhoto: doc.visibility === 'PUBLIC_PHOTO',
      });
    } catch (err) {
      const code =
        err instanceof FileInspectionError ? err.code : 'FILE_INVALID';
      const message =
        err instanceof Error ? err.message : 'Berkas unggahan tidak valid';

      await this.documentModel.updateOne(
        { _id: doc._id },
        {
          $set: {
            uploadStatus: 'FAILED',
            scanStatus: 'FAILED',
            scanError: message,
            scannedAt: new Date(),
          },
        },
      );

      await this.auditService.record({
        actorId: ownerId,
        actorType: 'USER',
        action: 'DOCUMENT_INSPECTION_FAILED',
        resourceType: 'document',
        resourceId: String(doc._id),
        outcome: 'DENIED',
        reason: `${code}: ${message}`,
        requestId,
      });

      throw new BadRequestException({
        code,
        message,
        details: {
          documentId: String(doc._id),
          docType: doc.docType,
          fileName: doc.originalFileName,
        },
      });
    }

    // 2. Karantina terenkripsi terlebih dahulu
    await this.storageService.putQuarantine(
      doc.objectKey,
      inspection.cleanedBuffer,
    );

    // 3. Pindai malware
    const scanResult = await this.malwareScanner.scanBuffer(
      inspection.cleanedBuffer,
      inspection.detectedMimeType,
    );

    const now = new Date();
    const listField =
      doc.visibility === 'PRIVATE' ? 'documentIds' : 'publicPhotoDocumentIds';

    if (scanResult.status === 'INFECTED') {
      await this.storageService.deleteQuarantine(doc.objectKey);
      const updated = await this.documentModel.findByIdAndUpdate(
        doc._id,
        {
          $set: {
            uploadStatus: 'FAILED',
            scanStatus: 'INFECTED',
            scanError: scanResult.reason || 'Berkas terdeteksi berbahaya',
            checksumSha256: inspection.checksumSha256,
            sizeBytes: inspection.cleanedBuffer.length,
            uploadedAt: now,
            scannedAt: now,
          },
        },
        { new: true },
      );

      // Catat pada versi saat ini agar pengajuan diblokir jika pengguna memaksa kirim sebelum menghapus/mengganti
      await this.versionModel.updateOne(
        { _id: versionDoc._id },
        { $addToSet: { [listField]: doc._id } },
      );

      await this.auditService.record({
        actorId: ownerId,
        actorType: 'USER',
        action: 'DOCUMENT_MALWARE_DETECTED',
        resourceType: 'document',
        resourceId: String(doc._id),
        outcome: 'DENIED',
        reason: scanResult.reason || 'Malware terdeteksi pada unggahan',
        requestId,
      });

      throw new UnprocessableEntityException({
        code: 'DOCUMENT_INFECTED',
        message:
          scanResult.reason ||
          'Berkas ditolak karena gagal pemeriksaan keamanan malware. Harap hapus dan unggah berkas bersih.',
        details: updated ? toDocumentAssetDto(updated) : { documentId },
      });
    }

    if (scanResult.status === 'PENDING') {
      // PRD Bagian 7: "Jika pemindai gagal, status tetap menunggu."
      const updated = await this.documentModel.findByIdAndUpdate(
        doc._id,
        {
          $set: {
            storageArea: 'quarantine',
            uploadStatus: 'UPLOADED',
            scanStatus: 'PENDING',
            scanError:
              scanResult.reason || 'Pemindai sementara gagal, menunggu pemindaian ulang',
            checksumSha256: inspection.checksumSha256,
            sizeBytes: inspection.cleanedBuffer.length,
            uploadedAt: now,
          },
        },
        { new: true },
      );

      await this.versionModel.updateOne(
        { _id: versionDoc._id },
        { $addToSet: { [listField]: doc._id } },
      );

      return toDocumentAssetDto(updated!);
    }

    // 4. Lolos pemindaian (CLEAN): promosikan ke penyimpanan privat terenkripsi AES-256-GCM
    // Foto publik juga tetap disimpan privat selama draf, baru disalin ke penyimpanan publik saat Admin menyetujui (PRD 6.1)
    await this.storageService.promoteToPrivateEncrypted(
      doc.objectKey,
      doc.objectKey,
      inspection.cleanedBuffer,
    );

    const updated = await this.documentModel.findByIdAndUpdate(
      doc._id,
      {
        $set: {
          storageArea: 'private',
          isEncryptedAtRest: true,
          uploadStatus: 'UPLOADED',
          scanStatus: 'CLEAN',
          scanError: null,
          checksumSha256: inspection.checksumSha256,
          sizeBytes: inspection.cleanedBuffer.length,
          uploadedAt: now,
          scannedAt: now,
        },
      },
      { new: true },
    );

    await this.versionModel.updateOne(
      { _id: versionDoc._id },
      { $addToSet: { [listField]: doc._id } },
    );

    await this.auditService.record({
      actorId: ownerId,
      actorType: 'USER',
      action: 'DOCUMENT_UPLOADED_CLEAN',
      resourceType: 'document',
      resourceId: String(doc._id),
      outcome: 'SUCCESS',
      requestId,
      changes: {
        campaignId: String(doc.campaignId),
        version: doc.version,
        visibility: doc.visibility,
        docType: doc.docType,
        metadataStripped: inspection.metadataStripped,
      },
    });

    return toDocumentAssetDto(updated!);
  }

  async detachDocumentFromDraft(
    documentId: string,
    ownerId: string,
    requestId: string,
  ): Promise<{ message: string }> {
    if (!Types.ObjectId.isValid(documentId)) {
      throw new NotFoundException({
        code: 'DOCUMENT_NOT_FOUND',
        message: 'Berkas tidak ditemukan',
      });
    }

    const doc = await this.documentModel.findById(documentId).lean();
    if (!doc || String(doc.ownerId) !== ownerId) {
      throw new NotFoundException({
        code: 'DOCUMENT_NOT_FOUND',
        message: 'Berkas tidak ditemukan',
      });
    }

    const campaign = await this.campaignModel.findById(doc.campaignId).lean();
    if (!campaign) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const currentVersion = await this.versionModel.findOne({
      campaignId: campaign._id,
      version: campaign.version,
      lockedAt: null,
    });
    if (!currentVersion) {
      throw new BadRequestException({
        code: 'CAMPAIGN_VERSION_LOCKED',
        message:
          'Berkas pada versi yang sudah dikirim tidak dapat dihapus karena tersimpan untuk audit',
      });
    }

    await this.versionModel.updateOne(
      { _id: currentVersion._id },
      {
        $pull: {
          documentIds: doc._id,
          publicPhotoDocumentIds: doc._id,
        },
      },
    );

    // Pastikan tidak menghapus biner fisik jika direferensikan oleh versi terkunci sebelumnya
    const referencedInLocked = await this.versionModel.exists({
      campaignId: campaign._id,
      lockedAt: { $ne: null },
      $or: [{ documentIds: doc._id }, { publicPhotoDocumentIds: doc._id }],
    });

    if (!referencedInLocked) {
      if (doc.storageArea === 'quarantine') {
        await this.storageService.deleteQuarantine(doc.objectKey);
      } else if (doc.storageArea === 'private') {
        await this.storageService.deletePrivateObject(doc.objectKey);
      }
      await this.documentModel.deleteOne({ _id: doc._id });
    }

    await this.auditService.record({
      actorId: ownerId,
      actorType: 'USER',
      action: 'DOCUMENT_DETACHED_FROM_DRAFT',
      resourceType: 'document',
      resourceId: documentId,
      outcome: 'SUCCESS',
      requestId,
    });

    return { message: 'Berkas berhasil dilepas dari draf' };
  }

  async readOwnerDraftPhoto(
    documentId: string,
    ownerId: string,
  ): Promise<{ buffer: Buffer; mimeType: string }> {
    if (!Types.ObjectId.isValid(documentId)) {
      throw new NotFoundException({
        code: 'DOCUMENT_NOT_FOUND',
        message: 'Foto tidak ditemukan',
      });
    }
    const doc = await this.documentModel.findById(documentId).lean();
    if (
      !doc ||
      String(doc.ownerId) !== ownerId ||
      doc.visibility !== 'PUBLIC_PHOTO' ||
      doc.scanStatus !== 'CLEAN'
    ) {
      throw new NotFoundException({
        code: 'DOCUMENT_NOT_FOUND',
        message: 'Foto publik draf tidak ditemukan',
      });
    }

    const buffer =
      doc.storageArea === 'public'
        ? await this.storageService.readPublicDerivative(doc.objectKey)
        : await this.storageService.readPrivateDecrypted(doc.objectKey);

    if (!buffer) {
      throw new NotFoundException({
        code: 'DOCUMENT_FILE_MISSING',
        message: 'Berkas foto tidak tersedia',
      });
    }

    return { buffer, mimeType: doc.mimeType };
  }

  /**
   * Mempromosikan foto publik milik versi yang DISUTUJUI Admin ke penyimpanan publik (PRD 6.1).
   * KTP dan 4 berkas verifikasi privat TIDAK PERNAH dipanggil atau dipindahkan oleh metode ini.
   */
  async promoteApprovedPublicPhotos(
    versionDoc: CampaignVersionDocument,
  ): Promise<string[]> {
    if (!versionDoc.publicPhotoDocumentIds?.length) {
      return [];
    }

    const photoDocs = await this.documentModel
      .find({
        _id: { $in: versionDoc.publicPhotoDocumentIds },
        visibility: 'PUBLIC_PHOTO',
        scanStatus: 'CLEAN',
      })
      .lean();

    const approvedKeys: string[] = [];
    for (const photo of photoDocs) {
      const ext = MIME_TO_DEFAULT_EXT[photo.mimeType] || '.jpg';
      const approvedKey = `approved/${String(versionDoc.campaignId)}/v${versionDoc.version}/${String(photo._id)}${ext}`;
      const rawBytes =
        photo.storageArea === 'public'
          ? await this.storageService.readPublicDerivative(photo.objectKey)
          : await this.storageService.readPrivateDecrypted(photo.objectKey);

      if (rawBytes) {
        const storedRef = await this.storageService.putPublicDerivative(
          approvedKey,
          rawBytes,
          photo.mimeType,
        );
        approvedKeys.push(storedRef);
      }
    }

    return approvedKeys;
  }
}
