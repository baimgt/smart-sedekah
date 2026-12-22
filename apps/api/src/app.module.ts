import {
  DynamicModule,
  MiddlewareConsumer,
  Module,
  NestModule,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AdminAuthModule } from './admin-auth/admin-auth.module';
import { AdminCampaignsModule } from './admin-campaigns/admin-campaigns.module';
import { AdminPayoutsModule } from './admin-payouts/admin-payouts.module';
import { AdminTransactionsModule } from './admin-transactions/admin-transactions.module';
import { AdminUsersModule } from './admin-users/admin-users.module';
import { AuditModule } from './audit/audit.module';
import { AuthModule } from './auth/auth.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { CsrfGuard } from './common/csrf.guard';
import { GlobalHttpExceptionFilter } from './common/http-exception.filter';
import { RequestIdMiddleware } from './common/request-id.middleware';
import { AppConfigModule } from './config/app-config.module';
import { DatabaseModelsModule } from './database/database.module';
import { DevSeedService } from './dev-seed.service';
import { DocumentsModule } from './documents/documents.module';
import { DonationsModule } from './donations/donations.module';
import { HealthController } from './health/health.controller';
import { MailModule } from './mail/mail.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PaymentsModule } from './payments/payments.module';
import { ReportsModule } from './reports/reports.module';
import { StorageModule } from './storage/storage.module';
import { SystemModule } from './system/system.module';

@Module({})
export class AppModule implements NestModule {
  static register(mongoUri: string): DynamicModule {
    const isTest = process.env.NODE_ENV === 'test';
    return {
      module: AppModule,
      imports: [
        AppConfigModule,
        MongooseModule.forRoot(mongoUri),
        ThrottlerModule.forRoot([
          {
            ttl: 60_000,
            limit: isTest ? 1000 : 120,
          },
        ]),
        DatabaseModelsModule,
        StorageModule,
        PaymentsModule,
        AuditModule,
        MailModule,
        NotificationsModule,
        AuthModule,
        DocumentsModule,
        CampaignsModule,
        DonationsModule,
        AdminAuthModule,
        AdminUsersModule,
        AdminCampaignsModule,
        AdminTransactionsModule,
        AdminPayoutsModule,
        ReportsModule,
        SystemModule,
      ],
      controllers: [HealthController],
      providers: [
        DevSeedService,
        { provide: APP_FILTER, useClass: GlobalHttpExceptionFilter },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        { provide: APP_GUARD, useClass: CsrfGuard },
      ],
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes('*');
  }
}
