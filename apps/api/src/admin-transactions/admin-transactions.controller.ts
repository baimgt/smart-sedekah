import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  MessageEvent,
  Param,
  Post,
  Query,
  Req,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { interval, map, merge, Observable } from 'rxjs';
import {
  confirmManualQrisSchema,
  resolveDiscrepancySchema,
  type ConfirmManualQrisInput,
  type ResolveDiscrepancyInput,
} from '@smart-sedekah/shared';
import { RequireStaffPermission } from '../admin-auth/require-staff-permission.decorator';
import { StaffAuthGuard } from '../admin-auth/staff-auth.guard';
import { StaffPermissionGuard } from '../admin-auth/staff-permission.guard';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { TransactionEventsService } from '../payments/transaction-events.service';
import { AdminTransactionsService } from './admin-transactions.service';

@ApiTags('A03 - Transaksi, Rekonsiliasi & Buku Transaksi (Keuangan)')
@ApiBearerAuth('staff-bearer')
@Controller('admin/transactions')
@UseGuards(StaffAuthGuard, StaffPermissionGuard)
export class AdminTransactionsController {
  constructor(
    private readonly adminTransactionsService: AdminTransactionsService,
    private readonly transactionEvents: TransactionEventsService,
  ) {}

  @Get()
  @RequireStaffPermission('transactions:read')
  @ApiOperation({
    summary:
      'Pantau daftar transaksi donasi, cari orderId/transactionId, saring metode, status, dan kasus selisih (A03)',
  })
  listTransactions(
    @Query('q') q?: string,
    @Query('status') status?: string,
    @Query('method') method?: string,
    @Query('discrepancyOnly') discrepancyOnly?: string,
    @Query('campaignId') campaignId?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminTransactionsService.listTransactions({
      q,
      status,
      method,
      discrepancyOnly: discrepancyOnly === 'true',
      campaignId,
      page: page ? Number.parseInt(page, 10) : 1,
      limit: limit ? Number.parseInt(limit, 10) : 25,
    });
  }

  @Sse('stream')
  @RequireStaffPermission('transactions:read')
  @ApiOperation({
    summary:
      'Aliran Server-Sent Events (SSE) pembaruan transaksi real-time untuk dasbor Keuangan',
  })
  streamUpdates(): Observable<MessageEvent> {
    const live$ = this.transactionEvents.asObservable().pipe(
      map(
        (ev): MessageEvent => ({
          type: ev.type,
          data: ev.data,
        }),
      ),
    );
    const heartbeat$ = interval(25_000).pipe(
      map(
        (): MessageEvent => ({
          type: 'heartbeat',
          data: { timestamp: new Date().toISOString() },
        }),
      ),
    );
    return merge(live$, heartbeat$);
  }

  @Get('ledger')
  @RequireStaffPermission('transactions:read')
  @ApiOperation({
    summary: 'Telusuri buku transaksi (ledger_entries) per kampanye atau sourceKey',
  })
  listLedger(
    @Query('campaignId') campaignId?: string,
    @Query('q') q?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.adminTransactionsService.listLedgerEntries({
      campaignId,
      q,
      page: page ? Number.parseInt(page, 10) : 1,
      limit: limit ? Number.parseInt(limit, 10) : 30,
    });
  }

  @Get(':id')
  @RequireStaffPermission('transactions:read')
  @ApiOperation({ summary: 'Detail transaksi operasional untuk staf Keuangan' })
  getOne(@Param('id') id: string) {
    return this.adminTransactionsService.getTransactionById(id);
  }

  @Post(':id/recheck')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('transactions:reconcile')
  @ApiOperation({
    summary:
      'Jalankan pemeriksaan ulang status resmi Midtrans (GET Status) untuk transaksi ini',
  })
  recheck(@Param('id') id: string, @Req() req: RequestWithMeta) {
    return this.adminTransactionsService.recheckTransaction(
      id,
      { id: req.staffPrincipal!.id, roles: req.staffPrincipal!.roles },
      req.requestId,
    );
  }

  @Post(':id/resolve-discrepancy')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('transactions:reconcile')
  @ApiOperation({
    summary:
      'Catat tindak lanjut kasus selisih pembayaran (tanpa menambah saldo palsu)',
  })
  resolveDiscrepancy(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(resolveDiscrepancySchema))
    body: ResolveDiscrepancyInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.adminTransactionsService.resolveDiscrepancy(
      id,
      body,
      { id: req.staffPrincipal!.id, roles: req.staffPrincipal!.roles },
      req.requestId,
    );
  }

  @Post(':id/confirm-qris')
  @HttpCode(HttpStatus.OK)
  @RequireStaffPermission('transactions:reconcile')
  @ApiOperation({
    summary:
      'Konfirmasi mutasi QRIS Merchant secara manual oleh Keuangan (fallback jika token gateway kedaluwarsa)',
  })
  confirmManualQris(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(confirmManualQrisSchema))
    body: ConfirmManualQrisInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.adminTransactionsService.confirmManualQris(
      id,
      body,
      { id: req.staffPrincipal!.id, roles: req.staffPrincipal!.roles },
      req.requestId,
    );
  }
}
