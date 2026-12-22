import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import { ACCOUNT_STATUSES, USER_ROLES } from '@smart-sedekah/shared';
import type { AccountStatus, UserRole } from '@smart-sedekah/shared';

export type UserDocument = HydratedDocument<User>;

@Schema({ collection: 'users', timestamps: true })
export class User {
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
    enum: USER_ROLES,
    default: ['DONOR', 'CAMPAIGNER'],
  })
  roles: UserRole[];

  @Prop({ type: String, enum: ACCOUNT_STATUSES, default: 'ACTIVE' })
  status: AccountStatus;

  @Prop({ type: String, default: null })
  suspendedReason: string | null;

  @Prop({ type: Date, default: null })
  emailVerifiedAt: Date | null;

  @Prop({ type: String, enum: ['LOCAL', 'GOOGLE'], default: 'LOCAL' })
  authProvider: 'LOCAL' | 'GOOGLE';

  @Prop({ type: String, default: null })
  googleSub: string | null;

  @Prop({ type: String, default: null })
  avatarUrl: string | null;

  @Prop({ type: Number, default: 1, min: 1 })
  sessionVersion: number;

  createdAt: Date;
  updatedAt: Date;
}

export const UserSchema = SchemaFactory.createForClass(User);
UserSchema.index({ emailNormalized: 1 }, { unique: true });
UserSchema.index(
  { googleSub: 1 },
  {
    unique: true,
    partialFilterExpression: { googleSub: { $type: 'string' } },
  },
);
UserSchema.index({ status: 1, createdAt: -1 });
