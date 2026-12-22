import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { AUTH_TOKEN_PURPOSES } from '@smart-sedekah/shared';
import type { AuthTokenPurpose } from '@smart-sedekah/shared';

export type AuthTokenDocument = HydratedDocument<AuthToken>;

@Schema({ collection: 'auth_tokens', timestamps: { createdAt: true, updatedAt: false } })
export class AuthToken {
  @Prop({ type: Types.ObjectId, required: true })
  subjectId: Types.ObjectId;

  @Prop({ type: String, enum: ['USER', 'STAFF'], required: true })
  subjectType: 'USER' | 'STAFF';

  @Prop({ type: String, enum: AUTH_TOKEN_PURPOSES, required: true })
  purpose: AuthTokenPurpose;

  @Prop({ required: true })
  tokenHash: string;

  @Prop({ type: String, default: null })
  otpHash: string | null;

  @Prop({ type: Number, default: 0, min: 0 })
  failedAttempts: number;

  @Prop({ type: Number, required: true })
  sessionVersion: number;

  @Prop({ type: Date, required: true })
  expiresAt: Date;

  @Prop({ type: Date, default: null })
  usedAt: Date | null;

  @Prop({ type: Date, default: null })
  revokedAt: Date | null;

  createdAt: Date;
}

export const AuthTokenSchema = SchemaFactory.createForClass(AuthToken);
AuthTokenSchema.index({ tokenHash: 1 }, { unique: true });
AuthTokenSchema.index(
  { otpHash: 1 },
  { partialFilterExpression: { otpHash: { $type: 'string' } } },
);
AuthTokenSchema.index({ subjectId: 1, subjectType: 1, purpose: 1 });
AuthTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 });
