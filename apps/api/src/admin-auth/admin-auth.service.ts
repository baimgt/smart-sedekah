import {
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  getPermissionsForStaffRoles,
  normalizeEmail,
  type StaffAuthResponseDto,
  type StaffLoginChallengeDto,
  type StaffLoginInput,
  type StaffMfaVerifyInput,
  type StaffProfileDto,
} from '@smart-sedekah/shared';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import { AuditService } from '../audit/audit.service';
import { verifyPasswordArgon2id } from '../common/crypto/password.util';
import {
  buildOtpAuthUri,
  decryptMfaSecret,
  encryptMfaSecret,
  generateTotpSecret,
  verifyTotpCode,
} from '../common/crypto/totp.util';
import { StaffUser, StaffUserDocument } from '../database/schemas';

interface MfaChallengePayload {
  sub: string;
  purpose: 'staff_mfa_challenge';
  sv: number;
}

@Injectable()
export class AdminAuthService {
  private readonly logger = new Logger(AdminAuthService.name);

  constructor(
    @InjectModel(StaffUser.name)
    private readonly staffModel: Model<StaffUserDocument>,
    private readonly jwtService: JwtService,
    private readonly auditService: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  toStaffProfile(staff: StaffUserDocument): StaffProfileDto {
    return {
      id: String(staff._id),
      email: staff.email,
      displayName: staff.displayName,
      roles: staff.roles,
      permissions: getPermissionsForStaffRoles(staff.roles),
      status: staff.status,
      mfaEnabled: staff.mfaEnabled,
      idleTimeoutSeconds: this.config.staffIdleTimeoutSeconds,
      lastActivityAt: new Date(staff.lastActivityAt).toISOString(),
    };
  }

  async loginStepOne(
    input: StaffLoginInput,
    requestId: string,
  ): Promise<StaffLoginChallengeDto> {
    const emailNormalized = normalizeEmail(input.email);
    const staff = await this.staffModel.findOne({ emailNormalized });

    if (!staff || !verifyPasswordArgon2id(input.password, staff.passwordHash)) {
      await this.auditService.record({
        actorId: staff ? String(staff._id) : null,
        actorType: 'STAFF',
        actorRoles: staff?.roles ?? [],
        action: 'STAFF_LOGIN_STEP1',
        resourceType: 'staff_user',
        resourceId: staff ? String(staff._id) : null,
        outcome: 'DENIED',
        reason: 'Kredensial staf salah',
        requestId,
      });
      throw new UnauthorizedException({
        code: 'INVALID_STAFF_CREDENTIALS',
        message: 'Email atau kata sandi staf tidak valid',
      });
    }

    if (staff.status !== 'ACTIVE') {
      await this.auditService.record({
        actorId: String(staff._id),
        actorType: 'STAFF',
        actorRoles: staff.roles,
        action: 'STAFF_LOGIN_STEP1',
        resourceType: 'staff_user',
        resourceId: String(staff._id),
        outcome: 'DENIED',
        reason: 'Akun staf ditangguhkan',
        requestId,
      });
      throw new ForbiddenException({
        code: 'STAFF_SUSPENDED',
        message: 'Akun staf sedang dinonaktifkan',
      });
    }

    let otpAuthUri: string | undefined;
    let manualSecret: string | undefined;
    const mfaSetupRequired = !staff.mfaEnabled;

    if (!staff.mfaSecretEncrypted) {
      const generatedSecret = generateTotpSecret();
      staff.mfaSecretEncrypted = encryptMfaSecret(
        generatedSecret,
        this.config.mfaEncryptionKeyHex,
      );
      await staff.save();
      manualSecret = generatedSecret;
      otpAuthUri = buildOtpAuthUri(staff.email, generatedSecret);
    } else if (mfaSetupRequired) {
      const existingPlain = decryptMfaSecret(
        staff.mfaSecretEncrypted,
        this.config.mfaEncryptionKeyHex,
      );
      manualSecret = existingPlain;
      otpAuthUri = buildOtpAuthUri(staff.email, existingPlain);
    }

    const challengeToken = await this.jwtService.signAsync(
      {
        sub: String(staff._id),
        purpose: 'staff_mfa_challenge',
        sv: staff.sessionVersion,
      } satisfies MfaChallengePayload,
      {
        secret: this.config.jwtMfaChallengeSecret,
        audience: 'smart-sedekah-staff-mfa',
        expiresIn: 300,
      },
    );

    await this.auditService.record({
      actorId: String(staff._id),
      actorType: 'STAFF',
      actorRoles: staff.roles,
      action: 'STAFF_LOGIN_CHALLENGE_ISSUED',
      resourceType: 'staff_user',
      resourceId: String(staff._id),
      outcome: 'SUCCESS',
      requestId,
    });

    return {
      mfaRequired: true,
      mfaSetupRequired,
      challengeToken,
      ...(mfaSetupRequired ? { otpAuthUri, manualSecret } : {}),
    };
  }

  async verifyMfa(
    input: StaffMfaVerifyInput,
    requestId: string,
  ): Promise<StaffAuthResponseDto> {
    let challenge: MfaChallengePayload;
    try {
      challenge = await this.jwtService.verifyAsync<MfaChallengePayload>(
        input.challengeToken,
        {
          secret: this.config.jwtMfaChallengeSecret,
          audience: 'smart-sedekah-staff-mfa',
        },
      );
    } catch {
      throw new UnauthorizedException({
        code: 'MFA_CHALLENGE_EXPIRED',
        message: 'Tantangan MFA kedaluwarsa. Silakan ulangi login.',
      });
    }

    const staff = await this.staffModel.findById(challenge.sub);
    if (
      !staff ||
      staff.status !== 'ACTIVE' ||
      staff.sessionVersion !== challenge.sv ||
      !staff.mfaSecretEncrypted
    ) {
      throw new UnauthorizedException({
        code: 'STAFF_ACCOUNT_INVALID',
        message: 'Akun staf tidak valid',
      });
    }

    const plainSecret = decryptMfaSecret(
      staff.mfaSecretEncrypted,
      this.config.mfaEncryptionKeyHex,
    );

    let totpValid = verifyTotpCode(plainSecret, input.code);

    // Jika jam lokal Windows/host melenceng (mis. beda zona waktu WIB/WITA),
    // lakukan verifikasi TOTP ketat (±30 dtk) terhadap waktu UTC jaringan agar
    // Google Authenticator di ponsel yang sinkron UTC tetap diterima secara aman.
    if (!totpValid && this.config.nodeEnv !== 'test') {
      const networkUtcMs = await this.fetchNetworkUtcMs();
      if (
        networkUtcMs !== null &&
        Math.abs(networkUtcMs - Date.now()) > 20_000 &&
        verifyTotpCode(plainSecret, input.code, networkUtcMs)
      ) {
        this.logger.warn(
          `Jam OS server selisih ${Math.round((Date.now() - networkUtcMs) / 1000)} dtk dari UTC jaringan; verifikasi MFA TOTP berhasil menggunakan waktu UTC jaringan.`,
        );
        totpValid = true;
      }
    }

    if (!totpValid) {
      await this.auditService.record({
        actorId: String(staff._id),
        actorType: 'STAFF',
        actorRoles: staff.roles,
        action: 'STAFF_MFA_VERIFY',
        resourceType: 'staff_user',
        resourceId: String(staff._id),
        outcome: 'DENIED',
        reason: 'Kode TOTP tidak valid',
        requestId,
      });
      throw new UnauthorizedException({
        code: 'INVALID_MFA_CODE',
        message: 'Kode autentikasi MFA 6 digit tidak sesuai',
      });
    }

    staff.mfaEnabled = true;
    staff.lastActivityAt = new Date();
    await staff.save();

    const accessToken = await this.jwtService.signAsync(
      {
        sub: String(staff._id),
        email: staff.email,
        roles: staff.roles,
        sv: staff.sessionVersion,
        mfa: true,
      },
      {
        secret: this.config.jwtStaffSecret,
        audience: 'smart-sedekah-staff',
        expiresIn: this.config.staffAccessTtlSeconds,
      },
    );

    await this.auditService.record({
      actorId: String(staff._id),
      actorType: 'STAFF',
      actorRoles: staff.roles,
      action: 'STAFF_LOGIN_SUCCESS',
      resourceType: 'staff_user',
      resourceId: String(staff._id),
      outcome: 'SUCCESS',
      requestId,
    });

    return {
      staff: this.toStaffProfile(staff),
      accessToken,
      expiresInSeconds: this.config.staffAccessTtlSeconds,
    };
  }

  async getStaffProfile(staffId: string): Promise<StaffProfileDto> {
    const staff = await this.staffModel.findById(staffId);
    if (!staff) {
      throw new UnauthorizedException({
        code: 'STAFF_NOT_FOUND',
        message: 'Akun staf tidak ditemukan',
      });
    }
    return this.toStaffProfile(staff);
  }

  private async fetchNetworkUtcMs(): Promise<number | null> {
    try {
      const res = await fetch('https://cloudflare.com/cdn-cgi/trace', {
        method: 'HEAD',
        signal: AbortSignal.timeout(3_000),
      });
      const dateHeader = res.headers.get('date');
      if (!dateHeader) return null;
      const ms = Date.parse(dateHeader);
      return Number.isFinite(ms) ? ms : null;
    } catch {
      return null;
    }
  }
}
