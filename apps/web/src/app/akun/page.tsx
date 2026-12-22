'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  formatIdrDisplay,
  type DonationIntent,
  type UserProfileDto,
} from '@smart-sedekah/shared';
import {
  ApiClientError,
  clearDonationIntent,
  loadDonationIntent,
  userApi,
} from '@/lib/api';
import {
  ArrowRightIcon,
  CheckCircleIcon,
  GoogleColorIcon,
  MailOtpIcon,
  ReceiptIcon,
  ShieldCheckIcon,
} from '@/components/Icons';

export default function AkunPage() {
  const [user, setUser] = useState<UserProfileDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [savedIntent, setSavedIntent] = useState<DonationIntent | null>(null);

  useEffect(() => {
    setSavedIntent(loadDonationIntent());
    userApi
      .me()
      .then((profile) => setUser(profile))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  const handleResendVerification = async () => {
    if (!user) return;
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await userApi.resendVerification(user.email);
      setStatusMessage(res.message);
    } catch (err) {
      setErrorMessage(
        err instanceof ApiClientError
          ? err.message
          : 'Gagal mengirim ulang kode OTP verifikasi',
      );
    }
  };

  const handleLogout = async () => {
    await userApi.logout().catch(() => undefined);
    setUser(null);
    setStatusMessage('Anda telah keluar dari akun.');
  };

  if (loading) {
    return (
      <div className="card" role="status">
        Memuat status akun Anda...
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {savedIntent && (
        <div className="alert alert-info" role="status">
          <strong>Pilihan donasi tersimpan:</strong>{' '}
          {savedIntent.campaignTitle || savedIntent.campaignId} sebesar{' '}
          <strong>{formatIdrDisplay(savedIntent.amountIdr)}</strong>
          {savedIntent.anonymous ? ' (sebagai Hamba Allah)' : ''}.
          <div style={{ marginTop: 10 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                clearDonationIntent();
                setSavedIntent(null);
              }}
            >
              Hapus Pilihan Tersimpan
            </button>
          </div>
        </div>
      )}

      {statusMessage && (
        <div className="alert alert-success" role="status">
          {statusMessage}
        </div>
      )}
      {errorMessage && (
        <div className="alert alert-danger" role="alert">
          {errorMessage}
        </div>
      )}

      {!user ? (
        <div className="card" style={{ textAlign: 'center', padding: '42px 28px' }}>
          <div className="icon-tile" style={{ margin: '0 auto 16px' }}>
            <ShieldCheckIcon size={24} />
          </div>
          <h1 style={{ margin: '0 0 8px', fontSize: '1.65rem' }}>
            Akun Smart Sedekah
          </h1>
          <p className="muted" style={{ maxWidth: 480, margin: '0 auto 24px' }}>
            Masuk atau daftar dengan Google / Email OTP untuk menyimpan bukti
            donasi PDF lintas perangkat dan mengajukan kampanye bantuan.
          </p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
            <Link href="/masuk" className="btn btn-primary">
              Masuk Akun
              <ArrowRightIcon size={16} />
            </Link>
            <Link href="/daftar" className="btn btn-secondary">
              Daftar Akun Baru
            </Link>
          </div>
        </div>
      ) : (
        <>
          <section className="card">
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 16,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                <span
                  className="avatar-circle"
                  style={{ width: 56, height: 56, fontSize: '1.35rem' }}
                >
                  {user.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={user.avatarUrl} alt={user.displayName} />
                  ) : (
                    user.displayName.slice(0, 1).toUpperCase()
                  )}
                </span>
                <div>
                  <h1 style={{ margin: '0 0 4px', fontSize: '1.45rem' }}>
                    {user.displayName}
                  </h1>
                  <p className="muted" style={{ margin: 0, fontSize: '0.94rem' }}>
                    {user.email}
                  </p>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
                    <span
                      className={`badge ${user.emailVerified ? 'badge-success' : 'badge-warning'}`}
                    >
                      <CheckCircleIcon size={12} />
                      {user.emailVerified
                        ? 'Email Terverifikasi'
                        : 'Menunggu Verifikasi OTP'}
                    </span>
                    <span className="badge badge-info">
                      {user.authProvider === 'GOOGLE' ? (
                        <>
                          <GoogleColorIcon size={12} />
                          Akun Google
                        </>
                      ) : (
                        <>
                          <MailOtpIcon size={12} />
                          Email &amp; Sandi
                        </>
                      )}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleLogout}
              >
                Keluar Akun
              </button>
            </div>

            {!user.emailVerified && (
              <div className="alert alert-warning" style={{ marginTop: 20, marginBottom: 0 }}>
                <strong>Verifikasi email diperlukan:</strong> Masukkan 6 digit
                kode OTP dari Resend sebelum membuat atau mengirim pengajuan kampanye.
                <div style={{ marginTop: 12, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <Link
                    href={`/verifikasi-email?email=${encodeURIComponent(user.email)}`}
                    className="btn btn-primary btn-sm"
                  >
                    Masukkan Kode OTP 6 Digit
                  </Link>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleResendVerification}
                  >
                    Kirim Ulang Kode OTP
                  </button>
                </div>
              </div>
            )}

            <dl
              style={{
                marginTop: 22,
                paddingTop: 18,
                borderTop: '1px solid var(--color-border)',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: 14,
                marginBottom: 0,
              }}
            >
              <div>
                <dt className="muted" style={{ fontSize: '0.8rem', fontWeight: 600 }}>
                  ID Akun
                </dt>
                <dd className="mono" style={{ margin: '4px 0 0', fontSize: '0.88rem' }}>
                  {user.id}
                </dd>
              </div>
              <div>
                <dt className="muted" style={{ fontSize: '0.8rem', fontWeight: 600 }}>
                  Peran Aktif
                </dt>
                <dd style={{ margin: '4px 0 0', fontWeight: 600 }}>
                  {user.roles.join(' · ')}
                </dd>
              </div>
              <div>
                <dt className="muted" style={{ fontSize: '0.8rem', fontWeight: 600 }}>
                  Bergabung Sejak
                </dt>
                <dd style={{ margin: '4px 0 0', fontWeight: 600 }}>
                  {new Date(user.createdAt).toLocaleDateString('id-ID', {
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                  })}
                </dd>
              </div>
            </dl>
          </section>

          <section className="grid-2">
            <Link
              href="/riwayat"
              className="card-interactive"
              style={{ textDecoration: 'none', color: 'inherit' }}
            >
              <div className="icon-tile">
                <ReceiptIcon size={22} />
              </div>
              <h2 style={{ margin: '0 0 6px', fontSize: '1.12rem' }}>
                Riwayat &amp; Bukti Donasi
              </h2>
              <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
                Pantau status transaksi QRIS dan unduh bukti donasi resmi
                berformat PDF kapan saja.
              </p>
            </Link>

            <Link
              href="/kampanye-saya"
              className="card-interactive"
              style={{ textDecoration: 'none', color: 'inherit' }}
            >
              <div className="icon-tile">
                <ShieldCheckIcon size={22} />
              </div>
              <h2 style={{ margin: '0 0 6px', fontSize: '1.12rem' }}>
                Kampanye Saya
              </h2>
              <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
                Kelola draf penggalangan dana lintas perangkat, unggah 4 berkas
                wajib, dan laporkan penggunaan dana.
              </p>
            </Link>
          </section>
        </>
      )}
    </div>
  );
}
