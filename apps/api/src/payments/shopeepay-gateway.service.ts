import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import {
  buildDynamicQrisPayload,
  renderQrisPngDataUrl,
} from './qris-emvco.util';

export interface CreateQrisSessionResult {
  checkoutUrl: string;
  qrisPayload: string | null;
  qrisDataUrl: string | null;
  qrisImageUrl: string | null;
  expiresAt: Date;
}

export interface ShopeePayCheckPaymentResult {
  paid: boolean;
  gatewayErrorCode?: string;
  gatewayMessage?: string;
  transaction?: {
    transactionId: string;
    amountIdr: bigint;
    issuer: string | null;
    paidAt: Date;
  };
}

/**
 * Klien HTTP modular untuk menghubungkan Smart Sedekah ke server gateway
 * ShopeePay QRIS milik merchant (contoh: self-hosted shoppepay-api-gateway).
 * Seluruh kunci rahasia (API_KEY & SHOPEE_TOKEN) hanya berada di backend.
 */
@Injectable()
export class ShopeePayGatewayService {
  private readonly logger = new Logger(ShopeePayGatewayService.name);
  private readonly mockPaidByAmount = new Map<
    string,
    { transactionId: string; amountIdr: bigint; issuer: string; paidAt: Date }
  >();

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get isConfigured(): boolean {
    return Boolean(
      this.config.shopeepayGatewayUrl || this.config.qrisStaticString,
    );
  }

  get hasLiveGateway(): boolean {
    return Boolean(this.config.shopeepayGatewayUrl);
  }

