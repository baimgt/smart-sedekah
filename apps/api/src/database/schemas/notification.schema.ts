import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';
import { NOTIFICATION_TYPES } from '@smart-sedekah/shared';
import type { NotificationType } from '@smart-sedekah/shared';

export type NotificationDocument = HydratedDocument<Notification>;

@Schema({
  collection: 'notifications',
  timestamps: { createdAt: true, updatedAt: false },
})
export class Notification {
  @Prop({ type: Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ type: String, enum: NOTIFICATION_TYPES, required: true })
  type: NotificationType;

  @Prop({ required: true, trim: true })
  title: string;

  @Prop({ required: true })
  message: string;

  @Prop({ type: Types.ObjectId, ref: 'Campaign', default: null })
  campaignId: Types.ObjectId | null;

  @Prop({ type: Types.ObjectId, ref: 'Donation', default: null })
  donationId: Types.ObjectId | null;

  @Prop({ type: Number, default: null })
  campaignVersion: number | null;

  @Prop({ type: Date, default: null })
  readAt: Date | null;

  createdAt: Date;
}

export const NotificationSchema = SchemaFactory.createForClass(Notification);
NotificationSchema.index({ userId: 1, createdAt: -1 });
NotificationSchema.index({ userId: 1, readAt: 1 });
