import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  createCampaignDraftSchema,
  startCampaignRevisionSchema,
  submitCampaignSchema,
  updateCampaignDraftSchema,
  type CreateCampaignDraftInput,
  type StartCampaignRevisionInput,
  type SubmitCampaignInput,
  type UpdateCampaignDraftInput,
} from '@smart-sedekah/shared';
import { UserAuthGuard } from '../auth/user-auth.guard';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CampaignsService } from './campaigns.service';

@ApiTags('U06 & U07 - Pengajuan, Pelacakan & Katalog Publik Kampanye')
@Controller('campaigns')
export class CampaignsController {
  constructor(private readonly campaignsService: CampaignsService) {}

  @Get()
  @ApiOperation({
    summary:
      'Katalog kampanye publik (hanya versi ACTIVE dalam periode sah, tanpa dokumen privat)',
  })
  listPublic(
    @Query('q') q?: string,
    @Query('category') category?: string,
    @Query('cursor') cursor?: string,
    @Query('limit') limit?: string,
  ) {
    return this.campaignsService.listPublicCampaigns({
      q,
      category,
      cursor,
      limit: limit ? Number.parseInt(limit, 10) : 12,
    });
  }

  @Post()
  @UseGuards(UserAuthGuard)
  @ApiBearerAuth('user-bearer')
  @ApiOperation({ summary: 'Mulai draf kampanye baru (wajib email terverifikasi)' })
  createDraft(
    @Body(new ZodValidationPipe(createCampaignDraftSchema))
    body: CreateCampaignDraftInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.campaignsService.createDraft(
      req.userPrincipal!.id,
      body,
      req.requestId,
    );
  }

  @Get('mine')
  @UseGuards(UserAuthGuard)
  @ApiBearerAuth('user-bearer')
  @ApiOperation({ summary: 'Daftar seluruh kampanye milik penggalang yang masuk' })
  listMine(@Req() req: RequestWithMeta) {
    return this.campaignsService.listOwnerCampaigns(req.userPrincipal!.id);
  }

  @Get('mine/:id')
  @UseGuards(UserAuthGuard)
  @ApiBearerAuth('user-bearer')
  @ApiOperation({
    summary:
      'Detail kampanye milik penggalang beserta status berkas, riwayat versi, dan catatan publik (tanpa catatan internal)',
  })
  getMineDetail(@Param('id') id: string, @Req() req: RequestWithMeta) {
    return this.campaignsService.getOwnerCampaignDetail(
      id,
      req.userPrincipal!.id,
    );
  }

  @Get('mine/:id/preview')
  @UseGuards(UserAuthGuard)
  @ApiBearerAuth('user-bearer')
  @ApiOperation({
    summary: 'Pratinjau tampilan publik dari draf kampanye sebelum dikirim',
  })
  getMinePreview(@Param('id') id: string, @Req() req: RequestWithMeta) {
    return this.campaignsService.getOwnerPublicPreview(
      id,
      req.userPrincipal!.id,
    );
  }

  @Patch(':id')
  @UseGuards(UserAuthGuard)
  @ApiBearerAuth('user-bearer')
  @ApiOperation({ summary: 'Simpan otomatis draf kampanye lintas perangkat' })
  updateDraft(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateCampaignDraftSchema))
    body: UpdateCampaignDraftInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.campaignsService.updateDraft(id, req.userPrincipal!.id, body);
  }

  @Post(':id/submit')
  @HttpCode(HttpStatus.OK)
  @UseGuards(UserAuthGuard)
  @ApiBearerAuth('user-bearer')
  @ApiOperation({
    summary:
      'Kunci versi lengkap dan kirim kampanye untuk verifikasi (cek anggaran == target & 4 berkas wajib CLEAN)',
  })
  submitCampaign(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(submitCampaignSchema))
    _body: SubmitCampaignInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.campaignsService.submitCampaign(
      id,
      req.userPrincipal!.id,
      req.requestId,
    );
  }

  @Post(':id/revisions')
  @UseGuards(UserAuthGuard)
  @ApiBearerAuth('user-bearer')
  @ApiOperation({
    summary:
      'Buat versi revisi baru (vN+1) untuk status Perlu Revisi atau perubahan material kampanye Aktif',
  })
  startRevision(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(startCampaignRevisionSchema))
    body: StartCampaignRevisionInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.campaignsService.startRevision(
      id,
      req.userPrincipal!.id,
      body,
      req.requestId,
    );
  }

  @Get(':idOrSlug')
  @ApiOperation({
    summary:
      'Detail kampanye publik (404 untuk draf/belum aktif; bebas dokumen privat)',
  })
  getPublic(@Param('idOrSlug') idOrSlug: string) {
    return this.campaignsService.getPublicCampaign(idOrSlug);
  }
}