  private buildHeaders(includeJsonContentType = true): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (includeJsonContentType) {
      headers['Content-Type'] = 'application/json';
    }
    if (this.config.shopeepayGatewayApiKey) {
      headers['X-API-Key'] = this.config.shopeepayGatewayApiKey;
    }
    if (this.config.shopeepayToken) {
      headers['X-Shopee-Token'] = this.config.shopeepayToken;
    }
    return headers;
  }

  private async fetchGatewayWithIpv4Fallback(
    endpointPath: string,
    init: RequestInit,
  ): Promise<Response> {
    const primaryUrl = `${this.config.shopeepayGatewayUrl}${endpointPath}`;
    try {
      return await fetch(primaryUrl, init);
    } catch (err) {
      // Pada Windows + Node 22/24, 'localhost' bisa mengarah ke ::1 (IPv6) padahal gateway bind di 127.0.0.1 (IPv4)
      if (primaryUrl.includes('://localhost')) {
        const ipv4Url = primaryUrl.replace('://localhost', '://127.0.0.1');
        return fetch(ipv4Url, init);
      }
      throw err;
    }
  }

  private async postGatewayJson(
    endpointPath: string,
    payload: Record<string, unknown>,
  ): Promise<Response> {
    return this.fetchGatewayWithIpv4Fallback(endpointPath, {
      method: 'POST',
      headers: this.buildHeaders(true),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
  }

  private async getGatewayJson(endpointPath: string): Promise<Response> {
    return this.fetchGatewayWithIpv4Fallback(endpointPath, {
      method: 'GET',
      headers: this.buildHeaders(false),
      signal: AbortSignal.timeout(10_000),
    });
  }

  private parseGatewayWibTime(rawTime?: string): Date {
    const trimmed = rawTime?.trim();
    if (!trimmed) return new Date();
    const parsed = new Date(
      trimmed.includes('T') || trimmed.includes('Z') || trimmed.includes('+')
        ? trimmed
        : `${trimmed.replace(' ', 'T')}+07:00`,
    );
    return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  }

  private describeFetchError(err: unknown): string {
    if (!(err instanceof Error)) return String(err);
    const cause = (err as Error & { cause?: { code?: string; message?: string } })
      .cause;
    if (cause?.code) {
      return `${err.message} (${cause.code}${cause.message ? `: ${cause.message}` : ''})`;
    }
    return err.message;
  }

  async createQrisSession(params: {
    donationId: string;
    payableAmountIdr: bigint;
  }): Promise<CreateQrisSessionResult> {
    const expiresAt = new Date(
      Date.now() + this.config.qrisSessionTtlSeconds * 1000,
    );
    const checkoutUrl = `${this.config.webOrigin}/pembayaran-qris/${encodeURIComponent(params.donationId)}`;

    let qrisPayload: string | null = null;
    if (this.config.qrisStaticString) {
      qrisPayload = buildDynamicQrisPayload(
        this.config.qrisStaticString,
        params.payableAmountIdr,
      );
    }

    let qrisImageUrl: string | null = null;
    if (this.config.shopeepayGatewayUrl) {
      try {
        const res = await this.postGatewayJson('/create-qris', {
          amount: Number(params.payableAmountIdr),
        });
        const body = (await res.json().catch(() => ({}))) as {
          success?: boolean;
          data?: {
            qris_url?: string;
            qris_string?: string;
            qris_content?: string;
          };
          message?: string;
        };
        if (res.ok && body.success && body.data) {
          qrisImageUrl = body.data.qris_url || null;
          if (!qrisPayload) {
            qrisPayload =
              body.data.qris_string || body.data.qris_content || null;
          }
        } else {
          this.logger.warn(
            `ShopeePay gateway ${this.config.shopeepayGatewayUrl}/create-qris gagal (${res.status}): ${body.message || 'unknown'}`,
          );
        }
      } catch (err) {
        this.logger.warn(
          `ShopeePay gateway ${this.config.shopeepayGatewayUrl}/create-qris tidak terjangkau: ${this.describeFetchError(err)}`,
        );
      }
    }

    if (!qrisPayload && !qrisImageUrl) {
      throw new Error(
        'QRIS_STATIC atau SHOPEEPAY_GATEWAY_URL belum valid. Pastikan string QRIS statis merchant Anda sudah diisi di .env.',
      );
    }

    const qrisDataUrl = qrisPayload
      ? await renderQrisPngDataUrl(qrisPayload)
      : null;

    return {
      checkoutUrl,
      qrisPayload,
      qrisDataUrl,
      qrisImageUrl,
      expiresAt,
    };
  }

  async checkPayment(params: {
    payableAmountIdr: bigint;
    createdAt: Date;
    expiresAt?: Date | null;
    allowHistoryFallback?: boolean;
    excludedSettledTimestampsMs?: number[];
    claimedTransactionIds?: Set<string>;
  }): Promise<ShopeePayCheckPaymentResult> {
    // Cek mock store terlebih dahulu untuk pengujian otomatis
    const mockKey = params.payableAmountIdr.toString(10);
    const mockTx = this.mockPaidByAmount.get(mockKey);
    if (mockTx) {
      return {
        paid: true,
        transaction: mockTx,
      };
    }

    if (!this.config.shopeepayGatewayUrl) {
      return {
        paid: false,
        gatewayMessage:
          'SHOPEEPAY_GATEWAY_URL belum diisi; mutasi dapat dikonfirmasi manual oleh staf Keuangan di Dasbor Admin.',
      };
    }

    // Buffer 2 jam sebelum createdAt untuk toleransi selisih zona waktu Windows (WIB/WITA/WIT)
    // Aman dari kolisi karena uniqueCodeIdr dijaga unik 3 jam & transactionId dideduplikasi di MongoDB.
    const startTimeSec = Math.max(
      0,
      Math.floor(params.createdAt.getTime() / 1000) - 7200,
    );

    try {
      const res = await this.postGatewayJson('/check-payment', {
        amount: Number(params.payableAmountIdr),
        startTime: startTimeSec,
      });
      const body = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        paid?: boolean;
        code?: string | number;
        message?: string;
        transaction?: {
          transactionId?: string | number;
          amount?: number | string;
          status?: string;
          time?: string;
          issuer?: string;
        };
      };

      if (!res.ok) {
        return {
          paid: false,
          gatewayErrorCode: String(body.code || res.status),
          gatewayMessage:
            body.message ||
            `Gateway mengembalikan HTTP ${res.status}. Periksa API Key atau SHOPEE_TOKEN.`,
        };
      }

      if (body.paid && body.transaction && body.transaction.transactionId) {
        const rawAmount = Number(body.transaction.amount);
        if (!Number.isFinite(rawAmount) || !Number.isInteger(rawAmount)) {
          return {
            paid: false,
            gatewayMessage: 'Format nominal mutasi dari gateway tidak valid',
          };
        }
        const paidAt = this.parseGatewayWibTime(body.transaction.time);
        return {
          paid: true,
          transaction: {
            transactionId: String(body.transaction.transactionId),
            amountIdr: BigInt(rawAmount),
            issuer: body.transaction.issuer || null,
            paidAt,
          },
        };
      }

      // Fallback pemulihan aman via GET /transactions:
      // Melindungi kasus ketika transaksi sudah pernah dikonsumsi RAM deduplikasi gateway
      // (mis. akibat error sementara sebelumnya) namun pesanan masih PENDING di database.
      if (params.allowHistoryFallback) {
        const recovered = await this.findMatchingTransactionInHistory({
          payableAmountIdr: params.payableAmountIdr,
          createdAt: params.createdAt,
          expiresAt: params.expiresAt,
          excludedSettledTimestampsMs: params.excludedSettledTimestampsMs,
          claimedTransactionIds: params.claimedTransactionIds,
        });
        if (recovered.paid && recovered.transaction) {
          return recovered;
        }
      }

      return { paid: false };
    } catch (err) {
      this.logger.warn(
        `ShopeePay gateway ${this.config.shopeepayGatewayUrl}/check-payment gagal: ${this.describeFetchError(err)}`,
      );
      return {
        paid: false,
        gatewayErrorCode: 'GATEWAY_UNREACHABLE',
        gatewayMessage:
          'Gateway ShopeePay QRIS sedang tidak terjangkau. Pastikan server shoppepay-api-gateway sedang berjalan.',
      };
    }
  }

  private async findMatchingTransactionInHistory(params: {
    payableAmountIdr: bigint;
    createdAt: Date;
    expiresAt?: Date | null;
    excludedSettledTimestampsMs?: number[];
    claimedTransactionIds?: Set<string>;
  }): Promise<ShopeePayCheckPaymentResult> {
    try {
      const res = await this.getGatewayJson('/transactions');
      if (!res.ok) {
        return { paid: false };
      }
      const body = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        data?: {
          transactions?: Array<{
            transactionId?: string | number;
            amount?: number | string;
            status?: string;
            time?: string;
            issuer?: string;
          }>;
        };
      };

      const transactions = body?.data?.transactions;
      if (!Array.isArray(transactions) || transactions.length === 0) {
        return { paid: false };
      }

      const expectedAmount = Number(params.payableAmountIdr);
      const minTimeMs = params.createdAt.getTime() - 2 * 3600_000;
      const baseExpiryMs = params.expiresAt
        ? params.expiresAt.getTime()
        : params.createdAt.getTime() + this.config.qrisSessionTtlSeconds * 1000;
      const maxTimeMs = baseExpiryMs + 2 * 3600_000;
      const excludedTs = params.excludedSettledTimestampsMs || [];
      const claimedIds = params.claimedTransactionIds || new Set<string>();

      for (const tx of transactions) {
        if (String(tx.status || '').toLowerCase() !== 'success') continue;
        const rawAmount = Number(tx.amount);
        if (
          !Number.isFinite(rawAmount) ||
          !Number.isInteger(rawAmount) ||
          rawAmount !== expectedAmount
        ) {
          continue;
        }
        if (!tx.time) continue;
        const paidAt = this.parseGatewayWibTime(tx.time);
        const paidMs = paidAt.getTime();
        if (paidMs < minTimeMs || paidMs > maxTimeMs) continue;

        const nearAlreadySettled = excludedTs.some(
          (ts) => Math.abs(ts - paidMs) <= 120_000,
        );
        if (nearAlreadySettled) continue;

        const issuerSlug = (tx.issuer || 'qris')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '')
          .slice(0, 24);
        const timeSlug = tx.time.replace(/[^0-9]+/g, '');
        const txId = tx.transactionId
          ? String(tx.transactionId)
          : `spay-hist-${rawAmount}-${timeSlug}-${issuerSlug || 'qris'}`;

        if (claimedIds.has(txId)) continue;

        this.logger.log(
          `Pemulihan mutasi QRIS via /transactions berhasil untuk nominal Rp${rawAmount} (tx=${txId}, issuer=${tx.issuer || 'QRIS'})`,
        );

        return {
          paid: true,
          transaction: {
            transactionId: txId,
            amountIdr: BigInt(rawAmount),
            issuer: tx.issuer || null,
            paidAt,
          },
        };
      }
    } catch {
      // Abaikan jika gateway tidak menyediakan /transactions
    }
    return { paid: false };
  }

  /** Helper khusus pengujian otomatis */
  setMockPaidPayment(params: {
    amountIdr: bigint;
    transactionId: string;
    issuer?: string;
    paidAt?: Date;
  }): void {
    this.mockPaidByAmount.set(params.amountIdr.toString(10), {
      transactionId: params.transactionId,
      amountIdr: params.amountIdr,
      issuer: params.issuer || 'ShopeePay',
      paidAt: params.paidAt || new Date(),
    });
  }

  clearMockPayments(): void {
    this.mockPaidByAmount.clear();
  }
}
