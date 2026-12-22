import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Model } from 'mongoose';
import {
  READINESS_GATE_KEYS,
  recordClientAnalyticsSchema,
  updateKillSwitchSchema,
  updateReadinessGateSchema,
  type PendingOrderSyncResultDto,
  type ReadinessGateKey,
  type RecordClientAnalyticsInput,
  type UpdateKillSwitchInput,
  type UpdateReadinessGateInput,
} from '@smart-sedekah/shared';
import { RequireStaffPermission } from '../admin-auth/require-staff-permission.decorator';
import { StaffAuthGuard } from '../admin-auth/staff-auth.guard';
import { StaffPermissionGuard } from '../admin-auth/staff-permission.guard';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Donation, DonationDocument } from '../database/schemas';
import { DonationsService } from '../donations/donations.service';
import { AnalyticsService } from './analytics.service';
import { SystemControlsService } from './system-controls.service';

@ApiTags('Sprint 5 - Kill Switch, Analitik Non-PII, KPI & Kesiapan Pilot')
@Controller()
export class SystemController {
  constructor(
    private readonly controlsService: SystemControlsService,
    private readonly analyticsService: AnalyticsService,
    private readonly donationsService: DonationsService,
    @InjectModel(Donation.name)
    private readonly donationModel: Model<DonationDocument>,
  ) {}

  @Post('analytics/events')
  @HttpCode(HttpStatus.ACCEPTED)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Catat peristiwa analitik klien non-PII (campaign_view, donate_start, checkout_open); menolak event uang/server',
  })
  recordClientEvent(
    @Body(new ZodValidationPipe(recordClientAnalyticsSchema))
    body: RecordClientAnalyticsInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.analyticsService.recordClientEvent({
      input: body,
      userId: req.userPrincipal?.id || null,
    });
  }

  @Get('admin/system/controls')
  @UseGuards(StaffAuthGuard, StaffPermissionGuard)
  @ApiBearerAuth('staff-bearer')
  @RequireStaffPermission('system:read')
  @ApiOperation({
    summary:
      'Status tombol penghentian terpisah untuk pesanan, publikasi, dan pencairan (webhook tetap berjalan)',
  })
  getControls() {
    return this.controlsService.getControls();
  }

  @Put('admin/system/controls')
  @UseGuards(StaffAuthGuard, StaffPermissionGuard)
  @ApiBearerAuth('staff-bearer')
  @RequireStaffPermission('system:controls')
  @ApiOperation({
    summary:
      'Aktifkan atau nonaktifkan kill switch terpisah (wajib alasan; tercatat di audit_logs)',
  })
  updateControl(
    @Body(new ZodValidationPipe(updateKillSwitchSchema))
    body: UpdateKillSwitchInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.controlsService.updateKillSwitch(
      body,
      { id: req.staffPrincipal!.id, roles: req.staffPrincipal!.roles },
      req.requestId,
    );
  }

  @Get('admin/system/readiness')
  @UseGuards(StaffAuthGuard, StaffPermissionGuard)
  @ApiBearerAuth('staff-bearer')
  @RequireStaffPermission('system:read')
  @ApiOperation({
    summary: 'Daftar 4 keputusan wajib PRD 7.1 sebelum menerima dana publik',
  })
  getReadiness() {
    return this.controlsService.getReadinessSummary();
  }

  @Put('admin/system/readiness/:key')
  @UseGuards(StaffAuthGuard, StaffPermissionGuard)
  @ApiBearerAuth('staff-bearer')
  @RequireStaffPermission('system:controls')
  @ApiOperation({
    summary:
      'Catat status & bukti keputusan wajib PRD 7.1 (LEGAL_PUB, PRIVACY_PDP, FINANCE_MERCHANT, OPS_QA_DRILLS)',
  })
  updateReadiness(
    @Param('key') key: ReadinessGateKey,
    @Body(new ZodValidationPipe(updateReadinessGateSchema))
    body: UpdateReadinessGateInput,
    @Req() req: RequestWithMeta,
  ) {
    if (!READINESS_GATE_KEYS.includes(key)) {
      throw new BadRequestException({
        code: 'INVALID_READINESS_GATE',
        message: `Kunci keputusan kesiapan tidak valid. Pilihan: ${READINESS_GATE_KEYS.join(', ')}`,
      });
    }
    return this.controlsService.updateReadinessGate(
      key,
      body,
      { id: req.staffPrincipal!.id, roles: req.staffPrincipal!.roles },
      req.requestId,
    );
  }

  @Get('admin/analytics/kpis')
  @UseGuards(StaffAuthGuard, StaffPermissionGuard)
  @ApiBearerAuth('staff-bearer')
  @RequireStaffPermission('reports:read')
  @ApiOperation({
    summary: 'Laporan 6 KPI PRD Bagian 8 beserta ukuran sampel dan rincian platform',
  })
  getKpis() {
    return this.analyticsService.computeKpiReport();
  }

  @Post('admin/system/sync-pending-orders')
  @HttpCode(HttpStatus.OK)
  @UseGuards(StaffAuthGuard, StaffPermissionGuard)
  @ApiBearerAuth('staff-bearer')
  @RequireStaffPermission('transactions:reconcile')
  @ApiOperation({
    summary:
      'Sinkronisasi berkala pesanan tertunda (PENDING) ke status resmi Midtrans (PRD 7.1: tiap 5 menit)',
  })
  async syncPendingOrders(
    @Req() req: RequestWithMeta,
  ): Promise<PendingOrderSyncResultDto> {
    const pending = await this.donationModel
      .find({ status: 'PENDING' })
      .sort({ createdAt: 1 })
      .limit(50)
      .select('orderId')
      .lean();

    let settledCount = 0;
    let expiredCount = 0;
    let underReviewCount = 0;

    for (const item of pending) {
      const status = await this.donationsService.reconcileOrderFromProvider(
        item.orderId,
        'ADMIN_RECHECK',
        req.requestId,
      );
      if (status === 'SETTLEMENT') settledCount += 1;
      if (status === 'EXPIRE' || status === 'CANCEL' || status === 'DENY') {
        expiredCount += 1;
      }
      if (status === 'UNDER_REVIEW') underReviewCount += 1;
    }

    return {
      checkedCount: pending.length,
      settledCount,
      expiredCount,
      underReviewCount,
      syncedAt: new Date().toISOString(),
    };
  }
}
