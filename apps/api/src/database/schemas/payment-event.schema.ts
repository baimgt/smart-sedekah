import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Schema as MongooseSchema } from 'mongoose';

export type PaymentEventDocument = HydratedDocument<PaymentEvent>;

@Schema({
  collection: 'payment_events',
  timestamps: { createdAt: true, updatedAt: false },
})
export class PaymentEvent {
  @Prop({ required: true })
  providerEventId: string;

  @Prop({ required: true })
  orderId: string;

  @Prop({ type: String, default: null })
  transactionId: string | null;

  @Prop({ required: true })
  transactionStatus: string;

  @Prop({ required: true })
  grossAmountStr: string;

  @Prop({ type: Boolean, required: true })
  signatureValid: boolean;

  @Prop({ type: MongooseSchema.Types.Mixed, default: null })
  rawRedacted: Record<string, unknown> | null;

  @Prop({ type: Date, required: true })
  receivedAt: Date;

  @Prop({ type: Date, default: null })
  processedAt: Date | null;

  createdAt: Date;
}

export const PaymentEventSchema = SchemaFactory.createForClass(PaymentEvent);
PaymentEventSchema.index({ providerEventId: 1 }, { unique: true });
PaymentEventSchema.index({ orderId: 1, receivedAt: -1 });
