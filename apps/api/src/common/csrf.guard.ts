import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import * as crypto from 'node:crypto';
import type { RequestWithMeta } from './request-id.middleware';

export const CSRF_COOKIE_NAME = 'ss_csrf';
export const USER_ACCESS_COOKIE = 'ss_user_access';
export const USER_REFRESH_COOKIE = 'ss_user_refresh';
export const STAFF_ACCESS_COOKIE = 'ss_staff_access';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Proteksi CSRF pola double-submit cookie untuk permintaan web berbasis cookie.
 * Klien mobile/API yang menggunakan header Authorization tanpa cookie sesi tetap dapat berjalan.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<RequestWithMeta>();
    if (SAFE_METHODS.has(req.method.toUpperCase())) {
      return true;
    }

    // Permintaan berbasis Bearer token (mobile / API) kebal terhadap CSRF berbasis cookie
    // karena browser tidak dapat menyisipkan header Authorization lintas situs.
    // Guard autentikasi juga memprioritaskan Authorization: Bearer di atas cookie sesi.
    const authHeader = req.header('authorization');
    if (authHeader && authHeader.startsWith('Bearer ') && authHeader.slice(7).trim()) {
      return true;
    }

    // Aplikasi mobile native (React Native / OkHttp) mengirim X-Client-Platform: mobile
    // tanpa header Origin browser (tidak dapat dipalsukan dari form/CSRF lintas situs).
    // Melindungi alur login/daftar/OTP mobile bila OkHttp masih menyimpan cookie lama.
    const isNativeMobile =
      req.header('x-client-platform')?.trim().toLowerCase() === 'mobile' &&
      !req.header('origin');
    if (isNativeMobile) {
      return true;
    }

    const cookies = (req.cookies || {}) as Record<string, string | undefined>;
    const hasSessionCookie = Boolean(
      cookies[USER_ACCESS_COOKIE] ||
        cookies[USER_REFRESH_COOKIE] ||
        cookies[STAFF_ACCESS_COOKIE],
    );

    if (!hasSessionCookie) {
      return true;
    }

    const cookieToken = cookies[CSRF_COOKIE_NAME];
    const headerToken = req.header('x-csrf-token');
    if (!cookieToken || !headerToken) {
      throw new ForbiddenException({
        code: 'CSRF_TOKEN_MISSING',
        message: 'Token CSRF diperlukan untuk permintaan berbasis sesi web',
      });
    }

    const a = Buffer.from(cookieToken, 'utf8');
    const b = Buffer.from(headerToken, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      throw new ForbiddenException({
        code: 'CSRF_TOKEN_INVALID',
        message: 'Token CSRF tidak cocok',
      });
    }

    return true;
  }
}
