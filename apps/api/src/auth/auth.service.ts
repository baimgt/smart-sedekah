import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import * as crypto from 'node:crypto';
import { Model, Types } from 'mongoose';
import {
  normalizeEmail,
  type AuthProvidersDto,
  type ForgotPasswordInput,
  type GoogleAuthInput,
  type LoginInput,
  type RegisterInput,
  type RegisterResponseDto,
  type ResendVerificationInput,
  type ResetPasswordInput,
  type UpdateProfileInput,
  type UserAuthResponseDto,
  type UserProfileDto,
  type VerifyEmailInput,
  type VerifyEmailResponseDto,
} from '@smart-sedekah/shared';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import { AuditService } from '../audit/audit.service';
import { MailService } from '../mail/mail.service';
import {
  FileInspectionError,
  inspectUploadedFile,
} from '../storage/file-inspector.util';
import {
  ObjectStorageService,
  resolvePublicMediaUrl,
} from '../storage/object-storage.service';
import {
  generateOpaqueToken,
  hashPasswordArgon2id,
  sha256Hex,
  verifyPasswordArgon2id,
} from '../common/crypto/password.util';
import {
  AuthToken,
  AuthTokenDocument,
  User,
  UserDocument,
} from '../database/schemas';

export const GENERIC_FORGOT_PASSWORD_MESSAGE =
  'Jika alamat email terdaftar, tautan atur ulang kata sandi telah dikirim dan berlaku selama 15 menit.';

export const GENERIC_RESEND_VERIFICATION_MESSAGE =
  'Jika akun terdaftar dan belum terverifikasi, kode OTP verifikasi baru telah dikirim ke email Anda.';

const MAX_OTP_ATTEMPTS = 5;

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

@Injectable()
export class AuthService {
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(AuthToken.name)
    private readonly authTokenModel: Model<AuthTokenDocument>,
    private readonly jwtService: JwtService,
    private readonly mailService: MailService,
    private readonly auditService: AuditService,
    private readonly objectStorageService: ObjectStorageService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  getAuthProviders(): AuthProvidersDto {
    const googleMockAllowed =
      this.config.nodeEnv !== 'production' &&
      this.config.googleAuthDriver === 'mock';
    return {
      googleEnabled: Boolean(this.config.googleClientId) || googleMockAllowed,
      googleClientId: this.config.googleClientId || null,
      googleMockAllowed,
      emailOtpEnabled: true,
      otpExpiresInSeconds: this.config.emailVerifyOtpTtlSeconds,
      mailDriver: this.config.mailDriver,
    };
  }

  toUserProfile(
    user: UserDocument | (User & { _id: Types.ObjectId }),
  ): UserProfileDto {
    return {
      id: String(user._id),
      email: user.email,
      displayName: user.displayName,
      roles: user.roles,
      status: user.status,
      emailVerified: Boolean(user.emailVerifiedAt),
      emailVerifiedAt: user.emailVerifiedAt
        ? new Date(user.emailVerifiedAt).toISOString()
        : null,
      authProvider: user.authProvider || 'LOCAL',
      avatarUrl: user.avatarUrl ?? null,
      createdAt: new Date(user.createdAt).toISOString(),
    };
  }

  async register(
    input: RegisterInput,
    requestId: string,
  ): Promise<RegisterResponseDto> {
    const emailNormalized = normalizeEmail(input.email);
    const existing = await this.userModel
      .findOne({ emailNormalized })
      .select('_id')
      .lean();
    if (existing) {
      throw new ConflictException({
        code: 'EMAIL_ALREADY_EXISTS',
        message: 'Alamat email sudah terdaftar',
      });
    }

    const passwordHash = hashPasswordArgon2id(input.password);
    let created: UserDocument;
    try {
      created = await this.userModel.create({
        emailNormalized,
        email: emailNormalized,
        passwordHash,
        displayName: input.displayName.trim(),
        roles: ['DONOR', 'CAMPAIGNER'],
        status: 'ACTIVE',
        authProvider: 'LOCAL',
        googleSub: null,
        avatarUrl: null,
        emailVerifiedAt: null,
        sessionVersion: 1,
      });
    } catch (err: unknown) {
      if (
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        (err as { code?: number }).code === 11000
      ) {
        throw new ConflictException({
          code: 'EMAIL_ALREADY_EXISTS',
          message: 'Alamat email sudah terdaftar',
        });
      }
      throw err;
    }

    await this.issueEmailVerificationToken(created);

    await this.auditService.record({
      actorId: String(created._id),
      actorType: 'USER',
      actorRoles: created.roles,
      action: 'USER_REGISTER',
      resourceType: 'user',
      resourceId: String(created._id),
      outcome: 'SUCCESS',
      requestId,
      changes: {
        email: created.email,
        roles: created.roles,
        authProvider: 'LOCAL',
        deliveryChannel: this.config.mailDriver,
      },
    });

    return {
      user: this.toUserProfile(created),
      message:
        'Pendaftaran berhasil. Silakan masukkan kode OTP 6 digit yang telah dikirim ke email Anda.',
      verificationRequired: true,
      otpExpiresInSeconds: this.config.emailVerifyOtpTtlSeconds,
      deliveryChannel: this.config.mailDriver,
    };
  }

