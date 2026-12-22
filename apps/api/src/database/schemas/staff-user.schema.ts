import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { ACCOUNT_STATUSES, STAFF_ROLES } from '@smart-sedekah/shared';
import type { AccountStatus, StaffRole } from '@smart-sedekah/shared';

export type StaffUserDocument = HydratedDocument<StaffUser>;

@Schema({ collection: 'staff_users', timestamps: true })
export class StaffUser {
  @Prop({ required: true, lowercase: true, trim: true })
  emailNormalized: string;

  @Prop({ required: true, trim: true })
  email: string;

  @Prop({ required: true })
  passwordHash: string;

  @Prop({ required: true, trim: true })
  displayName: string;

  @Prop({
    type: [String],
    enum: STAFF_ROLES,
    required: true,
    validate: [(val: string[]) => val.length > 0, 'Minimal 1 peran staf'],
  })
  roles: StaffRole[];

  @Prop({ type: String, enum: ACCOUNT_STATUSES, default: 'ACTIVE' })
  status: AccountStatus;

  @Prop({ type: Boolean, default: false })
  mfaEnabled: boolean;

  @Prop({ type: String, default: null })
  mfaSecretEncrypted: string | null;

  @Prop({ type: Number, default: 1, min: 1 })
  sessionVersion: number;

  @Prop({ type: Date, default: () => new Date() })
  lastActivityAt: Date;

  createdAt: Date;
  updatedAt: Date;
}

export const StaffUserSchema = SchemaFactory.createForClass(StaffUser);
StaffUserSchema.index({ emailNormalized: 1 }, { unique: true });
StaffUserSchema.index({ roles: 1, status: 1 });
