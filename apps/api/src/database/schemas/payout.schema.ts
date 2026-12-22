import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { PAYOUT_STATUSES, SUPPORTED_BANKS } from '@smart-sedekah/shared';
import type { PayoutStatus, SupportedBank } from '@smart-sedekah/shared';

export type PayoutDocument = HydratedDocument<Payout>;

@Schema({ collection: 'payouts', timestamps: true })
export class Payout {
  @Prop({ type: Types.ObjectId, ref: 'Campaign', required: true })
  campaignId: Types.ObjectId;

  @Prop({ type: BigInt, required: true })
  amountIdr: bigint;

  @Prop({ type: String, enum: SUPPORTED_BANKS, default: 'BCA' })
  bankName: SupportedBank;

  @Prop({ required: true })
  destinationEncrypted: string;

  @Prop({ required: true })
  maskedDestination: string;

  @Prop({ required: true, trim: true })
  recipientLabelMasked: string;

  @Prop({ required: true, trim: true })
  mandateNote: string;

  @Prop({ type: Date, default: null })
  destinationVerifiedAt: Date | null;

  @Prop({ type: Types.ObjectId, ref: 'StaffUser', default: null })
  destinationVerifiedByStaffId: Types.ObjectId | null;

  @Prop({ type: String, default: null })
  destinationVerificationSource: string | null;

  @Prop({ type: Types.ObjectId, ref: 'StaffUser', required: true })
  createdByStaffId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'StaffUser', default: null })
  approvedByStaffId: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  approvedAt: Date | null;

  @Prop({ type: String, enum: PAYOUT_STATUSES, default: 'PENDING_APPROVAL' })
  status: PayoutStatus;

  @Prop({ type: String, default: null })
  bankReference: string | null;

  @Prop({ type: Types.ObjectId, ref: 'DocumentAsset', default: null })
  proofDocumentId: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  transferredAt: Date | null;

  @Prop({ type: Date, default: null })
  reconciledAt: Date | null;

  @Prop({ type: String, default: null })
  rejectionReason: string | null;

  @Prop({ type: String, default: null })
  bankCheckNote: string | null;

  createdAt: Date;
  updatedAt: Date;
}

export const PayoutSchema = SchemaFactory.createForClass(Payout);
PayoutSchema.index(
  { bankReference: 1 },
  { unique: true, partialFilterExpression: { bankReference: { $type: 'string' } } },
);
PayoutSchema.index({ campaignId: 1, status: 1, createdAt: -1 });
PayoutSchema.index({ status: 1, createdAt: -1 });
