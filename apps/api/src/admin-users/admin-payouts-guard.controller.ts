import {
  Controller,
  Get,
  NotImplementedException,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequireStaffPermission } from '../admin-auth/require-staff-permission.decorator';
import { StaffAuthGuard } from '../admin-auth/staff-auth.guard';
import { StaffPermissionGuard } from '../admin-auth/staff-permission.guard';

/**
 * Kontrak awal rute pencairan (A04, jadwal penuh Sprint 4) dengan guard SoD aktif sejak Sprint 1
 * agar pengujian membuktikan bahwa token pengguna umum, VERIFIER, dan ADMIN tidak memiliki hak pencairan.
 */
@ApiTags('A04 - Pencairan (Guard SoD Sprint 1 · Implementasi Sprint 4)')
@ApiBearerAuth('staff-bearer')
@Controller('admin/payouts')
@UseGuards(StaffAuthGuard, StaffPermissionGuard)
export class AdminPayoutsGuardController {
  @Get()
  @RequireStaffPermission('payouts:read')
  @ApiOperation({ summary: 'Daftar pencairan (khusus Keuangan)' })
  listPayouts() {
    throw new NotImplementedException({
      code: 'SPRINT_4_PENDING',
      message: 'Modul pencairan dana (A04) dijadwalkan pada Sprint 4.',
    });
  }

  @Post()
  @RequireStaffPermission('payouts:create')
  @ApiOperation({ summary: 'Buat permintaan pencairan (khusus FINANCE_MAKER)' })
  createPayout() {
    throw new NotImplementedException({
      code: 'SPRINT_4_PENDING',
      message: 'Pembuatan permintaan pencairan (A04) dijadwalkan pada Sprint 4.',
    });
  }

  @Post(':id/approve')
  @RequireStaffPermission('payouts:approve')
  @ApiOperation({ summary: 'Setujui pencairan (khusus FINANCE_APPROVER berbeda)' })
  approvePayout() {
    throw new NotImplementedException({
      code: 'SPRINT_4_PENDING',
      message: 'Persetujuan pencairan (A04) dijadwalkan pada Sprint 4.',
    });
  }
}
