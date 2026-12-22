import {
  BadRequestException,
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
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  approvePayoutSchema,
  confirmPayoutBankSchema,
  createPayoutSchema,
  recordPayoutTransferSchema,
  rejectPayoutSchema,
  runDailyReconciliationSchema,
  updatePayoutDestinationSchema,
  verifyPayoutDestinationSchema,
  type ApprovePayoutInput,
  type ConfirmPayoutBankInput,
  type CreatePayoutInput,
  type RecordPayoutTransferInput,
  type RejectPayoutInput,
  type RunDailyReconciliationInput,
  type UpdatePayoutDestinationInput,
  type VerifyPayoutDestinationInput,
} from '@smart-sedekah/shared';
import { RequireStaffPermission } from '../admin-auth/require-staff-permission.decorator';
import { StaffAuthGuard } from '../admin-auth/staff-auth.guard';
import { StaffPermissionGuard } from '../admin-auth/staff-permission.guard';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { AdminPayoutsService } from './admin-payouts.service';

@ApiTags('A04 - Pencairan Manual Dual-Control & Rekonsiliasi Harian')
@ApiBearerAuth('staff-bearer')
@Controller('admin')
@UseGuards(StaffAuthGuard, StaffPermissionGuard)
export class AdminPayoutsController {
  constructor(private readonly payoutsService: AdminPayoutsService) {}

  @Get('payouts/balances')
  @RequireStaffPermission('payouts:read')
  @ApiOperation({
    summary:
      'Ringkasan saldo terkumpul, cocok rekonsiliasi, pengembalian, biaya, tersalurkan, ditahan, dan tersedia per kampanye',
  })
  listBalances() {
    return this.payoutsService.listCampaignBalances();
  }

  @Get('payouts/campaigns/:campaignId/balance')
  @RequireStaffPermission('payouts:read')
  @ApiOperation({ summary: 'Rincian perhitungan saldo tersedia satu kampanye' })
  getCampaignBalance(@Param('campaignId') campaignId: string) {
    return this.payoutsService.getCampaignBalance(campaignId);
  }

  @Get('payouts')
  @RequireStaffPermission('payouts:read')
  @ApiOperation({ summary: 'Daftar permintaan pencairan (khusus Keuangan)' })
  listPayouts(
    @Query('campaignId') campaignId?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.payoutsService.listPayouts({
      campaignId,
      status,
      q,
      page: page ? Number.parseInt(page, 10) : 1,
      limit: limit ? Number.parseInt(limit, 10) : 25,
    });
  }

  @Get('payouts/:id')
  @RequireStaffPermission('payouts:read')
  @ApiOperation({ summary: 'Detail satu permintaan pencairan' })
  getPayout(@Param('id') id: string) {
    return this.payoutsService.getPayoutById(id);
  }

