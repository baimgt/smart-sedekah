import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  CAMPAIGN_CATEGORIES,
  CAMPAIGN_STATUSES,
  VERIFICATION_RECOMMENDATIONS,
} from '@smart-sedekah/shared';
import type {
  CampaignCategory,
  CampaignStatus,
  VerificationRecommendation,
} from '@smart-sedekah/shared';

export type CampaignDocument = HydratedDocument<Campaign>;

@Schema({ collection: 'campaigns', timestamps: true })
export class Campaign {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  ownerId: Types.ObjectId;

  @Prop({ required: true, lowercase: true, trim: true })
  slug: string;

  @Prop({ type: String, default: null })
  submissionNumber: string | null;

  @Prop({ type: String, default: '', trim: true })
  title: string;

  @Prop({ type: String, enum: CAMPAIGN_CATEGORIES, default: 'SOSIAL' })
  category: CampaignCategory;

  @Prop({ type: BigInt, default: 0n })
  targetIdr: bigint;

  @Prop({ type: Date, default: null })
  endsAt: Date | null;

  @Prop({ type: String, enum: CAMPAIGN_STATUSES, default: 'DRAFT' })
  status: CampaignStatus;

  @Prop({ type: Number, default: 1, min: 1 })
  version: number;

  @Prop({ type: Types.ObjectId, ref: 'CampaignVersion', default: null })
  publicVersionId: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, ref: 'CampaignVersion', default: null })
  pausedPreviousPublicVersionId: Types.ObjectId | null;

  @Prop({ type: String, default: null })
  pausedReason: string | null;

  @Prop({ type: String, default: null })
  pausedCaseId: string | null;

  @Prop({ type: Date, default: null })
  pausedAt: Date | null;

  @Prop({ type: Types.ObjectId, ref: 'StaffUser', default: null })
  pausedBy: Types.ObjectId | null;

  @Prop({ type: Boolean, default: false })
  payoutFrozen: boolean;

  @Prop({ type: String, default: null })
  payoutFreezeReason: string | null;

  @Prop({ type: Number, default: 0 })
  balanceLockVersion: number;

  @Prop({ type: BigInt, default: 0n })
  raisedIdr: bigint;

  @Prop({ type: BigInt, default: 0n })
  paidOutIdr: bigint;

  @Prop({ type: Types.ObjectId, ref: 'StaffUser', default: null })
  assignedVerifierId: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  assignedAt: Date | null;

  @Prop({ type: Date, default: null })
  submittedAt: Date | null;

  @Prop({
    type: String,
    enum: [...VERIFICATION_RECOMMENDATIONS, null],
    default: null,
  })
  latestRecommendation: VerificationRecommendation | null;

  @Prop({ type: Number, default: null })
  latestRecommendationVersion: number | null;

  @Prop({ type: Types.ObjectId, ref: 'StaffUser', default: null })
  latestRecommendedBy: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  latestRecommendedAt: Date | null;

  @Prop({ type: Types.ObjectId, ref: 'StaffUser', default: null })
  approvedBy: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  approvedAt: Date | null;

  @Prop({ type: Date, default: null })
  lastDecisionAt: Date | null;

  @Prop({ type: String, default: null })
  lastPublicNote: string | null;

  @Prop({ type: String, default: null })
  verificationScope: string | null;

  @Prop({ type: String, default: null })
  appealChannel: string | null;

  createdAt: Date;
  updatedAt: Date;
}

export const CampaignSchema = SchemaFactory.createForClass(Campaign);
CampaignSchema.index({ slug: 1 }, { unique: true });
CampaignSchema.index(
  { submissionNumber: 1 },
  {
    unique: true,
    partialFilterExpression: { submissionNumber: { $type: 'string' } },
  },
);
CampaignSchema.index({ status: 1, category: 1, endsAt: 1 });
CampaignSchema.index({ status: 1, assignedVerifierId: 1, submittedAt: 1 });
CampaignSchema.index({ ownerId: 1, updatedAt: -1 });
