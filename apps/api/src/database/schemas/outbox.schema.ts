import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';

export type OutboxEventDocument = HydratedDocument<OutboxEvent>;

@Schema({ collection: 'outbox', timestamps: true })
export class OutboxEvent {
  @Prop({ required: true })
  eventKey: string;

  @Prop({ required: true })
  eventType: string;

  @Prop({ type: MongooseSchema.Types.Mixed, required: true })
  payload: Record<string, unknown>;

  @Prop({
    type: String,
    enum: ['PENDING', 'PROCESSING', 'DONE', 'FAILED'],
    default: 'PENDING',
  })
  status: 'PENDING' | 'PROCESSING' | 'DONE' | 'FAILED';

  @Prop({ type: Number, default: 0 })
  attempts: number;

  @Prop({ type: Date, default: () => new Date() })
  nextRunAt: Date;

  @Prop({ type: String, default: null })
  lastError: string | null;

  createdAt: Date;
  updatedAt: Date;
}

export const OutboxEventSchema = SchemaFactory.createForClass(OutboxEvent);
OutboxEventSchema.index({ eventKey: 1 }, { unique: true });
OutboxEventSchema.index({ status: 1, nextRunAt: 1 });
