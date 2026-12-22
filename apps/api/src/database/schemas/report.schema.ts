import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import {
  ABUSE_REPORT_REASONS,
  REPORT_STATUSES,
  REPORT_TYPES,
} from '@smart-sedekah/shared';
import type {
  AbuseReportReason,
  ReportStatus,
  ReportType,
} from '@smart-sedekah/shared';

export type ReportDocument = HydratedDocument<Report>;

@Schema({ collection: 'reports', timestamps: true })
export class Report {
  @Prop({ type: Types.ObjectId, ref: 'Campaign', required: true })
  campaignId: Types.ObjectId;

  @Prop({ type: String, enum: REPORT_TYPES, required: true })
  type: ReportType;

  @Prop({ type: Types.ObjectId, ref: 'User', default: null })
  reporterId: Types.ObjectId | null;

  @Prop({ type: String, default: null })
  reporterContactEncrypted: string | null;

  @Prop({ type: String, default: null })
  reporterContactMasked: string | null;

  @Prop({ type: String, default: null })
  caseId: string | null;

  @Prop({
    type: String,
    enum: [...ABUSE_REPORT_REASONS, null],
    default: null,
  })
  reasonCategory: AbuseReportReason | null;

  @Prop({ type: Date, default: null })
  spentAt: Date | null;

  @Prop({ type: BigInt, default: null })
  amountIdr: bigint | null;

  @Prop({ required: true })
  summary: string;

  @Prop({ type: String, default: null })
  publicSummary: string | null;

  @Prop({ type: String, enum: REPORT_STATUSES, default: 'SUBMITTED' })
  status: ReportStatus;

  @Prop({ type: [Types.ObjectId], ref: 'DocumentAsset', default: [] })
  proofDocumentIds: Types.ObjectId[];

  @Prop({ type: [Types.ObjectId], ref: 'DocumentAsset', default: [] })
  publicPhotoDocumentIds: Types.ObjectId[];

  @Prop({ type: [String], default: [] })
  publicMediaKeys: string[];

  @Prop({ type: Boolean, default: false })
  publicApproved: boolean;

  @Prop({ type: Types.ObjectId, ref: 'StaffUser', default: null })
  assignedStaffId: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, ref: 'StaffUser', default: null })
  reviewedByStaffId: Types.ObjectId | null;

  @Prop({ type: Date, default: null })
  reviewedAt: Date | null;

  @Prop({ type: String, default: null })
  reviewNote: string | null;

  @Prop({ type: String, default: null })
  followUpNote: string | null;

  createdAt: Date;
  updatedAt: Date;
}

export const ReportSchema = SchemaFactory.createForClass(Report);
ReportSchema.index(
  { caseId: 1 },
  { unique: true, partialFilterExpression: { caseId: { $type: 'string' } } },
);
ReportSchema.index({ campaignId: 1, type: 1, createdAt: -1 });
ReportSchema.index({ type: 1, status: 1, createdAt: -1 });
