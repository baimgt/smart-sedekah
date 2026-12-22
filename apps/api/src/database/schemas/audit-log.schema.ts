import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';
import { AUDIT_OUTCOMES } from '@smart-sedekah/shared';
import type { AuditOutcome } from '@smart-sedekah/shared';

export type AuditLogDocument = HydratedDocument<AuditLog>;

@Schema({
  collection: 'audit_logs',
  timestamps: { createdAt: true, updatedAt: false },
})
export class AuditLog {
  @Prop({ type: String, default: null })
  actorId: string | null;

  @Prop({ type: String, enum: ['USER', 'STAFF', 'SYSTEM'], required: true })
  actorType: 'USER' | 'STAFF' | 'SYSTEM';

  @Prop({ type: [String], default: [] })
  actorRoles: string[];

  @Prop({ required: true })
  action: string;

  @Prop({ required: true })
  resourceType: string;

  @Prop({ type: String, default: null })
  resourceId: string | null;

  @Prop({ type: String, enum: AUDIT_OUTCOMES, required: true })
  outcome: AuditOutcome;

  @Prop({ type: String, default: null })
  reason: string | null;

  @Prop({ required: true })
  requestId: string;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  redactedChanges: Record<string, unknown> | null;

  createdAt: Date;
}

export const AuditLogSchema = SchemaFactory.createForClass(AuditLog);
AuditLogSchema.index({ createdAt: -1 });
AuditLogSchema.index({ actorId: 1, createdAt: -1 });
AuditLogSchema.index({ resourceType: 1, resourceId: 1, createdAt: -1 });
AuditLogSchema.index({ requestId: 1 });
AuditLogSchema.index({ outcome: 1, createdAt: -1 });
