import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { NotificationType } from '@smart-sedekah/shared';
import { redactSensitiveData } from '../common/redaction.util';
import {
  Notification,
  NotificationDocument,
  OutboxEvent,
  OutboxEventDocument,
} from '../database/schemas';
import { MailService } from '../mail/mail.service';

export interface CampaignNotificationPayload {
  userId: string;
  userEmail: string;
  type: Extract<
    NotificationType,
    | 'CAMPAIGN_SUBMITTED'
    | 'CAMPAIGN_NEEDS_REVISION'
    | 'CAMPAIGN_REJECTED'
    | 'CAMPAIGN_APPROVED'
    | 'CAMPAIGN_PAUSED_REVERIFY'
    | 'CAMPAIGN_PAUSED_REPORT'
    | 'CAMPAIGN_RESUMED'
    | 'PAYOUT_PAID'
    | 'USAGE_REPORT_APPROVED'
    | 'USAGE_REPORT_REJECTED'
  >;
  title: string;
  message: string;
  campaignId: string;
  campaignVersion: number;
}

export interface DonationNotificationPayload {
  userId: string;
  userEmail: string;
  type: Extract<
    NotificationType,
    'DONATION_SETTLED' | 'DONATION_REFUNDED' | 'DONATION_UNDER_REVIEW'
  >;
  title: string;
  message: string;
  campaignId: string;
  donationId: string;
}

@Injectable()
export class OutboxProcessorService {
  private readonly logger = new Logger(OutboxProcessorService.name);

  constructor(
    @InjectModel(OutboxEvent.name)
    private readonly outboxModel: Model<OutboxEventDocument>,
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    private readonly mailService: MailService,
  ) {}

  async processPending(limit = 20): Promise<number> {
    let processed = 0;
    for (let i = 0; i < limit; i += 1) {
      const now = new Date();
      const job = await this.outboxModel.findOneAndUpdate(
        {
          status: 'PENDING',
          nextRunAt: { $lte: now },
        },
        {
          $set: { status: 'PROCESSING' },
          $inc: { attempts: 1 },
        },
        { sort: { createdAt: 1 }, new: true },
      );

      if (!job) {
        break;
      }

      try {
        await this.dispatchJob(job);
        await this.outboxModel.updateOne(
          { _id: job._id },
          { $set: { status: 'DONE', lastError: null } },
        );
        processed += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.warn(
          `Outbox job ${job.eventKey} gagal (percobaan ${job.attempts}): ${message}`,
        );
        const exhausted = job.attempts >= 5;
        const backoffMs = Math.min(300_000, 2 ** job.attempts * 1000);
        await this.outboxModel.updateOne(
          { _id: job._id },
          {
            $set: {
              status: exhausted ? 'FAILED' : 'PENDING',
              nextRunAt: new Date(Date.now() + backoffMs),
              lastError: message.slice(0, 500),
            },
          },
        );
      }
    }
    return processed;
  }

  private async dispatchJob(job: OutboxEventDocument): Promise<void> {
    if (job.eventType === 'CAMPAIGN_NOTIFICATION') {
      const payload = job.payload as unknown as CampaignNotificationPayload;
      const safeTitle = redactSensitiveData(payload.title) as string;
      const safeMessage = redactSensitiveData(payload.message) as string;

      await this.notificationModel.create({
        userId: new Types.ObjectId(payload.userId),
        type: payload.type,
        title: safeTitle,
        message: safeMessage,
        campaignId: payload.campaignId
          ? new Types.ObjectId(payload.campaignId)
          : null,
        donationId: null,
        campaignVersion: payload.campaignVersion ?? null,
        readAt: null,
      });

      await this.mailService.sendCampaignStatusEmail({
        to: payload.userEmail,
        purpose: payload.type,
        subject: safeTitle,
        campaignId: payload.campaignId,
        bodySummary: safeMessage,
      });
      return;
    }

    if (job.eventType === 'DONATION_NOTIFICATION') {
      const payload = job.payload as unknown as DonationNotificationPayload;
      const safeTitle = redactSensitiveData(payload.title) as string;
      const safeMessage = redactSensitiveData(payload.message) as string;

      await this.notificationModel.create({
        userId: new Types.ObjectId(payload.userId),
        type: payload.type,
        title: safeTitle,
        message: safeMessage,
        campaignId: payload.campaignId
          ? new Types.ObjectId(payload.campaignId)
          : null,
        donationId: payload.donationId && Types.ObjectId.isValid(payload.donationId)
          ? new Types.ObjectId(payload.donationId)
          : null,
        campaignVersion: null,
        readAt: null,
      });

      await this.mailService.sendDonationStatusEmail({
        to: payload.userEmail,
        purpose: payload.type,
        subject: safeTitle,
        donationId: payload.donationId,
        bodySummary: safeMessage,
      });
    }
  }
}
