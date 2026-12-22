import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { ROLE_CHANGE_REQUEST_STATUSES, STAFF_ROLES } from '@smart-sedekah/shared';
import type { RoleChangeRequestStatus, StaffRole } from '@smart-sedekah/shared';

export type RoleChangeRequestDocument = HydratedDocument<RoleChangeRequest>;

@Schema({ collection: 'role_change_requests', timestamps: true })
export class RoleChangeRequest {
  @Prop({ type: Types.ObjectId, ref: 'StaffUser', required: true })
  targetStaffId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'StaffUser', required: true })
  requestedByStaffId: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'StaffUser', default: null })
  approvedByStaffId: Types.ObjectId | null;

  @Prop({ type: [String], enum: STAFF_ROLES, required: true })
  previousRoles: StaffRole[];

  @Prop({ type: [String], enum: STAFF_ROLES, required: true })
  requestedRoles: StaffRole[];

  @Prop({ required: true, trim: true })
  reason: string;

  @Prop({ type: String, default: null })
  decisionNote: string | null;

  @Prop({
    type: String,
    enum: ROLE_CHANGE_REQUEST_STATUSES,
    default: 'PENDING',
  })
  status: RoleChangeRequestStatus;

  @Prop({ type: Date, default: null })
  decidedAt: Date | null;

  createdAt: Date;
  updatedAt: Date;
}

export const RoleChangeRequestSchema =
  SchemaFactory.createForClass(RoleChangeRequest);
RoleChangeRequestSchema.index({ targetStaffId: 1, status: 1 });
RoleChangeRequestSchema.index({ status: 1, createdAt: -1 });
