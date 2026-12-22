import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import { USER_ACCESS_COOKIE } from '../common/csrf.guard';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { User, UserDocument } from '../database/schemas';

export interface UserJwtPayload {
  sub: string;
  email: string;
  roles: string[];
  sv: number;
  aud: 'smart-sedekah-user';
}

@Injectable()
export class UserAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestWithMeta>();
    const token = this.extractToken(req);
    if (!token) {
      throw new UnauthorizedException({
        code: 'USER_AUTH_REQUIRED',
        message: 'Silakan masuk terlebih dahulu',
      });
    }

    let payload: UserJwtPayload;
    try {
      payload = await this.jwtService.verifyAsync<UserJwtPayload>(token, {
        secret: this.config.jwtUserSecret,
        audience: 'smart-sedekah-user',
      });
    } catch {
      throw new UnauthorizedException({
        code: 'USER_TOKEN_INVALID',
        message: 'Sesi tidak valid atau telah berakhir',
      });
    }

    const user = await this.userModel.findById(payload.sub).lean();
    if (!user || user.status !== 'ACTIVE' || user.sessionVersion !== payload.sv) {
      throw new UnauthorizedException({
        code: 'USER_SESSION_REVOKED',
        message: 'Sesi Anda telah dicabut. Silakan masuk kembali.',
      });
    }

    req.userPrincipal = {
      id: String(user._id),
      email: user.email,
      roles: user.roles,
      sessionVersion: user.sessionVersion,
    };
    return true;
  }

  private extractToken(req: RequestWithMeta): string | null {
    const authHeader = req.header('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      return authHeader.slice(7).trim();
    }
    const cookies = (req.cookies || {}) as Record<string, string | undefined>;
    return cookies[USER_ACCESS_COOKIE] || null;
  }
}
