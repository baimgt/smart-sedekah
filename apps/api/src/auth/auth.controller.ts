import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import {
  forgotPasswordSchema,
  googleAuthSchema,
  loginSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  updateProfileSchema,
  verifyEmailSchema,
  type ForgotPasswordInput,
  type GoogleAuthInput,
  type LoginInput,
  type RegisterInput,
  type ResendVerificationInput,
  type ResetPasswordInput,
  type UpdateProfileInput,
  type VerifyEmailInput,
} from '@smart-sedekah/shared';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import {
  CSRF_COOKIE_NAME,
  USER_ACCESS_COOKIE,
  USER_REFRESH_COOKIE,
} from '../common/csrf.guard';
import { generateOpaqueToken } from '../common/crypto/password.util';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AuthService } from './auth.service';
import { UserAuthGuard } from './user-auth.guard';

@ApiTags('U01 - Akun Pengguna (OTP Resend & Google OAuth)')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('providers')
  @ApiOperation({
    summary:
      'Informasi metode autentikasi publik (Google Sign-In & verifikasi OTP email Resend)',
  })
  getProviders() {
    return this.authService.getAuthProviders();
  }

  @Get('csrf-token')
  @ApiOperation({ summary: 'Menerbitkan token CSRF untuk klien web' })
  getCsrfToken(@Res({ passthrough: true }) res: Response) {
    const token = generateOpaqueToken(24);
    res.cookie(CSRF_COOKIE_NAME, token, {
      httpOnly: false,
      sameSite: 'lax',
      secure: this.config.cookieSecure,
      path: '/',
    });
    return { csrfToken: token };
  }

  @Post('register')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Daftar akun donatur & penggalang baru dan kirim kode OTP 6 digit via Resend (U01)',
  })
  register(
    @Body(new ZodValidationPipe(registerSchema)) body: RegisterInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.authService.register(body, req.requestId);
  }

  @Post('google')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Daftar atau masuk menggunakan akun Google (ID Token Google Identity Services)',
  })
  async googleAuth(
    @Body(new ZodValidationPipe(googleAuthSchema)) body: GoogleAuthInput,
    @Req() req: RequestWithMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.googleAuth(body, req.requestId);
    if (this.isMobileClient(req)) {
      this.clearUserCookies(res);
    } else {
      this.setUserCookies(res, result.accessToken!, result.refreshToken!);
    }
    return result;
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Verifikasi alamat email menggunakan kode OTP 6 digit dari Resend (atau token tautan)',
  })
  async verifyEmail(
    @Body(new ZodValidationPipe(verifyEmailSchema)) body: VerifyEmailInput,
    @Req() req: RequestWithMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.verifyEmail(body, req.requestId);
    if (this.isMobileClient(req)) {
      this.clearUserCookies(res);
    } else if (result.accessToken && result.refreshToken) {
      this.setUserCookies(res, result.accessToken, result.refreshToken);
    }
    return result;
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Kirim ulang kode OTP verifikasi 6 digit melalui Resend untuk akun belum terverifikasi',
  })
  resendVerification(
    @Body(new ZodValidationPipe(resendVerificationSchema))
    body: ResendVerificationInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.authService.resendVerification(body, req.requestId);
  }

  @Post('login')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Masuk akun pengguna (cookie HttpOnly + token mobile)',
  })
  async login(
    @Body(new ZodValidationPipe(loginSchema)) body: LoginInput,
    @Req() req: RequestWithMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(body, req.requestId);
    if (this.isMobileClient(req)) {
      this.clearUserCookies(res);
    } else {
      this.setUserCookies(res, result.accessToken!, result.refreshToken!);
    }
    return result;
  }

  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Segarkan sesi pengguna dengan rotasi refresh token',
  })
  async refresh(
    @Body() body: { refreshToken?: string },
    @Req() req: RequestWithMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const cookies = (req.cookies || {}) as Record<string, string | undefined>;
    const rawRefresh = body?.refreshToken || cookies[USER_REFRESH_COOKIE];
    const result = await this.authService.refresh(rawRefresh, req.requestId);
    if (this.isMobileClient(req)) {
      this.clearUserCookies(res);
    } else {
      this.setUserCookies(res, result.accessToken!, result.refreshToken!);
    }
    return result;
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Keluar akun dan cabut refresh token aktif' })
  async logout(
    @Body() body: { refreshToken?: string },
    @Req() req: RequestWithMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const cookies = (req.cookies || {}) as Record<string, string | undefined>;
    const rawRefresh = body?.refreshToken || cookies[USER_REFRESH_COOKIE];
    const result = await this.authService.logout(
      rawRefresh,
      req.userPrincipal?.id ?? null,
      req.requestId,
    );
    this.clearUserCookies(res);
    return result;
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Minta tautan atur ulang kata sandi (respons identik untuk semua alamat, berlaku 15 menit)',
  })
  forgotPassword(
    @Body(new ZodValidationPipe(forgotPasswordSchema)) body: ForgotPasswordInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.authService.forgotPassword(body, req.requestId);
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Atur ulang kata sandi dengan token sekali pakai 15 menit dan cabut seluruh sesi lama',
  })
  async resetPassword(
    @Body(new ZodValidationPipe(resetPasswordSchema)) body: ResetPasswordInput,
    @Req() req: RequestWithMeta,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.resetPassword(body, req.requestId);
    this.clearUserCookies(res);
    return result;
  }

  @Get('me')
  @UseGuards(UserAuthGuard)
  @ApiBearerAuth('user-bearer')
  @ApiOperation({ summary: 'Ambil profil pengguna aktif saat ini' })
  me(@Req() req: RequestWithMeta) {
    return this.authService.getProfile(req.userPrincipal!.id);
  }

  @Patch('me')
  @UseGuards(UserAuthGuard)
  @ApiBearerAuth('user-bearer')
  @ApiOperation({ summary: 'Perbarui nama tampilan atau foto profil pengguna' })
  updateMe(
    @Body(new ZodValidationPipe(updateProfileSchema)) body: UpdateProfileInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.authService.updateProfile(
      req.userPrincipal!.id,
      body,
      req.requestId,
    );
  }

  @Post('me/avatar')
  @HttpCode(HttpStatus.OK)
  @UseGuards(UserAuthGuard)
  @ApiBearerAuth('user-bearer')
  @ApiOperation({
    summary: 'Unggah foto profil pengguna (JPEG/PNG maks 5 MB)',
  })
  uploadAvatar(@Req() req: RequestWithMeta) {
    const rawBody = req.body;
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      throw new BadRequestException({
        code: 'FILE_EMPTY',
        message: 'Isi biner foto profil wajib dikirim',
      });
    }
    const contentType = (req.header('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    const rawFileName = req.header('x-file-name') || '';
    const inferredExt = contentType === 'image/png' ? '.png' : '.jpg';
    const fileName = rawFileName
      ? decodeURIComponent(rawFileName)
      : `avatar${inferredExt}`;

    return this.authService.uploadProfileAvatar(
      req.userPrincipal!.id,
      {
        buffer: rawBody,
        mimeType: contentType || 'image/jpeg',
        fileName,
      },
      req.requestId,
    );
  }

  private isMobileClient(req: RequestWithMeta): boolean {
    return req.header('x-client-platform')?.trim().toLowerCase() === 'mobile';
  }

  private setUserCookies(
    res: Response,
    accessToken: string,
    refreshToken: string,
  ): void {
    res.cookie(USER_ACCESS_COOKIE, accessToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.cookieSecure,
      maxAge: this.config.userAccessTtlSeconds * 1000,
      path: '/',
    });
    res.cookie(USER_REFRESH_COOKIE, refreshToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.cookieSecure,
      maxAge: this.config.userRefreshTtlSeconds * 1000,
      path: '/v1/auth',
    });
  }

  private clearUserCookies(res: Response): void {
    res.clearCookie(USER_ACCESS_COOKIE, { path: '/' });
    res.clearCookie(USER_REFRESH_COOKIE, { path: '/v1/auth' });
  }
}
