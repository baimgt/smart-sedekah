import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { UserAuthGuard } from './user-auth.guard';

@Module({
  imports: [JwtModule.register({})],
  controllers: [AuthController],
  providers: [AuthService, UserAuthGuard],
  exports: [AuthService, UserAuthGuard, JwtModule],
})
export class AuthModule {}
