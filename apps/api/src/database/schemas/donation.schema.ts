import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { DONATION_STATUSES } from '@smart-sedekah/shared';
import type { DonationStatus } from '@smart-sedekah/shared';

export type DonationDocument = HydratedDocument<Donation>;

@Schema({ _id: false })
export class DonationCorrection {
  @Prop({
    type: String,
    enum: ['REFUND', 'PARTIAL_REFUND', 'REVERSAL', 'SETTLEMENT_DENIED'],
    required: true,
  })
  type: 'REFUND' | 'PARTIAL_REFUND' | 'REVERSAL' | 'SETTLEMENT_DENIED';

  @Prop({ type: BigInt, required: true })
  amountIdr: bigint;

  @Prop({ required: true })
  reason: string;

  @Prop({ type: String, default: null })
  refId: string | null;

  @Prop({ type: Date, required: true })
  recordedAt: Date;
}

@Schema({ collection: 'donations', timestamps: true })
export class Donation {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  donorId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Campaign', required: true })
  campaignId: Types.ObjectId;

  @Prop({ required: true })
  orderId: string;

  @Prop({ type: String, default: null })
  transactionId: string | null;

  @Prop({
    type: String,
    enum: ['MIDTRANS', 'SHOPEEPAY_GATEWAY'],
    default: 'MIDTRANS',
  })
  paymentProvider: 'MIDTRANS' | 'SHOPEEPAY_GATEWAY';

  @Prop({ type: BigInt, required: true })
  amountIdr: bigint;

  @Prop({ type: BigInt, default: 0n })
  feeIdr: bigint;

  @Prop({ type: BigInt, default: 0n })
  uniqueCodeIdr: bigint;

  @Prop({ type: BigInt, required: true })
  grossIdr: bigint;

  @Prop({ type: BigInt, default: 0n })
  refundedIdr: bigint;

  @Prop({ type: Boolean, default: false })
  anonymous: boolean;

  @Prop({ type: String, maxlength: 250, default: null })
  message: string | null;

  @Prop({ type: String, default: null })
  method: string | null;

  @Prop({ type: String, enum: DONATION_STATUSES, default: 'PENDING' })
  status: DonationStatus;

  @Prop({ required: true })
  idemKey: string;

  @Prop({ required: true })
  idemPayloadHash: string;

  @Prop({ type: String, default: null })
  snapToken: string | null;

  @Prop({ type: String, default: null })
  checkoutUrl: string | null;

  @Prop({ type: String, default: null })
  qrisPayload: string | null;

  @Prop({ type: String, default: null })
  qrisDataUrl: string | null;

  @Prop({ type: String, default: null })
  qrisImageUrl: string | null;

  @Prop({ type: Date, default: null })
  paymentExpiresAt: Date | null;

  @Prop({ type: String, default: null })
  receiptNumber: string | null;

  @Prop({ type: Date, default: null })
  settledAt: Date | null;

  @Prop({ type: Date, default: null })
  reconciledAt: Date | null;

  @Prop({ type: BigInt, default: 0n })
  actualFeeIdr: bigint;

  @Prop({ type: Date, default: null })
  lastSyncedAt: Date | null;

  @Prop({ type: Boolean, default: false })
  discrepancyFlag: boolean;

  @Prop({ type: String, default: null })
  discrepancyReason: string | null;

  @Prop({ type: Date, default: null })
  discrepancyResolvedAt: Date | null;

  @Prop({ type: String, default: null })
  discrepancyResolutionNote: string | null;

  @Prop({ type: Types.ObjectId, ref: 'StaffUser', default: null })
  discrepancyResolvedBy: Types.ObjectId | null;

  @Prop({ type: Boolean, default: false })
  payoutHoldFlag: boolean;

  @Prop({ type: Boolean, default: false })
  latePaymentFlag: boolean;

  @Prop({ type: [DonationCorrection], default: [] })
  corrections: DonationCorrection[];

  createdAt: Date;
  updatedAt: Date;
}

export const DonationSchema = SchemaFactory.createForClass(Donation);
DonationSchema.index({ orderId: 1 }, { unique: true });
DonationSchema.index(
  { transactionId: 1 },
  { unique: true, partialFilterExpression: { transactionId: { $type: 'string' } } },
);
DonationSchema.index(
  { receiptNumber: 1 },
  { unique: true, partialFilterExpression: { receiptNumber: { $type: 'string' } } },
);
DonationSchema.index({ donorId: 1, idemKey: 1 }, { unique: true });
DonationSchema.index({ donorId: 1, createdAt: -1 });
DonationSchema.index({ campaignId: 1, status: 1, settledAt: -1 });
DonationSchema.index({ status: 1, createdAt: -1 });
DonationSchema.index({ discrepancyFlag: 1, createdAt: -1 });
