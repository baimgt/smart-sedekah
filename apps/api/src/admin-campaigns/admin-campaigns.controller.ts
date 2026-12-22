import {
  BadRequestException,
  Body,
  Controller,
  Delete,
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
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import {
  adminCampaignDecisionSchema,
  verifierRecommendationSchema,
  type AdminCampaignDecisionInput,
  type VerifierRecommendationInput,
} from '@smart-sedekah/shared';
import { RequireStaffPermission } from '../admin-auth/require-staff-permission.decorator';
import { StaffAuthGuard } from '../admin-auth/staff-auth.guard';
import { StaffPermissionGuard } from '../admin-auth/staff-permission.guard';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminCampaignsService } from './admin-campaigns.service';

@ApiTags('A01 & A02 - Antrean Verifikasi, Pratinjau Privat & Keputusan Publikasi')
@ApiBearerAuth('staff-bearer')
@Controller('admin')
@UseGuards(StaffAuthGuard, StaffPermissionGuard)
export class AdminCampaignsController {
  constructor(
    private readonly adminCampaignsService: AdminCampaignsService,
  ) {}

  @Get('campaigns/queue')
  @RequireStaffPermission('queue:read')
  @ApiOperation({
    summary:
      'Antrean verifikasi kampanye (filter status, kategori, umur pengajuan, petugas, dan pencarian ID)',
  })
  listQueue(
    @Query('status') status?: string,
    @Query('category') category?: string,
    @Query('assignedVerifierId') assignedVerifierId?: string,
    @Query('unassigned') unassigned?: string,
    @Query('minAgeHours') minAgeHours?: string,
    @Query('maxAgeHours') maxAgeHours?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminCampaignsService.listQueue({
      status,
      category,
      assignedVerifierId,
      unassigned: unassigned === 'true',
      minAgeHours:
        minAgeHours !== undefined ? Number.parseFloat(minAgeHours) : undefined,
      maxAgeHours:
        maxAgeHours !== undefined ? Number.parseFloat(maxAgeHours) : undefined,
      q,
      page: page ? Number.parseInt(page, 10) : 1,
      limit: limit ? Number.parseInt(limit, 10) : 20,
    });
  }

  @Get('campaigns/:id')
  @RequireStaffPermission('queue:read')
  @ApiOperation({
    summary:
      'Detail kampanye operasional lengkap dengan seluruh versi, dokumen, dan catatan publik/internal',
  })
  getCampaignDetail(@Param('id') id: string) {
    return this.adminCampaignsService.getCampaignDetail(id);
  }

  @Post('campaigns/:id/claim')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('queue:claim')
  @ApiOperation({ summary: 'Ambil tugas verifikasi kampanye (Verifikator)' })
  claimTask(@Param('id') id: string, @Req() req: RequestWithMeta) {
    return this.adminCampaignsService.claimTask(
      id,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Post('documents/:id/preview-token')
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @RequireStaffPermission('documents:preview')
  @ApiOperation({
    summary:
      'Terbitkan token pratinjau dokumen privat berumur maksimal 60 detik (tercatat di audit_logs)',
  })
  issuePreviewToken(@Param('id') id: string, @Req() req: RequestWithMeta) {
    return this.adminCampaignsService.issueDocumentPreviewToken(
      id,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Get('documents/:id/preview')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @RequireStaffPermission('documents:preview')
  @ApiOperation({
    summary:
      'Pratinjau dokumen privat ber-watermark dengan Cache-Control: private, no-store',
  })
  async renderPreview(
    @Param('id') id: string,
    @Query('token') token: string,
    @Req() req: RequestWithMeta,
    @Res() res: Response,
  ) {
    const result =
      await this.adminCampaignsService.renderWatermarkedDocumentPreview({
        documentId: id,
        token,
        actor: req.staffPrincipal!,
        requestId: req.requestId,
      });

    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Watermark-Text', result.watermarkText);
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'",
    );
    res.send(result.buffer);
  }

  @Post('campaigns/:id/recommendation')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('verification:recommend')
  @ApiOperation({
    summary:
      'Catat pemeriksaan per berkas, konfirmasi penerbit surat, dan rekomendasi Verifikator (A01)',
  })
  submitRecommendation(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(verifierRecommendationSchema))
    body: VerifierRecommendationInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.adminCampaignsService.submitVerifierRecommendation(
      id,
      body,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Post('campaigns/:id/decision')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('campaigns:decide')
  @ApiOperation({
    summary:
      'Keputusan publikasi Admin (setujui/minta revisi/tolak) dengan kontrol versi optimistik 409 (A02)',
  })
  decideCampaign(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(adminCampaignDecisionSchema))
    body: AdminCampaignDecisionInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.adminCampaignsService.decideCampaign(
      id,
      body,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Post('campaigns/:id/photos')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('campaigns:decide')
  @ApiOperation({
    summary:
      'Unggah foto publik kampanye langsung ke Cloudinary (JPEG/PNG maks. 5 MB, EXIF dibersihkan)',
  })
  uploadCampaignPhoto(
    @Param('id') id: string,
    @Query('fileName') fileName: string | undefined,
    @Req() req: RequestWithMeta,
  ) {
    const rawBody = req.body;
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      throw new BadRequestException({
        code: 'FILE_EMPTY',
        message: 'Isi biner gambar JPEG/PNG wajib dikirim pada badan permintaan',
      });
    }
    const contentType = String(req.headers['content-type'] || '')
      .split(';')[0]
      .trim()
      .toLowerCase();

    return this.adminCampaignsService.uploadCampaignPublicPhoto({
      campaignId: id,
      fileName: fileName || 'cover.jpg',
      mimeType: contentType || 'image/jpeg',
      buffer: rawBody,
      actor: req.staffPrincipal!,
      requestId: req.requestId,
    });
  }

  @Delete('campaigns/:id/photos')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('campaigns:decide')
  @ApiOperation({
    summary: 'Hapus foto publik kampanye (juga menghapus aset di Cloudinary)',
  })
  deleteCampaignPhoto(
    @Param('id') id: string,
    @Body() body: { url?: string },
    @Req() req: RequestWithMeta,
  ) {
    return this.adminCampaignsService.deleteCampaignPublicPhoto({
      campaignId: id,
      photoUrl: body?.url || '',
      actor: req.staffPrincipal!,
      requestId: req.requestId,
    });
  }
}
