import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createRoleChangeRequestSchema,
  decideRoleChangeRequestSchema,
  restoreUserSchema,
  suspendUserSchema,
  type AuditOutcome,
  type CreateRoleChangeRequestInput,
  type DecideRoleChangeRequestInput,
  type RestoreUserInput,
  type SuspendUserInput,
} from '@smart-sedekah/shared';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import { AuditService } from '../audit/audit.service';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { RequireStaffPermission } from '../admin-auth/require-staff-permission.decorator';
import { StaffAuthGuard } from '../admin-auth/staff-auth.guard';
import { StaffPermissionGuard } from '../admin-auth/staff-permission.guard';
import { AdminUsersService } from './admin-users.service';

@ApiTags('A05 - Pengguna, Peran Staf & Audit')
@ApiBearerAuth('staff-bearer')
@Controller('admin')
@UseGuards(StaffAuthGuard, StaffPermissionGuard)
export class AdminUsersController {
  constructor(
    private readonly adminUsersService: AdminUsersService,
    private readonly auditService: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get('users')
  @RequireStaffPermission('users:read')
  @ApiOperation({ summary: 'Cari akun donatur/penggalang berdasarkan ID, email, atau nama' })
  searchUsers(
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminUsersService.searchUsers({
      q,
      status,
      page: page ? Number.parseInt(page, 10) : 1,
      limit: limit ? Number.parseInt(limit, 10) : 20,
    });
  }

  @Get('users/:id')
  @RequireStaffPermission('users:read')
  @ApiOperation({ summary: 'Lihat detail akun pengguna berdasarkan ID' })
  getUser(@Param('id') id: string) {
    return this.adminUsersService.getUserById(id);
  }

  @Post('users/:id/suspend')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('users:suspend')
  @ApiOperation({ summary: 'Tangguhkan akun pengguna dengan alasan wajib & cabut sesi' })
  suspendUser(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(suspendUserSchema)) body: SuspendUserInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.adminUsersService.suspendUser(
      id,
      body,
      { id: req.staffPrincipal!.id, roles: req.staffPrincipal!.roles },
      req.requestId,
    );
  }

  @Post('users/:id/restore')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('users:suspend')
  @ApiOperation({ summary: 'Pulihkan akun pengguna dengan alasan tercatat' })
  restoreUser(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(restoreUserSchema)) body: RestoreUserInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.adminUsersService.restoreUser(
      id,
      body,
      { id: req.staffPrincipal!.id, roles: req.staffPrincipal!.roles },
      req.requestId,
    );
  }

  @Post('users/:id/revoke-sessions')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('users:revoke_sessions')
  @ApiOperation({ summary: 'Cabut seluruh sesi aktif pengguna' })
  revokeUserSessions(
    @Param('id') id: string,
    @Body() body: { reason?: string },
    @Req() req: RequestWithMeta,
  ) {
    return this.adminUsersService.revokeUserSessions(
      id,
      body?.reason,
      { id: req.staffPrincipal!.id, roles: req.staffPrincipal!.roles },
      req.requestId,
    );
  }

  @Get('staff')
  @RequireStaffPermission('staff:read')
  @ApiOperation({ summary: 'Daftar akun staf operasional & perannya' })
  listStaff() {
    return this.adminUsersService.listStaff(this.config.staffIdleTimeoutSeconds);
  }

  @Get('staff/role-requests')
  @RequireStaffPermission('staff:read')
  @ApiOperation({ summary: 'Daftar permintaan perubahan peran staf (dual-Admin)' })
  listRoleRequests() {
    return this.adminUsersService.listRoleChangeRequests();
  }

  @Post('staff/:id/role-requests')
  @RequireStaffPermission('staff:request_role_change')
  @ApiOperation({
    summary:
      'Ajukan perubahan peran staf (dilarang mengubah peran sendiri; menunggu Admin kedua)',
  })
  createRoleRequest(
    @Param('id') targetStaffId: string,
    @Body(new ZodValidationPipe(createRoleChangeRequestSchema))
    body: CreateRoleChangeRequestInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.adminUsersService.createRoleChangeRequest(
      targetStaffId,
      body,
      { id: req.staffPrincipal!.id, roles: req.staffPrincipal!.roles },
      req.requestId,
    );
  }

  @Post('staff/role-requests/:requestId/decide')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('staff:approve_role_change')
  @ApiOperation({
    summary:
      'Setujui atau tolak permintaan perubahan peran oleh Admin kedua yang berbeda (otomatis cabut sesi lama target)',
  })
  decideRoleRequest(
    @Param('requestId') requestIdParam: string,
    @Body(new ZodValidationPipe(decideRoleChangeRequestSchema))
    body: DecideRoleChangeRequestInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.adminUsersService.decideRoleChangeRequest(
      requestIdParam,
      body,
      { id: req.staffPrincipal!.id, roles: req.staffPrincipal!.roles },
      req.requestId,
    );
  }

  @Post('staff/:id/revoke-sessions')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('staff:revoke_sessions')
  @ApiOperation({ summary: 'Cabut sesi staf secara langsung' })
  revokeStaffSessions(
    @Param('id') targetStaffId: string,
    @Body() body: { reason?: string },
    @Req() req: RequestWithMeta,
  ) {
    return this.adminUsersService.revokeStaffSessions(
      targetStaffId,
      body?.reason,
      { id: req.staffPrincipal!.id, roles: req.staffPrincipal!.roles },
      req.requestId,
    );
  }

  @Get('audit-logs')
  @RequireStaffPermission('audit:read')
  @ApiOperation({ summary: 'Telusuri riwayat audit & percobaan akses yang ditolak' })
  queryAuditLogs(
    @Query('actorId') actorId?: string,
    @Query('action') action?: string,
    @Query('resourceType') resourceType?: string,
    @Query('resourceId') resourceId?: string,
    @Query('outcome') outcome?: AuditOutcome,
    @Query('requestId') requestId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.auditService.query({
      actorId,
      action,
      resourceType,
      resourceId,
      outcome,
      requestId,
      page: page ? Number.parseInt(page, 10) : 1,
      limit: limit ? Number.parseInt(limit, 10) : 25,
    });
  }
}
