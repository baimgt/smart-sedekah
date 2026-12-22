import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { LEDGER_DIRECTIONS, LEDGER_ENTRY_TYPES } from '@smart-sedekah/shared';
import type { LedgerDirection, LedgerEntryType } from '@smart-sedekah/shared';

export type LedgerEntryDocument = HydratedDocument<LedgerEntry>;

@Schema({
  collection: 'ledger_entries',
  timestamps: { createdAt: true, updatedAt: false },
})
export class LedgerEntry {
  @Prop({ type: Types.ObjectId, ref: 'Campaign', required: true })
  campaignId: Types.ObjectId;

  @Prop({ required: true })
  sourceKey: string;

  @Prop({ type: String, enum: LEDGER_ENTRY_TYPES, required: true })
  entryType: LedgerEntryType;

  @Prop({ type: String, enum: LEDGER_DIRECTIONS, required: true })
  direction: LedgerDirection;

  @Prop({ type: BigInt, required: true })
  amountIdr: bigint;

  @Prop({ type: String, default: null })
  refId: string | null;

  createdAt: Date;
}

export const LedgerEntrySchema = SchemaFactory.createForClass(LedgerEntry);
LedgerEntrySchema.index({ sourceKey: 1 }, { unique: true });
LedgerEntrySchema.index({ campaignId: 1, entryType: 1, createdAt: -1 });
