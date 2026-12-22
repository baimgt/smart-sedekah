'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  formatIdrDisplay,
  type DonationDetailDto,
} from '@smart-sedekah/shared';
import {
  ApiClientError,
  donationApi,
  getServerAdjustedNowMs,
} from '@/lib/api';
import {
  CheckCircleIcon,
  ShieldCheckIcon,
} from '@/components/Icons';

const SUPPORTED_WALLETS = [
  'ShopeePay',
  'GoPay',
  'OVO',
  'DANA',
  'BCA',
  'Mandiri',
  'BRI',
  'SeaBank',
];

function formatCountdown(msLeft: number): string {
  if (msLeft <= 0) return '00:00';
  const totalSec = Math.floor(msLeft / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function QrisMerchantCheckoutPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const donationId = params.id;

  const [donation, setDonation] = useState<DonationDetailDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [nowMs, setNowMs] = useState(() => getServerAdjustedNowMs());
  const [lastCheckedLabel, setLastCheckedLabel] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const checkingRef = useRef(false);

  const loadDonation = useCallback(async () => {
    try {
      const data = await donationApi.getOne(donationId);
      setDonation(data);
      setNowMs(getServerAdjustedNowMs());
      if (data.status === 'SETTLEMENT') {
        router.replace(`/donasi/${donationId}`);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Gagal memuat sesi pembayaran QRIS.',
      );
    } finally {
      setLoading(false);
    }
  }, [donationId, router]);

  useEffect(() => {
    void loadDonation();
  }, [loadDonation]);

  // Timer hitung mundur tiap detik (disinkronkan ke jam UTC server agar aman dari selisih jam perangkat)
  useEffect(() => {
    const id = setInterval(() => setNowMs(getServerAdjustedNowMs()), 1000);
    return () => clearInterval(id);
  }, []);

  const checkPaymentNow = useCallback(
    async (silent = false) => {
      if (checkingRef.current) return;
      checkingRef.current = true;
      if (!silent) {
        setChecking(true);
        setError(null);
      }
      try {
        const fresh = await donationApi.checkStatus(donationId);
        setDonation(fresh);
        setNowMs(getServerAdjustedNowMs());
        setError(null);
        setLastCheckedLabel(new Date().toLocaleTimeString('id-ID'));
        if (fresh.status === 'SETTLEMENT') {
          router.replace(`/donasi/${donationId}`);
        }
      } catch (err) {
        const isServerError =
          err instanceof ApiClientError && err.status >= 500;
        if (!silent || isServerError) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : 'Gagal memeriksa mutasi QRIS saat ini.',
          );
        }
      } finally {
        checkingRef.current = false;
        if (!silent) setChecking(false);
      }
    },
    [donationId, router],
  );

  // Client-polled stateless check tiap 10 detik HANYA saat checkout aktif & status PENDING
  const donationStatus = donation?.status;
  useEffect(() => {
    if (donationStatus !== 'PENDING') return;
    const pollId = setInterval(() => {
      void checkPaymentNow(true);
    }, 10_000);
    return () => clearInterval(pollId);
  }, [donationStatus, checkPaymentNow]);

  const handleCopyAmount = async () => {
    if (!donation) return;
    try {
      await navigator.clipboard.writeText(donation.grossIdr);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Abaikan jika clipboard tidak tersedia
    }
  };

  if (loading) {
    return (
      <div className="card" style={{ maxWidth: 620, margin: '0 auto' }} role="status">
        Menyiapkan kode QRIS dinamis...
      </div>
    );
  }

  if (!donation) {
    return (
      <div className="card" style={{ maxWidth: 620, margin: '0 auto' }}>
        <div className="alert alert-danger" role="alert">
          {error || 'Pesanan donasi tidak ditemukan.'}
        </div>
        <Link href="/riwayat" className="btn btn-secondary">
          ← Ke Riwayat Donasi
        </Link>
      </div>
    );
  }

  const expiresMs = donation.paymentExpiresAt
    ? new Date(donation.paymentExpiresAt).getTime()
    : 0;
  const msLeft = expiresMs > 0 ? Math.max(0, expiresMs - nowMs) : 0;
  const isExpired =
    donation.status === 'EXPIRE' ||
    (donation.status === 'PENDING' && expiresMs > 0 && msLeft === 0);
  const hasUniqueCode =
    donation.uniqueCodeIdr && donation.uniqueCodeIdr !== '0';
  const qrSrc =
    donation.qrisDataUrl ||
    donation.qrisImageUrl ||
    (donation.qrisPayload ? donationApi.getQrisSvgUrl(donation.id) : null);

  return (
    <div style={{ maxWidth: 640, margin: '0 auto', display: 'grid', gap: 18 }}>
      <section className="card" style={{ padding: 28 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            marginBottom: 14,
          }}
        >
          <span className="badge badge-success">
            <ShieldCheckIcon size={13} />
            QRIS Merchant · Verifikasi Otomatis
          </span>
          {donation.status === 'PENDING' && expiresMs > 0 && (
            <span
              className={`badge mono ${msLeft < 180_000 ? 'badge-danger' : 'badge-warning'}`}
            >
              Sisa waktu: {formatCountdown(msLeft)}
            </span>
          )}
        </div>

        <h1 style={{ margin: '0 0 6px', fontSize: '1.5rem' }}>
          Pindai QRIS untuk Menyelesaikan Sedekah
        </h1>
        <p className="muted" style={{ margin: '0 0 20px', fontSize: '0.9rem' }}>
          Kampanye: <strong style={{ color: 'var(--color-text)' }}>{donation.campaignTitle}</strong> ·{' '}
          <span className="mono">{donation.orderId}</span>
        </p>

        {error && (
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        )}

        {isExpired ? (
          <div className="alert alert-warning" role="status">
            <strong>Sesi QRIS telah berakhir.</strong> Jangan membayar kode QR
            yang kedaluwarsa. Buat pesanan baru jika ingin melanjutkan sedekah.
            <div style={{ marginTop: 12, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {donation.status === 'PENDING' && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={checking}
                  onClick={() => void checkPaymentNow(false)}
                >
                  {checking
                    ? 'Memeriksa Mutasi...'
                    : 'Sudah Sempat Bayar? Cek Mutasi Terakhir'}
                </button>
              )}
              <Link
                href={
                  donation.campaignSlug
                    ? `/kampanye/${donation.campaignSlug}`
                    : '/jelajahi'
                }
                className="btn btn-primary btn-sm"
              >
                Buat Pesanan Baru
              </Link>
            </div>
          </div>
        ) : (
          <>
            {/* KOTAK NOMINAL EXACT */}
            <div
              style={{
                background: 'linear-gradient(135deg, #ecfdf5 0%, #f0fdfa 100%)',
                border: '1.5px solid #a7f3d0',
                borderRadius: 16,
                padding: '18px 20px',
                marginBottom: 20,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div
                    style={{
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      textTransform: 'uppercase',
                      letterSpacing: '0.06em',
                      color: '#065f46',
                    }}
                  >
                    Total Bayar Tepat (Sudah Tercetak di QR)
                  </div>
                  <div
                    className="tabular"
                    style={{
                      fontSize: '1.9rem',
                      fontWeight: 800,
                      color: '#064e3b',
                      letterSpacing: '-0.03em',
                    }}
                  >
                    {formatIdrDisplay(donation.grossIdr)}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => void handleCopyAmount()}
                >
                  {copied ? 'Nominal Disalin ✓' : 'Salin Nominal'}
                </button>
              </div>

              {hasUniqueCode && (
                <div
                  style={{
                    marginTop: 10,
                    paddingTop: 10,
                    borderTop: '1px dashed rgba(6, 95, 70, 0.25)',
                    fontSize: '0.83rem',
                    color: '#065f46',
                    display: 'flex',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 8,
                  }}
                >
                  <span>
                    Nominal sedekah: <strong>{formatIdrDisplay(donation.amountIdr)}</strong>
                  </span>
                  <span>
                    Kode unik verifikasi: <strong>+{formatIdrDisplay(donation.uniqueCodeIdr!)}</strong> (ikut disedekahkan)
                  </span>
                </div>
              )}
            </div>

            {/* KARTU QR CODE */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                padding: 24,
                borderRadius: 18,
                border: '1px solid var(--color-border)',
                background: '#ffffff',
                boxShadow: 'var(--shadow-sm)',
                marginBottom: 20,
              }}
            >
              <div
                style={{
                  fontWeight: 800,
                  fontSize: '0.9rem',
                  letterSpacing: '0.08em',
                  color: 'var(--color-primary)',
                  marginBottom: 12,
                }}
              >
                QRIS · STANDAR PEMBAYARAN NASIONAL
              </div>

              {qrSrc ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={qrSrc}
                  alt={`QRIS dinamis untuk ${formatIdrDisplay(donation.grossIdr)}`}
                  style={{
                    width: 260,
                    height: 260,
                    objectFit: 'contain',
                    borderRadius: 12,
                    border: '1px solid #e2e8f0',
                    padding: 8,
                    background: '#ffffff',
                  }}
                />
              ) : (
                <div className="alert alert-warning" style={{ margin: 0 }}>
                  Gambar QRIS belum tersedia. Pastikan <code>QRIS_STATIC</code> atau{' '}
                  <code>SHOPEEPAY_GATEWAY_URL</code> sudah dikonfigurasi di server.
                </div>
              )}

              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'center',
                  gap: 6,
                  marginTop: 16,
                }}
              >
                {SUPPORTED_WALLETS.map((w) => (
                  <span key={w} className="badge badge-info">
                    {w}
                  </span>
                ))}
              </div>
            </div>

            {/* STATUS AUTO-POLLING */}
            <div
              className="alert alert-info"
              role="status"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <span>
                <CheckCircleIcon
                  size={15}
                  style={{ verticalAlign: 'text-bottom', marginRight: 6 }}
                />
                Memeriksa mutasi masuk otomatis setiap <strong>10 detik</strong>.
                {lastCheckedLabel ? ` Terakhir dicek: ${lastCheckedLabel}` : ''}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: '1 1 220px' }}
                disabled={checking}
                onClick={() => void checkPaymentNow(false)}
              >
                {checking
                  ? 'Memeriksa Mutasi QRIS...'
                  : 'Saya Sudah Bayar · Cek Status Sekarang'}
              </button>

              {(donation.qrisDataUrl || donation.qrisPayload) && (
                <a
                  href={
                    donation.qrisDataUrl ||
                    donationApi.getQrisSvgUrl(donation.id)
                  }
                  download={`qris-${donation.orderId}.${donation.qrisDataUrl ? 'png' : 'svg'}`}
                  className="btn btn-secondary"
                >
                  Unduh QRIS
                </a>
              )}

              <Link href={`/donasi/${donation.id}`} className="btn btn-secondary">
                Lihat Detail Order
              </Link>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
