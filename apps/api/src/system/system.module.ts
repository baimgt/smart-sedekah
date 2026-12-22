import { Global, Module } from '@nestjs/common';
import { AdminAuthModule } from '../admin-auth/admin-auth.module';
import { DonationsModule } from '../donations/donations.module';
import { AnalyticsService } from './analytics.service';
import { SystemControlsService } from './system-controls.service';
import { SystemController } from './system.controller';

@Global()
@Module({
  imports: [AdminAuthModule, DonationsModule],
  controllers: [SystemController],
  providers: [SystemControlsService, AnalyticsService],
  exports: [SystemControlsService, AnalyticsService],
})
export class SystemModule {}
