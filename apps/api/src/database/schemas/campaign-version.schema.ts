import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { CAMPAIGN_CATEGORIES, ORGANIZER_TYPES } from '@smart-sedekah/shared';
import type { CampaignCategory, OrganizerType } from '@smart-sedekah/shared';

export type CampaignVersionDocument = HydratedDocument<CampaignVersion>;

@Schema({ _id: false })
export class BudgetItem {
  @Prop({ required: true, trim: true })
  label: string;

  @Prop({ type: BigInt, required: true })
  amountIdr: bigint;
}

@Schema({ collection: 'campaign_versions', timestamps: true })
export class CampaignVersion {
  @Prop({ type: Types.ObjectId, ref: 'Campaign', required: true })
  campaignId: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1 })
  version: number;

  @Prop({ type: String, default: '', trim: true })
  title: string;

  @Prop({ type: String, enum: CAMPAIGN_CATEGORIES, default: 'SOSIAL' })
  category: CampaignCategory;

  @Prop({ type: String, enum: ORGANIZER_TYPES, default: 'INDIVIDUAL' })
  organizerType: OrganizerType;

  @Prop({ type: String, default: '', trim: true })
  purpose: string;

  @Prop({ type: String, default: '', trim: true })
  generalLocation: string;

  @Prop({ type: String, default: '', trim: true })
  beneficiaryRelation: string;

  @Prop({ type: String, default: '', trim: true })
  maskedBeneficiaryLabel: string;

  @Prop({ type: String, default: '' })
  story: string;

  @Prop({ type: BigInt, default: 0n })
  targetIdr: bigint;

  @Prop({ type: Date, default: null })
  endsAt: Date | null;

  @Prop({ type: [BudgetItem], default: [] })
  budgetItems: BudgetItem[];

  @Prop({ type: [Types.ObjectId], ref: 'DocumentAsset', default: [] })
  documentIds: Types.ObjectId[];

  @Prop({ type: [Types.ObjectId], ref: 'DocumentAsset', default: [] })
  publicPhotoDocumentIds: Types.ObjectId[];

  @Prop({ type: [String], default: [] })
  publicPhotoKeys: string[];

  @Prop({ type: Date, default: null })
  privacyNoticeAcknowledgedAt: Date | null;

  @Prop({ type: Boolean, default: false })
  truthDeclarationAccepted: boolean;

  @Prop({ type: Date, default: null })
  lockedAt: Date | null;

  @Prop({ type: Date, default: null })
  submittedAt: Date | null;

  @Prop({ type: Date, default: null })
  verifiedAt: Date | null;

  @Prop({ type: String, default: null })
  verificationScope: string | null;

  createdAt: Date;
  updatedAt: Date;
}

export const CampaignVersionSchema =
  SchemaFactory.createForClass(CampaignVersion);
CampaignVersionSchema.index({ campaignId: 1, version: 1 }, { unique: true });
