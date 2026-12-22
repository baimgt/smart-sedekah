import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  READINESS_GATE_KEYS,
  READINESS_GATE_STATUSES,
} from '@smart-sedekah/shared';
import type {
  ReadinessGateKey,
  ReadinessGateStatus,
} from '@smart-sedekah/shared';

export type LaunchReadinessGateDocument = HydratedDocument<LaunchReadinessGate>;

@Schema({ collection: 'launch_readiness_gates', timestamps: true })
export class LaunchReadinessGate {
  @Prop({ type: String, enum: READINESS_GATE_KEYS, required: true })
  key: ReadinessGateKey;

  @Prop({ type: String, enum: READINESS_GATE_STATUSES, default: 'PENDING' })
  status: ReadinessGateStatus;

  @Prop({ type: String, default: null })
  ownerName: string | null;

  @Prop({ type: String, default: null })
  evidenceRef: string | null;

  @Prop({ type: String, default: null })
  notes: string | null;

  @Prop({ type: String, default: null })
  decidedByStaffId: string | null;

  @Prop({ type: Date, default: null })
  decidedAt: Date | null;

  createdAt: Date;
  updatedAt: Date;
}

export const LaunchReadinessGateSchema =
  SchemaFactory.createForClass(LaunchReadinessGate);
LaunchReadinessGateSchema.index({ key: 1 }, { unique: true });
