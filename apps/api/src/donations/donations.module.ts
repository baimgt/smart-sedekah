import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DonationsController } from './donations.controller';
import { DonationsService } from './donations.service';
import { WebhooksController } from './webhooks.controller';

@Module({
  imports: [AuthModule],
  controllers: [DonationsController, WebhooksController],
  providers: [DonationsService],
  exports: [DonationsService],
})
export class DonationsModule {}
