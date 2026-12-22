import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  CAMPAIGN_REVISION_FIELDS,
  CAMPAIGN_STATUSES,
  DOCUMENT_CHECK_STATUSES,
  STAFF_ROLES,
  VERIFICATION_RECOMMENDATIONS,
} from '@smart-sedekah/shared';
import type {
  CampaignRevisionField,
  CampaignStatus,
  DocumentCheckStatus,
  DocumentType,
  StaffRole,
  VerificationRecommendation,
} from '@smart-sedekah/shared';

export type VerificationLogDocument = HydratedDocument<VerificationLog>;

@Schema({ _id: false })
export class DocumentCheckResult {
  @Prop({ type: Types.ObjectId, ref: 'DocumentAsset', required: true })
  documentId: Types.ObjectId;

  @Prop({ required: true })
  docType: DocumentType;

  @Prop({ type: String, enum: DOCUMENT_CHECK_STATUSES, required: true })
  status: DocumentCheckStatus;

  @Prop({ type: String, default: null })
  issuerConfirmationSource: string | null;

  @Prop({ type: String, default: null })
  note: string | null;
}

@Schema({ _id: false })
export class FieldCheckNote {
  @Prop({ type: String, enum: CAMPAIGN_REVISION_FIELDS, required: true })
  field: CampaignRevisionField;

  @Prop({ type: String, enum: ['VALID', 'NEEDS_REVISION'], required: true })
  status: 'VALID' | 'NEEDS_REVISION';

  @Prop({ type: String, default: null })
  note: string | null;
}

@Schema({
  collection: 'verification_logs',
  timestamps: { createdAt: true, updatedAt: false },
})
export class VerificationLog {
  @Prop({ type: Types.ObjectId, ref: 'Campaign', required: true })
  campaignId: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1 })
  version: number;

  @Prop({ type: Types.ObjectId, required: true })
  actorId: Types.ObjectId;

  @Prop({ type: String, enum: [...STAFF_ROLES, 'CAMPAIGNER'], required: true })
  role: StaffRole | 'CAMPAIGNER';

  @Prop({ required: true })
  action: string;

  @Prop({ type: String, enum: CAMPAIGN_STATUSES, required: true })
  fromStatus: CampaignStatus;

  @Prop({ type: String, enum: CAMPAIGN_STATUSES, required: true })
  toStatus: CampaignStatus;

  @Prop({
    type: String,
    enum: [...VERIFICATION_RECOMMENDATIONS, null],
    default: null,
  })
  recommendation: VerificationRecommendation | null;

  @Prop({ type: String, default: null })
  verificationScope: string | null;

  @Prop({ type: [DocumentCheckResult], default: [] })
  checks: DocumentCheckResult[];

  @Prop({ type: [FieldCheckNote], default: [] })
  fieldNotes: FieldCheckNote[];

  @Prop({ type: String, default: null })
  publicNote: string | null;

  @Prop({ type: String, default: null })
  internalNote: string | null;

  @Prop({ required: true })
  requestId: string;

  createdAt: Date;
}

export const VerificationLogSchema =
  SchemaFactory.createForClass(VerificationLog);
VerificationLogSchema.index({ campaignId: 1, version: 1, createdAt: -1 });
