import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import {
  ALL_ANALYTICS_EVENTS,
  ANALYTICS_PLATFORMS,
} from '@smart-sedekah/shared';
import type {
  AnalyticsEventName,
  AnalyticsPlatform,
} from '@smart-sedekah/shared';

export type AnalyticsEventDocument = HydratedDocument<AnalyticsEvent>;

/**
 * Koleksi analitik non-PII (PRD Bagian 8):
 * Hanya menyimpan ID samaran (HMAC-SHA256), platform, waktu, entityId, status, dan sumber.
 * Pesan, isi surat, email, nama, dan identitas pribadi dilarang keras masuk koleksi ini.
 */
@Schema({
  collection: 'analytics_events',
  timestamps: { createdAt: true, updatedAt: false },
})
export class AnalyticsEvent {
  @Prop({ type: String, enum: ALL_ANALYTICS_EVENTS, required: true })
  eventName: AnalyticsEventName;

  @Prop({ type: String, enum: ANALYTICS_PLATFORMS, default: 'api' })
  platform: AnalyticsPlatform;

  @Prop({ type: String, default: 'server' })
  source: 'client' | 'server';

  @Prop({ type: String, required: true })
  actorPseudoHash: string;

  @Prop({ type: String, required: true })
  entityId: string;

  @Prop({ type: String, default: null })
  status: string | null;

  @Prop({ type: Date, required: true })
  occurredAt: Date;

  createdAt: Date;
}

export const AnalyticsEventSchema =
  SchemaFactory.createForClass(AnalyticsEvent);
AnalyticsEventSchema.index({ eventName: 1, occurredAt: -1 });
AnalyticsEventSchema.index({ platform: 1, eventName: 1 });
AnalyticsEventSchema.index({ entityId: 1, eventName: 1 });
