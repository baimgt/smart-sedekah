import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  createDonationSchema,
  type CreateDonationInput,
} from '@smart-sedekah/shared';
import { UserAuthGuard } from '../auth/user-auth.guard';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DonationsService } from './donations.service';

@ApiTags('U03, U04 & U05 - Donasi QRIS Merchant & Riwayat Bukti')
@ApiBearerAuth('user-bearer')
@Controller('donations')
@UseGuards(UserAuthGuard)
export class DonationsController {
  constructor(private readonly donationsService: DonationsService) {}

  @Post()
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      'Kunci idempotensi unik per maksud pembayaran untuk mencegah pesanan ganda (409 jika payload berbeda)',
  })
  @ApiOperation({
    summary:
      'Buat pesanan donasi idempoten & terbitkan kode QRIS dinamis Merchant (U03/U04)',
  })
  createDonation(
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Body(new ZodValidationPipe(createDonationSchema))
    body: CreateDonationInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.donationsService.createDonation({
      donorId: req.userPrincipal!.id,
      idempotencyKey,
      input: body,
      requestId: req.requestId,
    });
  }

  @Get('mine')
  @ApiOperation({
    summary: 'Daftar riwayat transaksi donasi pribadi dengan filter status (U05)',
  })
  listMine(
    @Req() req: RequestWithMeta,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.donationsService.listDonorDonations({
      donorId: req.userPrincipal!.id,
      status,
      page: page ? Number.parseInt(page, 10) : 1,
      limit: limit ? Number.parseInt(limit, 10) : 20,
    });
  }

  @Get('campaign/:campaignId/messages')
  @ApiOperation({
    summary:
      'Daftar doa/pesan donatur untuk pemilik kampanye (menyembunyikan nama/kontak jika anonim termasuk di respons API)',
  })
  listCampaignMessages(
    @Param('campaignId') campaignId: string,
    @Req() req: RequestWithMeta,
  ) {
    return this.donationsService.listCampaignerDonationMessages(
      campaignId,
      req.userPrincipal!.id,
    );
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Detail transaksi donasi pribadi (hanya melayani pemilik)',
  })
  getOne(@Param('id') id: string, @Req() req: RequestWithMeta) {
    return this.donationsService.getDonorDonationById(
      id,
      req.userPrincipal!.id,
    );
  }

  @Post(':id/check-status')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Periksa status mutasi QRIS dari server gateway tanpa membuat order baru (U04)',
  })
  checkStatus(@Param('id') id: string, @Req() req: RequestWithMeta) {
    return this.donationsService.checkStatusAsDonor(
      id,
      req.userPrincipal!.id,
      req.requestId,
    );
  }

  @Get(':id/qris.svg')
  @ApiOperation({
    summary:
      'Gambar QR Code dinamis (SVG) untuk pesanan QRIS Merchant (hanya melayani pemilik)',
  })
  async getQrisSvg(
    @Param('id') id: string,
    @Req() req: RequestWithMeta,
    @Res() res: Response,
  ) {
    const svg = await this.donationsService.getDonorQrisSvg(
      id,
      req.userPrincipal!.id,
    );
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(svg);
  }

  @Get(':id/receipt')
  @ApiOperation({
    summary:
      'Data bukti donasi resmi (hanya pemilik & setelah settlement terverifikasi)',
  })
  getReceipt(@Param('id') id: string, @Req() req: RequestWithMeta) {
    return this.donationsService.getDonorReceipt(id, req.userPrincipal!.id);
  }

  @Get(':id/receipt.pdf')
  @ApiOperation({
    summary:
      'Unduh bukti donasi resmi berformat PDF (hanya pemilik & setelah settlement)',
  })
  async downloadReceiptPdf(
    @Param('id') id: string,
    @Req() req: RequestWithMeta,
    @Res() res: Response,
  ) {
    const { buffer, fileName } = await this.donationsService.getDonorReceiptPdf(
      id,
      req.userPrincipal!.id,
    );
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${fileName}"`,
    );
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  }
}
