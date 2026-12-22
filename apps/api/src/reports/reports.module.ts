import { Module } from '@nestjs/common';
import { AdminAuthModule } from '../admin-auth/admin-auth.module';
import { AuthModule } from '../auth/auth.module';
import { AdminReportsController } from './admin-reports.controller';
import { PublicReportsController } from './public-reports.controller';
import { ReportsService } from './reports.service';

@Module({
  imports: [AuthModule, AdminAuthModule],
  controllers: [PublicReportsController, AdminReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