  async verifyEmail(
    input: VerifyEmailInput,
    requestId: string,
  ): Promise<VerifyEmailResponseDto> {
    const now = new Date();
    let user: UserDocument | null = null;
    let tokenDoc: AuthTokenDocument | null = null;
    let verificationMethod: 'otp' | 'token' = 'token';

    if ('otp' in input) {
      verificationMethod = 'otp';
      const emailNormalized = normalizeEmail(input.email);
      user = await this.userModel.findOne({ emailNormalized });
      if (!user) {
        throw new BadRequestException({
          code: 'INVALID_OR_EXPIRED_OTP',
          message: 'Kode OTP tidak valid atau sudah kedaluwarsa',
        });
      }

      tokenDoc = await this.authTokenModel
        .findOne({
          subjectId: user._id,
          subjectType: 'USER',
          purpose: 'EMAIL_VERIFY',
          usedAt: null,
          revokedAt: null,
          expiresAt: { $gt: now },
        })
        .sort({ createdAt: -1 });

      if (!tokenDoc || !tokenDoc.otpHash) {
        throw new BadRequestException({
          code: 'INVALID_OR_EXPIRED_OTP',
          message:
            'Kode OTP tidak valid atau sudah kedaluwarsa. Silakan kirim ulang kode baru.',
        });
      }

      if (tokenDoc.failedAttempts >= MAX_OTP_ATTEMPTS) {
        tokenDoc.revokedAt = now;
        await tokenDoc.save();
        throw new BadRequestException({
          code: 'OTP_MAX_ATTEMPTS',
          message:
            'Batas percobaan OTP tercapai. Silakan minta kode OTP baru.',
        });
      }

      const candidateHash = sha256Hex(`${emailNormalized}:${input.otp}`);
      if (!timingSafeHexEqual(candidateHash, tokenDoc.otpHash)) {
        const nextAttempts = tokenDoc.failedAttempts + 1;
        const revokeNow = nextAttempts >= MAX_OTP_ATTEMPTS;
        await this.authTokenModel.updateOne(
          { _id: tokenDoc._id },
          {
            $inc: { failedAttempts: 1 },
            ...(revokeNow ? { $set: { revokedAt: now } } : {}),
          },
        );
        const remaining = Math.max(0, MAX_OTP_ATTEMPTS - nextAttempts);
        throw new BadRequestException({
          code: revokeNow ? 'OTP_MAX_ATTEMPTS' : 'INVALID_OR_EXPIRED_OTP',
          message: revokeNow
            ? 'Terlalu banyak percobaan salah. Silakan kirim ulang kode OTP baru.'
            : `Kode OTP tidak sesuai. Sisa percobaan: ${remaining} kali.`,
        });
      }
    } else {
      const tokenHash = sha256Hex(input.token);
      tokenDoc = await this.authTokenModel.findOne({
        tokenHash,
        subjectType: 'USER',
        purpose: 'EMAIL_VERIFY',
        usedAt: null,
        revokedAt: null,
        expiresAt: { $gt: now },
      });

      if (!tokenDoc) {
        throw new BadRequestException({
          code: 'INVALID_OR_EXPIRED_VERIFY_TOKEN',
          message: 'Tautan verifikasi tidak valid atau sudah kedaluwarsa',
        });
      }

      user = await this.userModel.findById(tokenDoc.subjectId);
      if (!user) {
        throw new BadRequestException({
          code: 'USER_NOT_FOUND',
          message: 'Akun tidak ditemukan',
        });
      }
    }

    tokenDoc.usedAt = now;
    await tokenDoc.save();

    if (!user.emailVerifiedAt) {
      user.emailVerifiedAt = now;
      await user.save();
    }

    await this.auditService.record({
      actorId: String(user._id),
      actorType: 'USER',
      actorRoles: user.roles,
      action: 'USER_VERIFY_EMAIL',
      resourceType: 'user',
      resourceId: String(user._id),
      outcome: 'SUCCESS',
      requestId,
      changes: { method: verificationMethod },
    });

    const tokens =
      user.status === 'ACTIVE' ? await this.issueUserTokens(user) : null;

    return {
      message: 'Email berhasil diverifikasi.',
      user: this.toUserProfile(user),
      ...(tokens
        ? {
            accessToken: tokens.accessToken,
            refreshToken: tokens.refreshToken,
            expiresInSeconds: this.config.userAccessTtlSeconds,
          }
        : {}),
    };
  }

