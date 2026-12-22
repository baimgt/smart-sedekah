import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  hasStaffPermission,
  type StaffPermission,
  type StaffRole,
} from '@smart-sedekah/shared';
import { AuditService } from '../audit/audit.service';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { STAFF_PERMISSION_METADATA_KEY } from './require-staff-permission.decorator';

@Injectable()
export class StaffPermissionGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly auditService: AuditService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const requiredPermission =
      this.reflector.getAllAndOverride<StaffPermission | undefined>(
        STAFF_PERMISSION_METADATA_KEY,
        [context.getHandler(), context.getClass()],
      );

    if (!requiredPermission) {
      return true;
    }

    const req = context.switchToHttp().getRequest<RequestWithMeta>();
    const staff = req.staffPrincipal;
    if (!staff) {
      throw new ForbiddenException({
        code: 'STAFF_CONTEXT_MISSING',
        message: 'Akses ditolak',
      });
    }

    const allowed = hasStaffPermission(
      staff.roles as StaffRole[],
      requiredPermission,
    );
    if (!allowed) {
      await this.auditService.record({
        actorId: staff.id,
        actorType: 'STAFF',
        actorRoles: staff.roles,
        action: 'STAFF_PERMISSION_DENIED',
        resourceType: requiredPermission,
        resourceId: req.path,
        outcome: 'DENIED',
        reason: `Peran staf [${staff.roles.join(', ')}] tidak memiliki izin ${requiredPermission}`,
        requestId: req.requestId,
      });
      throw new ForbiddenException({
        code: 'INSUFFICIENT_STAFF_PERMISSION',
        message: `Akses ditolak: izin ${requiredPermission} tidak tersedia untuk peran Anda`,
      });
    }

    return true;
  }
}
