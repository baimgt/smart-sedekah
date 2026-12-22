import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import { AuditService } from '../audit/audit.service';
import { STAFF_ACCESS_COOKIE, USER_ACCESS_COOKIE } from '../common/csrf.guard';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { StaffUser, StaffUserDocument } from '../database/schemas';

export interface StaffJwtPayload {
  sub: string;
  email: string;
  roles: string[];
  sv: number;
  mfa: boolean;
  aud: 'smart-sedekah-staff';
}

@Injectable()
export class StaffAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly auditService: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @InjectModel(StaffUser.name)
    private readonly staffModel: Model<StaffUserDocument>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestWithMeta>();
    const token = this.extractToken(req);

    if (!token) {
      await this.auditService.record({
        actorId: null,
        actorType: 'SYSTEM',
        action: 'STAFF_API_ACCESS',
        resourceType: 'admin_api',
        resourceId: req.path,
        outcome: 'DENIED',
        reason: 'Token autentikasi staf tidak disertakan',
        requestId: req.requestId,
      });
      throw new UnauthorizedException({
        code: 'STAFF_AUTH_REQUIRED',
        message: 'Autentikasi staf diperlukan',
      });
    }

    let payload: StaffJwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<StaffJwtPayload>(token, {
        secret: this.config.jwtStaffSecret,
        audience: 'smart-sedekah-staff',
      });
    } catch {
      // Deteksi secara eksplisit apakah token pengguna umum digunakan pada API staf (PRD A05)
      const userPayload = await this.tryDecodeUserToken(token);
      if (userPayload) {
        await this.auditService.record({
          actorId: userPayload.sub,
          actorType: 'USER',
          actorRoles: userPayload.roles ?? [],
          action: 'STAFF_API_ACCESS',
          resourceType: 'admin_api',
          resourceId: req.path,
          outcome: 'DENIED',
          reason: 'Token pengguna umum ditolak pada API staf',
          requestId: req.requestId,
        });
        throw new ForbiddenException({
          code: 'USER_TOKEN_FORBIDDEN_ON_STAFF_API',
          message: 'Akses ditolak: token pengguna umum tidak berlaku pada API staf',
        });
      }

      await this.auditService.record({
        actorId: null,
        actorType: 'SYSTEM',
        action: 'STAFF_API_ACCESS',
        resourceType: 'admin_api',
        resourceId: req.path,
        outcome: 'DENIED',
        reason: 'Token staf tidak valid atau kedaluwarsa',
        requestId: req.requestId,
      });
      throw new UnauthorizedException({
        code: 'STAFF_TOKEN_INVALID',
        message: 'Sesi staf tidak valid atau telah berakhir',
      });
    }

    if (!payload.mfa) {
      await this.auditService.record({
        actorId: payload.sub,
        actorType: 'STAFF',
        actorRoles: payload.roles,
        action: 'STAFF_API_ACCESS',
        resourceType: 'admin_api',
        resourceId: req.path,
        outcome: 'DENIED',
        reason: 'Verifikasi MFA staf belum selesai',
        requestId: req.requestId,
      });
      throw new UnauthorizedException({
        code: 'STAFF_MFA_REQUIRED',
        message: 'Verifikasi MFA diperlukan',
      });
    }

    const staff = await this.staffModel.findById(payload.sub);
    if (!staff || staff.status !== 'ACTIVE' || !staff.mfaEnabled) {
      await this.auditService.record({
        actorId: payload.sub,
        actorType: 'STAFF',
        actorRoles: payload.roles,
        action: 'STAFF_API_ACCESS',
        resourceType: 'admin_api',
        resourceId: req.path,
        outcome: 'DENIED',
        reason: 'Akun staf tidak aktif atau MFA nonaktif',
        requestId: req.requestId,
      });
      throw new UnauthorizedException({
        code: 'STAFF_ACCOUNT_INACTIVE',
        message: 'Akun staf tidak aktif',
      });
    }

    if (staff.sessionVersion !== payload.sv) {
      await this.auditService.record({
        actorId: String(staff._id),
        actorType: 'STAFF',
        actorRoles: staff.roles,
        action: 'STAFF_API_ACCESS',
        resourceType: 'admin_api',
        resourceId: req.path,
        outcome: 'DENIED',
        reason: 'Sesi staf telah dicabut atau hak peran diperbarui',
        requestId: req.requestId,
      });
      throw new UnauthorizedException({
        code: 'STAFF_SESSION_REVOKED',
        message: 'Sesi staf telah dicabut. Silakan masuk kembali dengan MFA.',
      });
    }

    // Batas waktu diam 15 menit pada sisi server (PRD Bagian 7)
    const now = Date.now();
    const idleMs = now - new Date(staff.lastActivityAt).getTime();
    if (idleMs > this.config.staffIdleTimeoutSeconds * 1000) {
      await this.auditService.record({
        actorId: String(staff._id),
        actorType: 'STAFF',
        actorRoles: staff.roles,
        action: 'STAFF_SESSION_IDLE_EXPIRED',
        resourceType: 'admin_api',
        resourceId: req.path,
        outcome: 'DENIED',
        reason: 'Sesi staf diam melebihi 15 menit',
        requestId: req.requestId,
      });
      throw new UnauthorizedException({
        code: 'STAFF_IDLE_TIMEOUT',
        message: 'Sesi staf berakhir karena tidak ada aktivitas selama 15 menit',
      });
    }

    await this.staffModel.updateOne(
      { _id: staff._id },
      { $set: { lastActivityAt: new Date(now) } },
    );

    req.staffPrincipal = {
      id: String(staff._id),
      email: staff.email,
      displayName: staff.displayName,
      roles: staff.roles,
      sessionVersion: staff.sessionVersion,
    };

    return true;
  }

  private extractToken(req: RequestWithMeta): string | null {
    const authHeader = req.header('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }
    const cookies = (req.cookies || {}) as Record<string, string | undefined>;
    return cookies[STAFF_ACCESS_COOKIE] || cookies[USER_ACCESS_COOKIE] || null;
  }

  private async tryDecodeUserToken(
    token: string,
  ): Promise<{ sub: string; roles?: string[] } | null> {
    try {
      return await this.jwtService.verifyAsync<{ sub: string; roles?: string[] }>(
        token,
        {
          secret: this.config.jwtUserSecret,
          audience: 'smart-sedekah-user',
        },
      );
    } catch {
      return null;
    }
  }
}