  async resendVerification(
    input: ResendVerificationInput,
    requestId: string,
  ): Promise<{ message: string }> {
    const emailNormalized = normalizeEmail(input.email);
    const user = await this.userModel.findOne({ emailNormalized });

    if (user && user.status === 'ACTIVE' && !user.emailVerifiedAt) {
      await this.authTokenModel.updateMany(
        {
          subjectId: user._id,
          subjectType: 'USER',
          purpose: 'EMAIL_VERIFY',
          usedAt: null,
          revokedAt: null,
        },
        { $set: { revokedAt: new Date() } },
      );
      await this.issueEmailVerificationToken(user);

      await this.auditService.record({
        actorId: String(user._id),
        actorType: 'USER',
        actorRoles: user.roles,
        action: 'USER_RESEND_VERIFICATION',
        resourceType: 'user',
        resourceId: String(user._id),
        outcome: 'SUCCESS',
        requestId,
      });
    }

    return { message: GENERIC_RESEND_VERIFICATION_MESSAGE };
  }

  async googleAuth(
    input: GoogleAuthInput,
    requestId: string,
  ): Promise<UserAuthResponseDto> {
    const identity = await this.verifyGoogleIdentity(input);
    const emailNormalized = normalizeEmail(identity.email);
    const now = new Date();

    let user = await this.userModel.findOne({
      $or: [{ googleSub: identity.googleSub }, { emailNormalized }],
    });
    let isNewUser = false;

    if (user) {
      if (user.status !== 'ACTIVE') {
        await this.auditService.record({
          actorId: String(user._id),
          actorType: 'USER',
          actorRoles: user.roles,
          action: 'USER_GOOGLE_AUTH',
          resourceType: 'user',
          resourceId: String(user._id),
          outcome: 'DENIED',
          reason: 'Akun ditangguhkan',
          requestId,
        });
        throw new ForbiddenException({
          code: 'ACCOUNT_SUSPENDED',
          message: 'Akun Anda sedang ditangguhkan. Hubungi tim bantuan.',
        });
      }

      let changed = false;
      if (!user.googleSub) {
        user.googleSub = identity.googleSub;
        changed = true;
      }
      if (!user.emailVerifiedAt) {
        user.emailVerifiedAt = now;
        changed = true;
      }
      if (identity.avatarUrl && user.avatarUrl !== identity.avatarUrl) {
        user.avatarUrl = identity.avatarUrl;
        changed = true;
      }
      if (changed) {
        await user.save();
      }
    } else {
      isNewUser = true;
      user = await this.userModel.create({
        emailNormalized,
        email: emailNormalized,
        passwordHash: hashPasswordArgon2id(generateOpaqueToken(32)),
        displayName: identity.displayName,
        roles: ['DONOR', 'CAMPAIGNER'],
        status: 'ACTIVE',
        authProvider: 'GOOGLE',
        googleSub: identity.googleSub,
        avatarUrl: identity.avatarUrl,
        emailVerifiedAt: now,
        sessionVersion: 1,
      });
    }

    const tokens = await this.issueUserTokens(user);

    await this.auditService.record({
      actorId: String(user._id),
      actorType: 'USER',
      actorRoles: user.roles,
      action: isNewUser ? 'USER_REGISTER_GOOGLE' : 'USER_LOGIN_GOOGLE',
      resourceType: 'user',
      resourceId: String(user._id),
      outcome: 'SUCCESS',
      requestId,
      changes: {
        authProvider: 'GOOGLE',
        isNewUser,
        emailVerified: true,
      },
    });

    return {
      user: this.toUserProfile(user),
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresInSeconds: this.config.userAccessTtlSeconds,
      isNewUser,
    };
  }

