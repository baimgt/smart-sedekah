import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  createAbuseReportSchema,
  createUsageReportSchema,
  type CreateAbuseReportInput,
  type CreateUsageReportInput,
} from '@smart-sedekah/shared';
import { UserAuthGuard } from '../auth/user-auth.guard';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ReportsService } from './reports.service';

@ApiTags('U08 & A02a - Transparansi, Laporan Penggunaan & Laporan Penyalahgunaan')
@Controller()
export class PublicReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('campaigns/:idOrSlug/transparency')
  @ApiOperation({
    summary:
      'Lihat dana tersalurkan dan pembaruan penggunaan dana publik yang telah disetujui (bebas nomor rekening & bukti privat)',
  })
  getTransparency(@Param('idOrSlug') idOrSlug: string) {
    return this.reportsService.getPublicTransparency(idOrSlug);
  }

  @Post('campaigns/:idOrSlug/abuse-reports')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Laporkan dugaan penyalahgunaan kampanye; pelapor menerima ID kasus unik (A02a)',
  })
  submitAbuseReport(
    @Param('idOrSlug') idOrSlug: string,
    @Body(new ZodValidationPipe(createAbuseReportSchema))
    body: CreateAbuseReportInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.reportsService.submitAbuseReport({
      idOrSlug,
      reporterId: req.userPrincipal?.id || null,
      input: body,
      requestId: req.requestId,
    });
  }

  @Post('campaigns/:id/usage-reports')
  @UseGuards(UserAuthGuard)
  @ApiBearerAuth('user-bearer')
  @ApiOperation({
    summary: 'Penggalang membuat laporan penggunaan dana (U08)',
  })
  createUsageReport(
    @Param('id') campaignId: string,
    @Body(new ZodValidationPipe(createUsageReportSchema))
    body: CreateUsageReportInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.reportsService.createUsageReport(
      campaignId,
      req.userPrincipal!.id,
      body,
      req.requestId,
    );
  }

  @Get('campaigns/mine/:id/usage-reports')
  @UseGuards(UserAuthGuard)
  @ApiBearerAuth('user-bearer')
  @ApiOperation({
    summary: 'Daftar laporan penggunaan dana milik pemilik kampanye',
  })
  listOwnerUsageReports(
    @Param('id') campaignId: string,
    @Req() req: RequestWithMeta,
  ) {
    return this.reportsService.listOwnerUsageReports(
      campaignId,
      req.userPrincipal!.id,
    );
  }

  @Post('usage-reports/:reportId/proof')
  @HttpCode(HttpStatus.OK)
  @UseGuards(UserAuthGuard)
  @ApiBearerAuth('user-bearer')
  @ApiOperation({
    summary:
      'Unggah bukti privat atau foto publik tersamarkan untuk laporan penggunaan dana (maks 5 MB)',
  })
  uploadUsageProof(
    @Param('reportId') reportId: string,
    @Query('visibility') visibility: string | undefined,
    @Query('fileName') fileName: string | undefined,
    @Req() req: RequestWithMeta,
  ) {
    const rawBody = req.body;
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      throw new BadRequestException({
        code: 'FILE_EMPTY',
        message: 'Isi biner berkas wajib dikirim',
      });
    }
    const contentType =
      req.header('content-type')?.split(';')[0]?.trim() ||
      'application/octet-stream';
    const vis = visibility === 'PUBLIC_PHOTO' ? 'PUBLIC_PHOTO' : 'PRIVATE';
    const inferredExt =
      contentType === 'application/pdf'
        ? '.pdf'
        : contentType === 'image/png'
          ? '.png'
          : '.jpg';
    return this.reportsService.uploadUsageReportMedia({
      reportId,
      ownerId: req.userPrincipal!.id,
      visibility: vis,
      fileName: fileName || `bukti-penggunaan${inferredExt}`,
      mimeType: contentType,
      buffer: rawBody,
      requestId: req.requestId,
    });
  }

  @Post('usage-reports/:reportId/submit')
  @HttpCode(HttpStatus.OK)
  @UseGuards(UserAuthGuard)
  @ApiBearerAuth('user-bearer')
  @ApiOperation({
    summary:
      'Kirim laporan penggunaan dana untuk tinjauan Admin (mewajibkan minimal 1 bukti privat CLEAN)',
  })
  submitUsageReport(
    @Param('reportId') reportId: string,
    @Req() req: RequestWithMeta,
  ) {
    return this.reportsService.submitUsageReportForReview(
      reportId,
      req.userPrincipal!.id,
      req.requestId,
    );
  }
}
