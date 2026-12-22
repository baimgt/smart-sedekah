import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AdminAuthModule } from '../admin-auth/admin-auth.module';
import { CampaignsModule } from '../campaigns/campaigns.module';
import { DocumentsModule } from '../documents/documents.module';
import { AdminCampaignsController } from './admin-campaigns.controller';
import { AdminCampaignsService } from './admin-campaigns.service';

@Module({
  imports: [
    JwtModule.register({}),
    AdminAuthModule,
    CampaignsModule,
    DocumentsModule,
  ],
  controllers: [AdminCampaignsController],
  providers: [AdminCampaignsService],
})
export class AdminCampaignsModule {}