  @Post('payouts')
  @RequireStaffPermission('payouts:create')
  @ApiOperation({
    summary:
      'Buat permintaan pencairan dan tahan saldo secara atomik (khusus FINANCE_MAKER)',
  })
  createPayout(
    @Body(new ZodValidationPipe(createPayoutSchema)) body: CreatePayoutInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.payoutsService.createPayout(
      body,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Post('payouts/:id/verify-destination')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('payouts:read')
  @ApiOperation({
    summary: 'Catat hasil verifikasi rekening & mandat penerima sebelum persetujuan',
  })
  verifyDestination(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(verifyPayoutDestinationSchema))
    body: VerifyPayoutDestinationInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.payoutsService.verifyDestination(
      id,
      body,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Patch('payouts/:id/destination')
  @RequireStaffPermission('payouts:create')
  @ApiOperation({
    summary:
      'Ubah rekening tujuan pencairan (otomatis membatalkan persetujuan lama & memicu verifikasi ulang)',
  })
  updateDestination(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updatePayoutDestinationSchema))
    body: UpdatePayoutDestinationInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.payoutsService.updateDestination(
      id,
      body,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Post('payouts/:id/approve')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('payouts:approve')
  @ApiOperation({
    summary:
      'Setujui pencairan oleh FINANCE_APPROVER berbeda dari pembuat permintaan',
  })
  approvePayout(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(approvePayoutSchema)) body: ApprovePayoutInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.payoutsService.approvePayout(
      id,
      body,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Post('payouts/:id/reject')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('payouts:approve')
  @ApiOperation({
    summary: 'Tolak pencairan & lepas reservasi saldo atomik (RELEASE_HOLD)',
  })
  rejectPayout(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(rejectPayoutSchema)) body: RejectPayoutInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.payoutsService.rejectPayout(
      id,
      body,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Post('payouts/:id/proof')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('payouts:record_transfer')
  @ApiOperation({
    summary:
      'Unggah bukti transfer bank privat terenkripsi (PDF/JPEG/PNG maks 5 MB)',
  })
  uploadProof(
    @Param('id') id: string,
    @Query('fileName') fileName: string | undefined,
    @Req() req: RequestWithMeta,
  ) {
    const rawBody = req.body;
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      throw new BadRequestException({
        code: 'FILE_EMPTY',
        message: 'Isi biner bukti transfer wajib dikirim',
      });
    }
    const contentType =
      req.header('content-type')?.split(';')[0]?.trim() ||
      'application/octet-stream';
    const inferredExt =
      contentType === 'application/pdf'
        ? '.pdf'
        : contentType === 'image/png'
          ? '.png'
          : '.jpg';
    return this.payoutsService.uploadPayoutProof({
      payoutId: id,
      fileName: fileName || `bukti-transfer${inferredExt}`,
      mimeType: contentType,
      buffer: rawBody,
      actor: req.staffPrincipal!,
      requestId: req.requestId,
    });
  }

  @Get('payouts/:id/proof')
  @RequireStaffPermission('payouts:read')
  @ApiOperation({
    summary:
      'Pratinjau bukti transfer bank ber-watermark dengan Cache-Control: private, no-store',
  })
  async previewProof(
    @Param('id') id: string,
    @Req() req: RequestWithMeta,
    @Res() res: Response,
  ) {
    const result = await this.payoutsService.renderPayoutProofPreview(
      id,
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

  @Post('payouts/:id/record-transfer')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('payouts:record_transfer')
  @ApiOperation({
    summary:
      'Catat pelaksanaan transfer bank dengan referensi bank unik & bukti terverifikasi',
  })
  recordTransfer(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(recordPayoutTransferSchema))
    body: RecordPayoutTransferInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.payoutsService.recordTransfer(
      id,
      body,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Post('payouts/:id/confirm')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('payouts:record_transfer')
  @ApiOperation({
    summary:
      'Konfirmasi hasil mutasi bank: PAID (debit final), FAILED (lepas reservasi), atau UNCERTAIN (tahan reservasi)',
  })
  confirmBank(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(confirmPayoutBankSchema))
    body: ConfirmPayoutBankInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.payoutsService.confirmBankOutcome(
      id,
      body,
      req.staffPrincipal!,
      req.requestId,
    );
  }

  @Get('reconciliation')
  @RequireStaffPermission('transactions:reconcile')
  @ApiOperation({ summary: 'Riwayat pelaksanaan rekonsiliasi harian' })
  listReconciliations(@Query('limit') limit?: string) {
    return this.payoutsService.listReconciliationRuns(
      limit ? Number.parseInt(limit, 10) : 20,
    );
  }

  @Post('reconciliation/run')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('transactions:reconcile')
  @ApiOperation({
    summary:
      'Jalankan rekonsiliasi harian buku internal vs laporan Midtrans & mutasi bank',
  })
  runReconciliation(
    @Body(new ZodValidationPipe(runDailyReconciliationSchema))
    body: RunDailyReconciliationInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.payoutsService.runDailyReconciliation(
      body,
      req.staffPrincipal!,
      req.requestId,
    );
  }
}
