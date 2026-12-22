import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import { redactSensitiveData } from '../common/redaction.util';

export type MailPurpose =
  | 'EMAIL_VERIFY'
  | 'PASSWORD_RESET'
  | 'CAMPAIGN_SUBMITTED'
  | 'CAMPAIGN_NEEDS_REVISION'
  | 'CAMPAIGN_REJECTED'
  | 'CAMPAIGN_APPROVED'
  | 'CAMPAIGN_PAUSED_REVERIFY'
  | 'CAMPAIGN_PAUSED_REPORT'
  | 'CAMPAIGN_RESUMED'
  | 'DONATION_SETTLED'
  | 'DONATION_REFUNDED'
  | 'DONATION_UNDER_REVIEW'
  | 'PAYOUT_PAID'
  | 'USAGE_REPORT_APPROVED'
  | 'USAGE_REPORT_REJECTED';

export interface OutgoingMailRecord {
  to: string;
  subject: string;
  purpose: MailPurpose;
  token?: string;
  otp?: string;
  actionUrl: string;
  bodySummary?: string;
  sentAt: string;
  provider?: 'resend' | 'console' | 'memory';
  providerMessageId?: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderBrandedEmailHtml(params: {
  title: string;
  subtitle: string;
  otpCode?: string;
  otpMinutes?: number;
  bodyText?: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote?: string;
}): string {
  const otpBlock = params.otpCode
    ? `
      <div style="margin: 24px 0; padding: 24px; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 14px; text-align: center;">
        <div style="font-size: 12px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: #065f46; margin-bottom: 10px;">
          Kode Verifikasi OTP Anda
        </div>
        <div style="font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 36px; font-weight: 800; letter-spacing: 0.28em; color: #0b6e4f; padding-left: 0.28em;">
          ${escapeHtml(params.otpCode)}
        </div>
        <div style="font-size: 13px; color: #475569; margin-top: 10px;">
          Kode berlaku selama <strong>${params.otpMinutes ?? 10} menit</strong>. Jangan bagikan kode ini kepada siapa pun.
        </div>
      </div>
    `
    : '';

  const bodyBlock = params.bodyText
    ? `<p style="margin: 16px 0; font-size: 15px; line-height: 1.65; color: #334155;">${escapeHtml(params.bodyText)}</p>`
    : '';

  const ctaBlock =
    params.ctaLabel && params.ctaUrl
      ? `
      <div style="margin: 24px 0 8px;">
        <a href="${escapeHtml(params.ctaUrl)}" style="display: inline-block; background: #0b6e4f; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 22px; border-radius: 10px;">
          ${escapeHtml(params.ctaLabel)}
        </a>
      </div>
    `
      : '';

  return `<!DOCTYPE html>
<html lang="id">
  <body style="margin: 0; padding: 24px 12px; background: #f8fafc; font-family: 'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a;">
    <div style="max-width: 540px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 18px; overflow: hidden;">
      <div style="background: linear-gradient(135deg, #064e3b 0%, #0b6e4f 60%, #0f766e 100%); padding: 24px 28px; color: #ffffff;">
        <div style="font-size: 18px; font-weight: 800; letter-spacing: -0.02em;">Smart Sedekah</div>
        <div style="font-size: 13px; color: #d1fae5; margin-top: 4px;">Donasi Terverifikasi &amp; Transparan</div>
      </div>
      <div style="padding: 28px;">
        <h1 style="margin: 0 0 8px; font-size: 20px; font-weight: 800; color: #0f172a; letter-spacing: -0.02em;">
          ${escapeHtml(params.title)}
        </h1>
        <p style="margin: 0; font-size: 14px; line-height: 1.6; color: #475569;">
          ${escapeHtml(params.subtitle)}
        </p>
        ${otpBlock}
        ${bodyBlock}
        ${ctaBlock}
        <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0 16px;" />
        <p style="margin: 0; font-size: 12px; line-height: 1.5; color: #64748b;">
          ${escapeHtml(
            params.footerNote ||
              'Email ini dikirim secara otomatis oleh Smart Sedekah. Jika Anda tidak melakukan permintaan ini, abaikan email ini.',
          )}
        </p>
      </div>
    </div>
  </body>
</html>`;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly capturedOutbox: OutgoingMailRecord[] = [];

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  async sendVerificationEmail(
    to: string,
    rawToken: string,
    otpCode?: string,
    otpTtlSeconds = 600,
  ): Promise<void> {
    const otpMinutes = Math.max(1, Math.round(otpTtlSeconds / 60));
    const actionUrl = `${this.config.webOrigin}/verifikasi-email?email=${encodeURIComponent(to)}&token=${encodeURIComponent(rawToken)}`;
    const record: OutgoingMailRecord = {
      to,
      subject: otpCode
        ? `${otpCode} adalah kode verifikasi Smart Sedekah Anda`
        : 'Verifikasi email akun Smart Sedekah Anda',
      purpose: 'EMAIL_VERIFY',
      token: rawToken,
      otp: otpCode,
      actionUrl,
      sentAt: new Date().toISOString(),
      provider: this.config.mailDriver,
    };

    const html = renderBrandedEmailHtml({
      title: 'Verifikasi Alamat Email Anda',
      subtitle:
        'Masukkan kode OTP 6 digit berikut pada halaman pendaftaran Smart Sedekah untuk mengaktifkan akun Anda.',
      otpCode,
      otpMinutes,
      ctaLabel: 'Buka Halaman Verifikasi',
      ctaUrl: actionUrl,
    });
    const text = otpCode
      ? `Kode OTP verifikasi Smart Sedekah Anda: ${otpCode} (berlaku ${otpMinutes} menit).\nAtau buka tautan: ${actionUrl}`
      : `Verifikasi email Smart Sedekah Anda melalui tautan: ${actionUrl}`;

    await this.deliver(record, { html, text, required: true });
  }

  async sendPasswordResetEmail(to: string, rawToken: string): Promise<void> {
    const actionUrl = `${this.config.webOrigin}/atur-ulang-sandi?token=${encodeURIComponent(rawToken)}`;
    const record: OutgoingMailRecord = {
      to,
      subject: 'Atur ulang kata sandi Smart Sedekah (berlaku 15 menit)',
      purpose: 'PASSWORD_RESET',
      token: rawToken,
      actionUrl,
      sentAt: new Date().toISOString(),
      provider: this.config.mailDriver,
    };

    const html = renderBrandedEmailHtml({
      title: 'Permintaan Atur Ulang Kata Sandi',
      subtitle:
        'Kami menerima permintaan untuk mengatur ulang kata sandi akun Smart Sedekah Anda. Tautan ini hanya berlaku satu kali selama 15 menit.',
      ctaLabel: 'Atur Ulang Kata Sandi',
      ctaUrl: actionUrl,
    });
    const text = `Atur ulang kata sandi Smart Sedekah Anda (berlaku 15 menit): ${actionUrl}`;

    await this.deliver(record, { html, text, required: false });
  }

  async sendCampaignStatusEmail(params: {
    to: string;
    purpose:
      | 'CAMPAIGN_SUBMITTED'
      | 'CAMPAIGN_NEEDS_REVISION'
      | 'CAMPAIGN_REJECTED'
      | 'CAMPAIGN_APPROVED'
      | 'CAMPAIGN_PAUSED_REVERIFY'
      | 'CAMPAIGN_PAUSED_REPORT'
      | 'CAMPAIGN_RESUMED'
      | 'PAYOUT_PAID'
      | 'USAGE_REPORT_APPROVED'
      | 'USAGE_REPORT_REJECTED';
    subject: string;
    campaignId: string;
    bodySummary: string;
  }): Promise<void> {
    const safeSummary = redactSensitiveData(params.bodySummary) as string;
    const actionUrl = `${this.config.webOrigin}/kampanye-saya/${encodeURIComponent(params.campaignId)}`;
    const record: OutgoingMailRecord = {
      to: params.to,
      subject: params.subject,
      purpose: params.purpose,
      actionUrl,
      bodySummary: safeSummary,
      sentAt: new Date().toISOString(),
      provider: this.config.mailDriver,
    };

    const html = renderBrandedEmailHtml({
      title: params.subject,
      subtitle: 'Pembaruan status kampanye Smart Sedekah Anda.',
      bodyText: safeSummary,
      ctaLabel: 'Lihat Detail Kampanye',
      ctaUrl: actionUrl,
    });
    const text = `${params.subject}\n\n${safeSummary}\n\nDetail: ${actionUrl}`;

    await this.deliver(record, { html, text, required: false });
  }

  async sendDonationStatusEmail(params: {
    to: string;
    purpose: 'DONATION_SETTLED' | 'DONATION_REFUNDED' | 'DONATION_UNDER_REVIEW';
    subject: string;
    donationId: string;
    bodySummary: string;
  }): Promise<void> {
    const safeSummary = redactSensitiveData(params.bodySummary) as string;
    const actionUrl = `${this.config.webOrigin}/donasi/${encodeURIComponent(params.donationId)}`;
    const record: OutgoingMailRecord = {
      to: params.to,
      subject: params.subject,
      purpose: params.purpose,
      actionUrl,
      bodySummary: safeSummary,
      sentAt: new Date().toISOString(),
      provider: this.config.mailDriver,
    };

    const html = renderBrandedEmailHtml({
      title: params.subject,
      subtitle: 'Informasi transaksi donasi Smart Sedekah Anda.',
      bodyText: safeSummary,
      ctaLabel: 'Lihat Status & Bukti Donasi',
      ctaUrl: actionUrl,
    });
    const text = `${params.subject}\n\n${safeSummary}\n\nDetail: ${actionUrl}`;

    await this.deliver(record, { html, text, required: false });
  }

  private async deliver(
    record: OutgoingMailRecord,
    content: { html: string; text: string; required: boolean },
  ): Promise<void> {
    if (this.config.mailDriver === 'resend') {
      if (!this.config.resendApiKey) {
        this.logger.error(
          'MAIL_DRIVER=resend aktif tetapi RESEND_API_KEY belum diisi.',
        );
        if (content.required) {
          throw new ServiceUnavailableException({
            code: 'RESEND_NOT_CONFIGURED',
            message:
              'Layanan pengiriman email Resend belum dikonfigurasi (RESEND_API_KEY kosong).',
          });
        }
      } else {
        try {
          const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${this.config.resendApiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: this.config.mailFrom,
              to: [record.to],
              subject: record.subject,
              html: content.html,
              text: content.text,
            }),
            signal: AbortSignal.timeout(10_000),
          });
          const payload = (await res.json().catch(() => ({}))) as {
            id?: string;
            message?: string;
            name?: string;
          };
          if (!res.ok) {
            this.logger.error(
              `Resend API error (${res.status}): ${payload.message || payload.name || 'unknown'}`,
            );
            if (content.required) {
              throw new ServiceUnavailableException({
                code: 'MAIL_DELIVERY_FAILED',
                message:
                  'Gagal mengirim email kode OTP melalui Resend. Pastikan RESEND_API_KEY dan MAIL_FROM valid.',
              });
            }
          } else {
            record.providerMessageId = payload.id;
            this.logger.log(
              `[RESEND] Sent purpose=${record.purpose} to=${record.to} id=${payload.id || '-'}`,
            );
          }
        } catch (err) {
          if (err instanceof ServiceUnavailableException) {
            throw err;
          }
          this.logger.error(
            `Resend request gagal: ${err instanceof Error ? err.message : String(err)}`,
          );
          if (content.required) {
            throw new ServiceUnavailableException({
              code: 'MAIL_DELIVERY_FAILED',
              message:
                'Koneksi ke layanan email Resend gagal. Silakan coba beberapa saat lagi.',
            });
          }
        }
      }
    }

    if (this.config.nodeEnv !== 'production') {
      this.capturedOutbox.push(record);
      if (this.capturedOutbox.length > 500) {
        this.capturedOutbox.shift();
      }
    }

    if (this.config.mailDriver === 'console') {
      this.logger.log(
        `[DEV MAIL] purpose=${record.purpose} to=${record.to}${record.otp ? ` otp=${record.otp}` : ''} subject="${record.subject}" url=${record.actionUrl}`,
      );
    }
  }

  getCapturedEmails(filter?: {
    to?: string;
    purpose?: MailPurpose;
  }): OutgoingMailRecord[] {
    if (this.config.nodeEnv === 'production') {
      return [];
    }
    return this.capturedOutbox.filter((item) => {
      if (filter?.to && item.to !== filter.to) return false;
      if (filter?.purpose && item.purpose !== filter.purpose) return false;
      return true;
    });
  }

  clearCapturedEmails(): void {
    this.capturedOutbox.length = 0;
  }
}