  private async verifyGoogleIdentity(input: GoogleAuthInput): Promise<{
    email: string;
    displayName: string;
    googleSub: string;
    avatarUrl: string | null;
  }> {
    if (input.devMockProfile) {
      if (
        this.config.nodeEnv === 'production' ||
        this.config.googleAuthDriver !== 'mock'
      ) {
        throw new ForbiddenException({
          code: 'GOOGLE_MOCK_DISABLED',
          message:
            'Mode simulasi Google tidak diizinkan pada lingkungan ini.',
        });
      }
      return {
        email: normalizeEmail(input.devMockProfile.email),
        displayName: input.devMockProfile.displayName.trim(),
        googleSub: input.devMockProfile.googleSub.trim(),
        avatarUrl: input.devMockProfile.avatarUrl ?? null,
      };
    }

    if (!input.idToken) {
      throw new BadRequestException({
        code: 'GOOGLE_TOKEN_REQUIRED',
        message: 'Token ID Google wajib disediakan.',
      });
    }

    if (this.config.nodeEnv === 'production' && !this.config.googleClientId) {
      throw new ServiceUnavailableException({
        code: 'GOOGLE_AUTH_NOT_CONFIGURED',
        message: 'GOOGLE_CLIENT_ID belum dikonfigurasi pada server.',
      });
    }

    let payload: Record<string, unknown>;
    try {
      const res = await fetch(
        `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(input.idToken)}`,
        { signal: AbortSignal.timeout(8_000) },
      );
      if (!res.ok) {
        throw new UnauthorizedException({
          code: 'INVALID_GOOGLE_TOKEN',
          message: 'Token Google tidak valid atau telah kedaluwarsa.',
        });
      }
      payload = (await res.json()) as Record<string, unknown>;
    } catch (err) {
      if (err instanceof UnauthorizedException) throw err;
      throw new ServiceUnavailableException({
        code: 'GOOGLE_VERIFY_UNAVAILABLE',
        message: 'Gagal memverifikasi sesi ke server Google. Coba lagi.',
      });
    }

    const aud = typeof payload.aud === 'string' ? payload.aud : '';
    const iss = typeof payload.iss === 'string' ? payload.iss : '';
    const sub = typeof payload.sub === 'string' ? payload.sub : '';
    const email = typeof payload.email === 'string' ? payload.email : '';
    const emailVerified =
      payload.email_verified === true || payload.email_verified === 'true';
    const expSec = Number(payload.exp || 0);

    if (
      !sub ||
      !email ||
      !emailVerified ||
      !['accounts.google.com', 'https://accounts.google.com'].includes(iss) ||
      !Number.isFinite(expSec) ||
      expSec * 1000 <= Date.now()
    ) {
      throw new UnauthorizedException({
        code: 'INVALID_GOOGLE_TOKEN',
        message: 'Akun Google tidak terverifikasi atau token sudah kedaluwarsa.',
      });
    }

    if (this.config.googleClientId && aud !== this.config.googleClientId) {
      throw new UnauthorizedException({
        code: 'GOOGLE_AUDIENCE_MISMATCH',
        message: 'Token Google tidak ditujukan untuk aplikasi Smart Sedekah.',
      });
    }

    const displayName =
      typeof payload.name === 'string' && payload.name.trim().length >= 2
        ? payload.name.trim().slice(0, 80)
        : email.split('@')[0].slice(0, 80);
    const avatarUrl =
      typeof payload.picture === 'string' ? payload.picture : null;

    return {
      email: normalizeEmail(email),
      displayName,
      googleSub: sub,
      avatarUrl,
    };
  }

