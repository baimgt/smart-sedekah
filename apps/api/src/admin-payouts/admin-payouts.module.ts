import { Module } from '@nestjs/common';
import { AdminAuthModule } from '../admin-auth/admin-auth.module';
import { AdminPayoutsController } from './admin-payouts.controller';
import { AdminPayoutsService } from './admin-payouts.service';

@Module({
  imports: [AdminAuthModule],
  controllers: [AdminPayoutsController],
  providers: [AdminPayoutsService],
  exports: [AdminPayoutsService],
})
export class AdminPayoutsModule {}
