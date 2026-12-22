import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema, Types } from 'mongoose';
import type { ReconciliationItemDto } from '@smart-sedekah/shared';

export type ReconciliationRunDocument = HydratedDocument<ReconciliationRun>;

@Schema({
  collection: 'reconciliation_runs',
  timestamps: { createdAt: true, updatedAt: false },
})
export class ReconciliationRun {
  @Prop({ required: true })
  periodDate: string;

  @Prop({ type: Types.ObjectId, ref: 'StaffUser', required: true })
  runByStaffId: Types.ObjectId;

  @Prop({ type: Number, default: 0 })
  matchedDonationsCount: number;

  @Prop({ type: Number, default: 0 })
  matchedPayoutsCount: number;

  @Prop({ type: Number, default: 0 })
  timingDifferencesCount: number;

  @Prop({ type: Number, default: 0 })
  valueDiscrepanciesCount: number;

  @Prop({ type: Number, default: 0 })
  overdueDiscrepanciesCount: number;

  @Prop({ type: BigInt, default: 0n })
  totalMatchedDonationsIdr: bigint;

  @Prop({ type: BigInt, default: 0n })
  totalFeesRecordedIdr: bigint;

  @Prop({ type: BigInt, default: 0n })
  totalMatchedPayoutsIdr: bigint;

  @Prop({ type: [MongooseSchema.Types.Mixed], default: [] })
  items: ReconciliationItemDto[];

  @Prop({ type: String, default: null })
  note: string | null;

  createdAt: Date;
}

export const ReconciliationRunSchema =
  SchemaFactory.createForClass(ReconciliationRun);
ReconciliationRunSchema.index({ periodDate: -1, createdAt: -1 });