  async login(
    input: LoginInput,
    requestId: string,
  ): Promise<UserAuthResponseDto> {
    const emailNormalized = normalizeEmail(input.email);
    const user = await this.userModel.findOne({ emailNormalized });

    if (!user || !verifyPasswordArgon2id(input.password, user.passwordHash)) {
      await this.auditService.record({
        actorId: user ? String(user._id) : null,
        actorType: 'USER',
        actorRoles: user?.roles ?? [],
        action: 'USER_LOGIN',
        resourceType: 'user',
        resourceId: user ? String(user._id) : null,
        outcome: 'DENIED',
        reason: 'Email atau kata sandi salah',
        requestId,
      });
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Email atau kata sandi tidak valid',
      });
    }

    if (user.status !== 'ACTIVE') {
      await this.auditService.record({
        actorId: String(user._id),
        actorType: 'USER',
        actorRoles: user.roles,
        action: 'USER_LOGIN',
        resourceType: 'user',
        resourceId: String(user._id),
        outcome: 'DENIED',
        reason: 'Akun ditangguhkan',
        requestId,
      });
      throw new ForbiddenException({
        code: 'ACCOUNT_SUSPENDED',
        message: 'Akun Anda sedang ditangguhkan. Hubungi tim bantuan.',
      });
    }

    const tokens = await this.issueUserTokens(user);

    await this.auditService.record({
      actorId: String(user._id),
      actorType: 'USER',
      actorRoles: user.roles,
      action: 'USER_LOGIN',
      resourceType: 'user',
      resourceId: String(user._id),
      outcome: 'SUCCESS',
      requestId,
    });

    return {
      user: this.toUserProfile(user),
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresInSeconds: this.config.userAccessTtlSeconds,
    };
  }

  async refresh(
    rawRefreshToken: string | undefined,
    requestId: string,
  ): Promise<UserAuthResponseDto> {
    if (!rawRefreshToken) {
      throw new UnauthorizedException({
        code: 'REFRESH_TOKEN_MISSING',
        message: 'Token penyegaran tidak ditemukan',
      });
    }

    const tokenHash = sha256Hex(rawRefreshToken);
    const now = new Date();
    const tokenDoc = await this.authTokenModel.findOne({
      tokenHash,
      subjectType: 'USER',
      purpose: 'REFRESH',
      usedAt: null,
      revokedAt: null,
      expiresAt: { $gt: now },
    });

    if (!tokenDoc) {
      throw new UnauthorizedException({
        code: 'REFRESH_TOKEN_INVALID',
        message: 'Sesi telah berakhir. Silakan masuk kembali.',
      });
    }

    const user = await this.userModel.findById(tokenDoc.subjectId);
    if (
      !user ||
      user.status !== 'ACTIVE' ||
      user.sessionVersion !== tokenDoc.sessionVersion
    ) {
      throw new UnauthorizedException({
        code: 'USER_SESSION_REVOKED',
        message: 'Sesi Anda telah dicabut. Silakan masuk kembali.',
      });
    }

    tokenDoc.usedAt = now;
    await tokenDoc.save();

    const tokens = await this.issueUserTokens(user);

    await this.auditService.record({
      actorId: String(user._id),
      actorType: 'USER',
      actorRoles: user.roles,
      action: 'USER_TOKEN_REFRESH',
      resourceType: 'user',
      resourceId: String(user._id),
      outcome: 'SUCCESS',
      requestId,
    });

    return {
      user: this.toUserProfile(user),
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresInSeconds: this.config.userAccessTtlSeconds,
    };
  }

  async logout(
    rawRefreshToken: string | undefined,
    actorId: string | null,
    requestId: string,
  ): Promise<{ message: string }> {
    if (rawRefreshToken) {
      await this.authTokenModel.updateOne(
        { tokenHash: sha256Hex(rawRefreshToken), purpose: 'REFRESH' },
        { $set: { revokedAt: new Date() } },
      );
    }

    if (actorId) {
      await this.auditService.record({
        actorId,
        actorType: 'USER',
        action: 'USER_LOGOUT',
        resourceType: 'user',
        resourceId: actorId,
        outcome: 'SUCCESS',
        requestId,
      });
    }

    return { message: 'Berhasil keluar dari akun.' };
  }

  async forgotPassword(
    input: ForgotPasswordInput,
    requestId: string,
  ): Promise<{ message: string }> {
    const emailNormalized = normalizeEmail(input.email);
    const user = await this.userModel.findOne({ emailNormalized });

    if (user && user.status === 'ACTIVE') {
      const now = new Date();
      await this.authTokenModel.updateMany(
        {
          subjectId: user._id,
          subjectType: 'USER',
          purpose: 'PASSWORD_RESET',
          usedAt: null,
          revokedAt: null,
        },
        { $set: { revokedAt: now } },
      );

      const rawToken = generateOpaqueToken(32);
      const expiresAt = new Date(
        now.getTime() + this.config.passwordResetTtlSeconds * 1000,
      );
      await this.authTokenModel.create({
        subjectId: user._id,
        subjectType: 'USER',
        purpose: 'PASSWORD_RESET',
        tokenHash: sha256Hex(rawToken),
        sessionVersion: user.sessionVersion,
        expiresAt,
      });

      await this.mailService.sendPasswordResetEmail(user.email, rawToken);

      await this.auditService.record({
        actorId: String(user._id),
        actorType: 'USER',
        actorRoles: user.roles,
        action: 'USER_FORGOT_PASSWORD_REQUEST',
        resourceType: 'user',
        resourceId: String(user._id),
        outcome: 'SUCCESS',
        requestId,
      });
    }

    // Respons identik untuk alamat terdaftar maupun tidak terdaftar (PRD U01)
    return { message: GENERIC_FORGOT_PASSWORD_MESSAGE };
  }

  async resetPassword(
    input: ResetPasswordInput,
    requestId: string,
  ): Promise<{ message: string }> {
    const tokenHash = sha256Hex(input.token);
    const now = new Date();

    // Klaim atomik sekali pakai agar tidak dapat digunakan dua kali secara bersamaan
    const tokenDoc = await this.authTokenModel.findOneAndUpdate(
      {
        tokenHash,
        subjectType: 'USER',
        purpose: 'PASSWORD_RESET',
        usedAt: null,
        revokedAt: null,
        expiresAt: { $gt: now },
      },
      { $set: { usedAt: now } },
      { new: true },
    );

    if (!tokenDoc) {
      throw new BadRequestException({
        code: 'INVALID_OR_EXPIRED_RESET_TOKEN',
        message:
          'Tautan atur ulang kata sandi tidak valid, sudah digunakan, atau kedaluwarsa',
      });
    }

    const newPasswordHash = hashPasswordArgon2id(input.newPassword);
    const updatedUser = await this.userModel.findByIdAndUpdate(
      tokenDoc.subjectId,
      {
        $set: { passwordHash: newPasswordHash },
        $inc: { sessionVersion: 1 },
      },
      { new: true },
    );

    if (!updatedUser) {
      throw new BadRequestException({
        code: 'USER_NOT_FOUND',
        message: 'Akun tidak ditemukan',
      });
    }

    // Cabut seluruh refresh token lama (PRD U01: Reset mencabut sesi lama)
    await this.authTokenModel.updateMany(
      {
        subjectId: updatedUser._id,
        subjectType: 'USER',
        purpose: 'REFRESH',
        revokedAt: null,
      },
      { $set: { revokedAt: now } },
    );

    await this.auditService.record({
      actorId: String(updatedUser._id),
      actorType: 'USER',
      actorRoles: updatedUser.roles,
      action: 'USER_PASSWORD_RESET',
      resourceType: 'user',
      resourceId: String(updatedUser._id),
      outcome: 'SUCCESS',
      requestId,
      changes: {
        sessionsRevoked: true,
        newSessionVersion: updatedUser.sessionVersion,
      },
    });

    return {
      message:
        'Kata sandi berhasil diperbarui dan seluruh sesi sebelumnya telah dicabut. Silakan masuk kembali.',
    };
  }

  async getProfile(userId: string): Promise<UserProfileDto> {
    const user = await this.userModel.findById(userId);
    if (!user) {
      throw new UnauthorizedException({
        code: 'USER_NOT_FOUND',
        message: 'Akun tidak ditemukan',
      });
    }
    return this.toUserProfile(user);
  }

  async updateProfile(
    userId: string,
    input: UpdateProfileInput,
    requestId: string,
  ): Promise<UserProfileDto> {
    const user = await this.userModel.findById(userId);
    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException({
        code: 'USER_NOT_FOUND',
        message: 'Akun tidak ditemukan atau tidak aktif',
      });
    }

    const previousAvatar = user.avatarUrl;
    if (input.displayName !== undefined) {
      user.displayName = input.displayName.trim();
    }
    if (input.avatarUrl !== undefined) {
      user.avatarUrl = input.avatarUrl ? input.avatarUrl.trim() : null;
    }
    await user.save();

    if (
      input.avatarUrl === null &&
      previousAvatar &&
      previousAvatar.includes('/avatars/')
    ) {
      await this.objectStorageService
        .deletePublicDerivative(previousAvatar)
        .catch(() => undefined);
    }

    await this.auditService.record({
      actorId: userId,
      actorType: 'USER',
      actorRoles: user.roles,
      action: 'USER_PROFILE_UPDATED',
      resourceType: 'user',
      resourceId: userId,
      outcome: 'SUCCESS',
      changes: {
        updatedDisplayName: input.displayName !== undefined,
        updatedAvatarUrl: input.avatarUrl !== undefined,
      },
      requestId,
    });

    return this.toUserProfile(user);
  }

  async uploadProfileAvatar(
    userId: string,
    params: { buffer: Buffer; mimeType: string; fileName: string },
    requestId: string,
  ): Promise<UserProfileDto> {
    const user = await this.userModel.findById(userId);
    if (!user || user.status !== 'ACTIVE') {
      throw new UnauthorizedException({
        code: 'USER_NOT_FOUND',
        message: 'Akun tidak ditemukan atau tidak aktif',
      });
    }

    let inspected;
    try {
      inspected = inspectUploadedFile({
        buffer: params.buffer,
        fileName: params.fileName,
        declaredMimeType: params.mimeType,
        isPublicPhoto: true,
      });
    } catch (err) {
      if (err instanceof FileInspectionError) {
        throw new BadRequestException({
          code: err.code,
          message: err.message,
        });
      }
      throw err;
    }

    const ext = inspected.detectedMimeType === 'image/png' ? 'png' : 'jpg';
    const objectKey = `approved/avatars/${userId}-${crypto.randomUUID()}.${ext}`;
    const storedKeyOrUrl = await this.objectStorageService.putPublicDerivative(
      objectKey,
      inspected.cleanedBuffer,
      inspected.detectedMimeType,
    );
    const resolvedUrl = resolvePublicMediaUrl(storedKeyOrUrl);

    const previousAvatar = user.avatarUrl;
    user.avatarUrl = resolvedUrl;
    await user.save();

    if (
      previousAvatar &&
      previousAvatar !== resolvedUrl &&
      previousAvatar.includes('/avatars/')
    ) {
      await this.objectStorageService
        .deletePublicDerivative(previousAvatar)
        .catch(() => undefined);
    }

    await this.auditService.record({
      actorId: userId,
      actorType: 'USER',
      actorRoles: user.roles,
      action: 'USER_AVATAR_UPDATED',
      resourceType: 'user',
      resourceId: userId,
      outcome: 'SUCCESS',
      requestId,
    });

    return this.toUserProfile(user);
  }

  private async issueEmailVerificationToken(user: UserDocument): Promise<void> {
    const rawToken = generateOpaqueToken(32);
    const otpCode = String(crypto.randomInt(100000, 1000000));
    const ttlSeconds = this.config.emailVerifyOtpTtlSeconds;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

    await this.authTokenModel.create({
      subjectId: user._id,
      subjectType: 'USER',
      purpose: 'EMAIL_VERIFY',
      tokenHash: sha256Hex(rawToken),
      otpHash: sha256Hex(`${user.emailNormalized}:${otpCode}`),
      failedAttempts: 0,
      sessionVersion: user.sessionVersion,
      expiresAt,
    });

    await this.mailService.sendVerificationEmail(
      user.email,
      rawToken,
      otpCode,
      ttlSeconds,
    );
  }

  private async issueUserTokens(
    user: UserDocument,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const accessToken = await this.jwtService.signAsync(
      {
        sub: String(user._id),
        email: user.email,
        roles: user.roles,
        sv: user.sessionVersion,
      },
      {
        secret: this.config.jwtUserSecret,
        audience: 'smart-sedekah-user',
        expiresIn: this.config.userAccessTtlSeconds,
      },
    );

    const refreshToken = generateOpaqueToken(48);
    const refreshExpiresAt = new Date(
      Date.now() + this.config.userRefreshTtlSeconds * 1000,
    );
    await this.authTokenModel.create({
      subjectId: user._id,
      subjectType: 'USER',
      purpose: 'REFRESH',
      tokenHash: sha256Hex(refreshToken),
      sessionVersion: user.sessionVersion,
      expiresAt: refreshExpiresAt,
    });

    return { accessToken, refreshToken };
  }
}
