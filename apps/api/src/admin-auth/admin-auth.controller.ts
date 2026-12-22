import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import {
  staffLoginSchema,
  staffMfaVerifySchema,
  type StaffLoginInput,
  type StaffMfaVerifyInput,
} from '@smart-sedekah/shared';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import { AuditService } from '../audit/audit.service';
import { STAFF_ACCESS_COOKIE } from '../common/csrf.guard';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminAuthService } from './admin-auth.service';
import { StaffAuthGuard } from './staff-auth.guard';

@ApiTags('A05 - Autentikasi Staf & MFA')
@Controller('admin/auth')
export class AdminAuthController {
  constructor(
    private readonly adminAuthService: AdminAuthService,
    private readonly auditService: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Login staf tahap 1 (mengeluarkan tantangan MFA)' })
  login(
    @Body(new ZodValidationPipe(staffLoginSchema)) body: StaffLoginInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.adminAuthService.loginStepOne(body, req.requestId);
  }

  @Post('mfa/verify')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Login staf tahap 2 (verifikasi kode TOTP 6 digit)' })
  async verifyMfa(
    @Body(new ZodValidationPipe(staffMfaVerifySchema)) body: StaffMfaVerifyInput,
    @Req() req: RequestWithMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.adminAuthService.verifyMfa(body, req.requestId);
    res.cookie(STAFF_ACCESS_COOKIE, result.accessToken!, {
      httpOnly: true,
      sameSite: 'strict',
      secure: this.config.cookieSecure,
      maxAge: this.config.staffAccessTtlSeconds * 1000,
      path: '/v1/admin',
    });
    return result;
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @UseGuards(StaffAuthGuard)
  @ApiBearerAuth('staff-bearer')
  @ApiOperation({ summary: 'Keluar sesi administratif staf' })
  async logout(
    @Req() req: RequestWithMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.clearCookie(STAFF_ACCESS_COOKIE, { path: '/v1/admin' });
    await this.auditService.record({
      actorId: req.staffPrincipal!.id,
      actorType: 'STAFF',
      actorRoles: req.staffPrincipal!.roles,
      action: 'STAFF_LOGOUT',
      resourceType: 'staff_user',
      resourceId: req.staffPrincipal!.id,
      outcome: 'SUCCESS',
      requestId: req.requestId,
    });
    return { message: 'Sesi staf telah ditutup.' };
  }

  @Get('me')
  @UseGuards(StaffAuthGuard)
  @ApiBearerAuth('staff-bearer')
  @ApiOperation({ summary: 'Profil staf aktif dan matriks izin peran' })
  me(@Req() req: RequestWithMeta) {
    return this.adminAuthService.getStaffProfile(req.staffPrincipal!.id);
  }
}
