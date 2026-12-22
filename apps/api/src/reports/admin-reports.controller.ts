import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  pauseCampaignSchema,
  resumeCampaignSchema,
  reviewUsageReportSchema,
  updateAbuseReportSchema,
  type CampaignCategory,
  type PauseCampaignInput,
  type ResumeCampaignInput,
  type ReviewUsageReportInput,
  type UpdateAbuseReportInput,
} from '@smart-sedekah/shared';
import { RequireStaffPermission } from '../admin-auth/require-staff-permission.decorator';
import { StaffAuthGuard } from '../admin-auth/staff-auth.guard';
import { StaffPermissionGuard } from '../admin-auth/staff-permission.guard';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ReportsService } from './reports.service';

@ApiTags('A02a & A06 - Kasus Penyalahgunaan, Jeda Kampanye, Tinjauan Laporan & Grafik')
@ApiBearerAuth('staff-bearer')
@Controller('admin')
@UseGuards(StaffAuthGuard, StaffPermissionGuard)
export class AdminReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('abuse-reports')
  @RequireStaffPermission('reports:read')
  @ApiOperation({ summary: 'Daftar laporan dugaan penyalahgunaan (A02a)' })
  listAbuseReports(
    @Query('status') status?: string,
    @Query('q') q?: string,
  ) {
    return this.reportsService.listAbuseReports({ status, q });
  }

  @Post('abuse-reports/:id/update')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('campaigns:pause')
  @ApiOperation({ summary: 'Perbarui status dan tindak lanjut kasus penyalahgunaan' })
  updateAbuseReport(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateAbuseReportSchema))
    body: UpdateAbuseReportInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.reportsService.updateAbuseReport(
      id,
      body,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Post('campaigns/:id/pause')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('campaigns:pause')
  @ApiOperation({
    summary:
      'Jeda kampanye aktif (hentikan donasi baru & pencairan, simpan alasan, beri tahu penggalang)',
  })
  pauseCampaign(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(pauseCampaignSchema)) body: PauseCampaignInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.reportsService.pauseCampaign(
      id,
      body,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Post('campaigns/:id/resume')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('campaigns:pause')
  @ApiOperation({
    summary: 'Pulihkan kampanye yang dijeda melalui keputusan tercatat',
  })
  resumeCampaign(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(resumeCampaignSchema))
    body: ResumeCampaignInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.reportsService.resumeCampaign(
      id,
      body,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Get('usage-reports')
  @RequireStaffPermission('reports:read')
  @ApiOperation({ summary: 'Daftar laporan penggunaan dana untuk tinjauan publik (A06/U08)' })
  listUsageReports(
    @Query('status') status?: string,
    @Query('campaignId') campaignId?: string,
  ) {
    return this.reportsService.listAdminUsageReports({ status, campaignId });
  }

  @Get('usage-reports/:id/proofs/:docId')
  @RequireStaffPermission('reports:approve_public')
  @ApiOperation({
    summary:
      'Pratinjau bukti privat laporan penggunaan dana ber-watermark (Admin)',
  })
  async previewUsageProof(
    @Param('id') id: string,
    @Param('docId') docId: string,
    @Req() req: RequestWithMeta,
    @Res() res: Response,
  ) {
    const result = await this.reportsService.renderUsageReportProofPreview(
      id,
      docId,
      req.staffPrincipal!,
      req.requestId,
    );
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Watermark-Text', result.watermarkText);
    res.send(result.buffer);
  }

  @Post('usage-reports/:id/review')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('reports:approve_public')
  @ApiOperation({
    summary:
      'Setujui (cek total <= dana tersalurkan & terbitkan ringkasan publik saja) atau tolak laporan penggunaan',
  })
  reviewUsageReport(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(reviewUsageReportSchema))
    body: ReviewUsageReportInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.reportsService.reviewUsageReport(
      id,
      body,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Get('reports/summary')
  @RequireStaffPermission('reports:read')
  @ApiOperation({
    summary:
      'Ringkasan kartu & grafik harian (filter tanggal & kategori; nol jika tidak ada transaksi)',
  })
  getSummary(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('category') category?: CampaignCategory,
  ) {
    return this.reportsService.getReportsSummary({ from, to, category });
  }

  @Get('reports/breakdown')
  @RequireStaffPermission('reports:read')
  @ApiOperation({
    summary: 'Uraian per transaksi untuk mencocokkan kartu & grafik A06',
  })
  getBreakdown(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('category') category?: CampaignCategory,
    @Query('type') type: 'donations' | 'refunds' | 'fees' | 'payouts' = 'donations',
  ) {
    const validType = ['donations', 'refunds', 'fees', 'payouts'].includes(type)
      ? type
      : 'donations';
    return this.reportsService.getReportsBreakdown({
      from,
      to,
      category,
      type: validType,
    });
  }
}
