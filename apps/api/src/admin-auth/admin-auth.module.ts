import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AdminAuthController } from './admin-auth.controller';
import { AdminAuthService } from './admin-auth.service';
import { StaffAuthGuard } from './staff-auth.guard';
import { StaffPermissionGuard } from './staff-permission.guard';

@Global()
@Module({
  imports: [JwtModule.register({})],
  controllers: [AdminAuthController],
  providers: [AdminAuthService, StaffAuthGuard, StaffPermissionGuard],
  exports: [AdminAuthService, StaffAuthGuard, StaffPermissionGuard, JwtModule],
})
export class AdminAuthModule {}
