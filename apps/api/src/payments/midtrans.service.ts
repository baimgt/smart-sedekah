import { Inject, Injectable, Logger } from '@nestjs/common';
import * as crypto from 'node:crypto';
import { DONATION_LIMITS } from '@smart-sedekah/shared';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';

export interface CreateSnapSessionParams {
  donationId: string;
  orderId: string;
  grossIdr: bigint;
  campaignId: string;
  campaignTitle: string;
  donorName: string;
  donorEmail: string;
}

export interface SnapSessionResult {
  snapToken: string;
  checkoutUrl: string;
  expiresAt: Date;
}

export interface MidtransStatusResult {
  order_id: string;
  transaction_id?: string;
  status_code: string;
  transaction_status: string;
  fraud_status?: string;
  payment_type?: string;
  gross_amount: string;
  currency?: string;
  settlement_time?: string;
  refund_amount?: string;
  refunds?: Array<{
    refund_key?: string;
    refund_chargeback_id?: string | number;
    refund_amount: string;
    reason?: string;
    created_at?: string;
  }>;
  merchant_id?: string;
}

@Injectable()
export class MidtransService {
  private readonly logger = new Logger(MidtransService.name);
  private readonly mockStore = new Map<string, MidtransStatusResult>();

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get driver(): 'mock' | 'sandbox' {
    return this.config.midtransDriver;
  }

  get serverKey(): string {
    return this.config.midtransServerKey;
  }

  private get snapBaseUrl(): string {
    return this.config.midtransIsProduction
      ? 'https://app.midtrans.com'
      : 'https://app.sandbox.midtrans.com';
  }

  private get apiBaseUrl(): string {
    return this.config.midtransIsProduction
      ? 'https://api.midtrans.com'
      : 'https://api.sandbox.midtrans.com';
  }

  private get basicAuthHeader(): string {
    return `Basic ${Buffer.from(`${this.config.midtransServerKey}:`).toString('base64')}`;
  }

  async createSnapSession(
    params: CreateSnapSessionParams,
  ): Promise<SnapSessionResult> {
    const expiresAt = new Date(
      Date.now() + DONATION_LIMITS.SESSION_TTL_SECONDS * 1000,
    );

    if (this.config.midtransDriver === 'mock') {
      const snapToken = `mock-snap-${crypto.randomBytes(12).toString('hex')}`;
      const checkoutUrl = `${this.config.webOrigin}/pembayaran-sandbox/${encodeURIComponent(params.donationId)}?order_id=${encodeURIComponent(params.orderId)}`;
      this.mockStore.set(params.orderId, {
        order_id: params.orderId,
        transaction_id: `mock-tx-${crypto.randomBytes(6).toString('hex')}`,
        status_code: '201',
        transaction_status: 'pending',
        payment_type: 'qris',
        gross_amount: `${params.grossIdr.toString(10)}.00`,
        currency: 'IDR',
        merchant_id: this.config.midtransMerchantId,
      });
      return { snapToken, checkoutUrl, expiresAt };
    }

    const body = {
      transaction_details: {
        order_id: params.orderId,
        gross_amount: Number(params.grossIdr),
      },
      item_details: [
        {
          id: params.campaignId.slice(0, 50),
          price: Number(params.grossIdr),
          quantity: 1,
          name: params.campaignTitle.slice(0, 50),
        },
      ],
      customer_details: {
        first_name: params.donorName.slice(0, 80),
        email: params.donorEmail,
      },
      enabled_payments: [
        'qris',
        'gopay',
        'shopeepay',
        'bca_va',
        'bni_va',
        'bri_va',
        'permata_va',
        'echannel',
      ],
      callbacks: {
        finish: `${this.config.webOrigin}/donasi/${encodeURIComponent(params.donationId)}`,
      },
      expiry: {
        unit: 'hours',
        duration: 24,
      },
    };

    const res = await fetch(`${this.snapBaseUrl}/snap/v1/transactions`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: this.basicAuthHeader,
      },
      body: JSON.stringify(body),
    });

    const data = (await res.json().catch(() => ({}))) as {
      token?: string;
      redirect_url?: string;
      error_messages?: string[];
    };

    if (!res.ok || !data.token || !data.redirect_url) {
      this.logger.error(
        `Midtrans Snap error (${res.status}): ${JSON.stringify(data.error_messages || data)}`,
      );
      throw new Error(
        'Gagal membuat sesi pembayaran Midtrans Snap. Silakan coba kembali.',
      );
    }

    return {
      snapToken: data.token,
      checkoutUrl: data.redirect_url,
      expiresAt,
    };
  }

  /**
   * Memeriksa status resmi transaksi melalui Midtrans GET Status (PRD 5.1 langkah 6).
   */
  async getTransactionStatus(orderId: string): Promise<MidtransStatusResult> {
    if (this.config.midtransDriver === 'mock') {
      const existing = this.mockStore.get(orderId);
      if (existing) {
        return existing;
      }
      return {
        order_id: orderId,
        status_code: '201',
        transaction_status: 'pending',
        gross_amount: '0.00',
        currency: 'IDR',
        merchant_id: this.config.midtransMerchantId,
      };
    }

    const res = await fetch(
      `${this.apiBaseUrl}/v2/${encodeURIComponent(orderId)}/status`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          Authorization: this.basicAuthHeader,
        },
      },
    );

    const data = (await res.json().catch(() => ({}))) as MidtransStatusResult;
    if (!res.ok || !data.order_id) {
      throw new Error(
        `Midtrans GET Status gagal untuk ${orderId} (HTTP ${res.status})`,
      );
    }
    return data;
  }

  /**
   * Khusus mode mock (dev/test) untuk menyetel status otoritatif penyedia.
   */
  setMockStatus(orderId: string, status: MidtransStatusResult): void {
    if (this.config.midtransDriver === 'mock') {
      this.mockStore.set(orderId, {
        ...status,
        merchant_id: status.merchant_id || this.config.midtransMerchantId,
      });
    }
  }

  clearMockStore(): void {
    this.mockStore.clear();
  }
}
