'use client';

import { FormEvent, Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ApiClientError, userApi } from '@/lib/api';
import { CheckCircleIcon, MailOtpIcon } from '@/components/Icons';
import { OtpInput } from '@/components/OtpInput';

function VerifyEmailForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialEmail = searchParams.get('email') || '';
  const initialToken = searchParams.get('token') || '';
  const deliveryChannel = searchParams.get('channel') || 'resend';
  const nextPath = searchParams.get('next') || '/akun';

  const [email, setEmail] = useState(initialEmail);
  const [otp, setOtp] = useState('');
  const [token, setToken] = useState(initialToken);
  const [showTokenFallback, setShowTokenFallback] = useState(
    Boolean(initialToken && !initialEmail),
  );
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(initialEmail ? 60 : 0);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldown]);

  const handleOtpSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (!email.trim()) {
      setError('Masukkan alamat email yang Anda daftarkan.');
      return;
    }
    if (otp.length !== 6) {
      setError('Masukkan lengkap 6 digit kode OTP dari email Anda.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await userApi.verifyEmail({
        email: email.trim(),
        otp,
      });
      setVerified(true);
      setMessage(res.message);
      setTimeout(() => {
        router.push(nextPath.startsWith('/') ? nextPath : '/akun');
      }, 1100);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Verifikasi kode OTP gagal.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleTokenSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await userApi.verifyEmail({ token: token.trim() });
      setVerified(true);
      setMessage(res.message);
      setTimeout(() => {
        router.push(nextPath.startsWith('/') ? nextPath : '/akun');
      }, 1100);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Verifikasi token gagal.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (!email.trim() || cooldown > 0) return;
    setError(null);
    setMessage(null);
    setResending(true);
    try {
      const res = await userApi.resendVerification(email.trim());
      setMessage(res.message);
      setOtp('');
      setCooldown(60);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Gagal mengirim ulang kode OTP.',
      );
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="card" style={{ maxWidth: 500, margin: '18px auto 0' }}>
      <div style={{ textAlign: 'center', marginBottom: 20 }}>
        <div className="icon-tile" style={{ margin: '0 auto 14px' }}>
          {verified ? <CheckCircleIcon size={24} /> : <MailOtpIcon size={24} />}
        </div>
        <h1 style={{ margin: '0 0 6px', fontSize: '1.55rem' }}>
          {verified ? 'Email Terverifikasi!' : 'Verifikasi Kode OTP Email'}
        </h1>
        <p className="muted" style={{ margin: 0, fontSize: '0.92rem' }}>
          {email ? (
            <>
              Kami telah mengirimkan 6 digit kode OTP ke{' '}
              <strong style={{ color: 'var(--color-text)' }}>{email}</strong>
              {deliveryChannel === 'resend' ? ' melalui Resend.' : '.'}
            </>
          ) : (
            'Masukkan email dan 6 digit kode OTP yang dikirim ke kotak masuk Anda.'
          )}
        </p>
        {deliveryChannel === 'console' && (
          <div className="alert alert-info" style={{ marginTop: 14, textAlign: 'left', fontSize: '0.84rem' }}>
            <strong>Mode Pengembangan Lokal:</strong> <code>RESEND_API_KEY</code> belum diisi,
            sehingga kode OTP dicetak di log terminal API (<code>[DEV MAIL] ... otp=XXXXXX</code>).
            Isi <code>RESEND_API_KEY</code> di <code>.env</code> untuk pengiriman email sungguhan via Resend.
          </div>
        )}
      </div>

      {message && (
        <div className="alert alert-success" role="status">
          {message}{' '}
          {verified && (
            <Link href="/akun" style={{ fontWeight: 700 }}>
              Masuk ke Akun →
            </Link>
          )}
        </div>
      )}
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}

      {!showTokenFallback ? (
        <form onSubmit={handleOtpSubmit}>
          <div className="field">
            <label htmlFor="otp-email">Alamat email</label>
            <input
              id="otp-email"
              type="email"
              className="input"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nama@email.com"
              disabled={verified}
            />
          </div>

          <div className="field">
            <label>Kode OTP (6 digit angka)</label>
            <OtpInput value={otp} onChange={setOtp} disabled={submitting || verified} />
            <span className="muted" style={{ fontSize: '0.8rem' }}>
              Kode OTP berlaku selama 10 menit dan dapat ditempel langsung (Ctrl+V).
            </span>
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting || verified || otp.length !== 6}
            style={{ width: '100%', padding: '12px 18px' }}
          >
            {submitting
              ? 'Memeriksa Kode OTP...'
              : verified
                ? 'Mengalihkan ke Akun...'
                : 'Verifikasi & Aktifkan Akun'}
          </button>

          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginTop: 16,
              gap: 10,
              flexWrap: 'wrap',
              fontSize: '0.86rem',
            }}
          >
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={resending || cooldown > 0 || !email.trim() || verified}
              onClick={handleResendOtp}
            >
              {resending
                ? 'Mengirim ulang...'
                : cooldown > 0
                  ? `Kirim ulang OTP (${cooldown} dtk)`
                  : 'Kirim Ulang Kode OTP'}
            </button>

            <button
              type="button"
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--color-text-muted)',
                fontWeight: 600,
                cursor: 'pointer',
                textDecoration: 'underline',
                fontSize: '0.84rem',
              }}
              onClick={() => setShowTokenFallback(true)}
            >
              Gunakan token tautan
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleTokenSubmit}>
          <div className="field">
            <label htmlFor="verify-token">Token verifikasi tautan</label>
            <input
              id="verify-token"
              className="input mono"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Tempel token dari tautan email"
            />
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting || verified}
            style={{ width: '100%' }}
          >
            {submitting ? 'Memverifikasi...' : 'Verifikasi dengan Token'}
          </button>
          <div style={{ textAlign: 'center', marginTop: 14 }}>
            <button
              type="button"
              style={{
                background: 'none',
                border: 'none',
                color: 'var(--color-primary)',
                fontWeight: 600,
                cursor: 'pointer',
                fontSize: '0.88rem',
              }}
              onClick={() => setShowTokenFallback(false)}
            >
              ← Kembali ke input kode OTP 6 digit
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function VerifikasiEmailPage() {
  return (
    <Suspense fallback={<div className="card">Memuat verifikasi email...</div>}>
      <VerifyEmailForm />
    </Suspense>
  );
}
