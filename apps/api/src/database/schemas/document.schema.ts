import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  DOCUMENT_SCAN_STATUSES,
  DOCUMENT_TYPES,
  DOCUMENT_UPLOAD_STATUSES,
  DOCUMENT_VISIBILITIES,
} from '@smart-sedekah/shared';
import type {
  DocumentScanStatus,
  DocumentType,
  DocumentUploadStatus,
  DocumentVisibility,
} from '@smart-sedekah/shared';

export type DocumentAssetDocument = HydratedDocument<DocumentAsset>;

@Schema({ collection: 'documents', timestamps: true })
export class DocumentAsset {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  ownerId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Campaign', required: true })
  campaignId: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1 })
  version: number;

  @Prop({ type: String, enum: DOCUMENT_VISIBILITIES, default: 'PRIVATE' })
  visibility: DocumentVisibility;

  @Prop({ type: String, enum: [...DOCUMENT_TYPES, null], default: null })
  docType: DocumentType | null;

  @Prop({
    type: String,
    enum: [
      'CAMPAIGN_VERIFICATION',
      'PAYOUT_PROOF',
      'USAGE_REPORT_PROOF',
      'USAGE_REPORT_PUBLIC',
    ],
    default: 'CAMPAIGN_VERIFICATION',
  })
  purpose:
    | 'CAMPAIGN_VERIFICATION'
    | 'PAYOUT_PROOF'
    | 'USAGE_REPORT_PROOF'
    | 'USAGE_REPORT_PUBLIC';

  @Prop({ type: Types.ObjectId, ref: 'StaffUser', default: null })
  uploadedByStaffId: Types.ObjectId | null;

  @Prop({ required: true, trim: true })
  originalFileName: string;

  @Prop({ required: true })
  objectKey: string;

  @Prop({
    type: String,
    enum: ['quarantine', 'private', 'public'],
    default: 'quarantine',
  })
  storageArea: 'quarantine' | 'private' | 'public';

  @Prop({ required: true })
  mimeType: string;

  @Prop({ type: Number, required: true, max: 5 * 1024 * 1024 })
  sizeBytes: number;

  @Prop({ type: String, default: null })
  checksumSha256: string | null;

  @Prop({
    type: String,
    enum: DOCUMENT_UPLOAD_STATUSES,
    default: 'PRESIGNED',
  })
  uploadStatus: DocumentUploadStatus;

  @Prop({
    type: String,
    enum: DOCUMENT_SCAN_STATUSES,
    default: 'PENDING',
  })
  scanStatus: DocumentScanStatus;

  @Prop({ type: String, default: null })
  scanError: string | null;

  @Prop({ type: Boolean, default: true })
  isEncryptedAtRest: boolean;

  @Prop({ type: String, default: null })
  uploadTokenJti: string | null;

  @Prop({ type: Date, default: null })
  uploadTokenExpiresAt: Date | null;

  @Prop({ type: Date, default: null })
  uploadedAt: Date | null;

  @Prop({ type: Date, default: null })
  scannedAt: Date | null;

  @Prop({ type: Date, required: true })
  retentionUntil: Date;

  createdAt: Date;
  updatedAt: Date;
}

export const DocumentAssetSchema = SchemaFactory.createForClass(DocumentAsset);
DocumentAssetSchema.index({ objectKey: 1 }, { unique: true });
DocumentAssetSchema.index({ campaignId: 1, version: 1, docType: 1 });
DocumentAssetSchema.index({ retentionUntil: 1 });
