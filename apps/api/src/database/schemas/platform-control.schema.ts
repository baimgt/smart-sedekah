import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { KILL_SWITCH_KEYS } from '@smart-sedekah/shared';
import type { KillSwitchKey } from '@smart-sedekah/shared';

export type PlatformControlDocument = HydratedDocument<PlatformControl>;

@Schema({ collection: 'platform_controls', timestamps: true })
export class PlatformControl {
  @Prop({ type: String, enum: KILL_SWITCH_KEYS, required: true })
  key: KillSwitchKey;

  @Prop({ type: Boolean, default: false })
  paused: boolean;

  @Prop({ type: String, default: null })
  reason: string | null;

  @Prop({ type: String, default: null })
  updatedByStaffId: string | null;

  @Prop({ type: Date, default: null })
  updatedAtControl: Date | null;

  createdAt: Date;
  updatedAt: Date;
}

export const PlatformControlSchema =
  SchemaFactory.createForClass(PlatformControl);
PlatformControlSchema.index({ key: 1 }, { unique: true });
