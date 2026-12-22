'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { StaffLoginChallengeDto } from '@smart-sedekah/shared';
import { adminApi, AdminApiError } from '@/lib/admin-api';
import {
  AdminBrandIcon,
  KeyMfaIcon,
  ShieldUserIcon,
} from '@/components/AdminIcons';

export default function AdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('maya.admin1@smartsedekah.local');
  const [password, setPassword] = useState('');
  const [challenge, setChallenge] = useState<StaffLoginChallengeDto | null>(
    null,
  );
  const [totpCode, setTotpCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleStepOne = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await adminApi.loginStepOne(email, password);
      setChallenge(res);
    } catch (err) {
      setError(err instanceof AdminApiError ? err.message : 'Gagal masuk staf');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStepTwo = async (e: FormEvent) => {
    e.preventDefault();
    if (!challenge) return;
    setError(null);
    setSubmitting(true);
    try {
      await adminApi.verifyMfa(challenge.challengeToken, totpCode);
      router.push('/');
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Verifikasi MFA gagal',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="admin-login-backdrop">
      <div className="admin-login-grid">
        <aside className="admin-login-brand">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 26 }}>
              <span className="sidebar-brand-mark" aria-hidden="true">
                <AdminBrandIcon size={40} />
              </span>
              <div>
                <span className="sidebar-brand-title" style={{ fontSize: '1.1rem' }}>
                  Smart Sedekah Admin
                </span>
                <span className="sidebar-brand-eyebrow">
                  Isolated Operations Portal
                </span>
              </div>
            </div>

            <h1
              style={{
                color: '#ffffff',
                fontSize: '1.65rem',
                lineHeight: 1.24,
                margin: '0 0 12px',
              }}
            >
              Kontrol verifikasi, buku kas, dan pencairan dana dalam satu konsol aman.
            </h1>
            <p style={{ color: '#cbd5e1', margin: 0, fontSize: '0.92rem' }}>
              Sesi staf dipisahkan total dari akun publik, dilindungi MFA TOTP
              6 digit, serta tercatat penuh pada log audit.
            </p>
          </div>

          <div
            style={{
              display: 'grid',
              gap: 12,
              background: 'rgba(255, 255, 255, 0.06)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              borderRadius: 16,
              padding: 18,
              fontSize: '0.84rem',
              color: '#e2e8f0',
            }}
          >
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <ShieldUserIcon size={17} style={{ color: '#5eead4', flexShrink: 0 }} />
              <span>Pemisahan wewenang Verifikator, Admin, &amp; Keuangan</span>
            </div>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <KeyMfaIcon size={17} style={{ color: '#5eead4', flexShrink: 0 }} />
              <span>Batas sesi diam 15 menit &amp; persetujuan Dual-Admin</span>
            </div>
          </div>
        </aside>

        <section className="admin-login-card" aria-labelledby="admin-login-title">
          <div className="login-stepper" aria-label="Tahap autentikasi">
            <div
              className={`login-step ${!challenge ? 'login-step-active' : ''}`}
            >
              1. Kredensial Staf
            </div>
            <div
              className={`login-step ${challenge ? 'login-step-active' : ''}`}
            >
              2. Verifikasi MFA
            </div>
          </div>

          <h2 id="admin-login-title" style={{ margin: '0 0 6px', fontSize: '1.45rem' }}>
            {!challenge ? 'Masuk Konsol Staf' : 'Konfirmasi Kode Authenticator'}
          </h2>
          <p style={{ color: '#475569', margin: '0 0 20px', fontSize: '0.9rem' }}>
            {!challenge
              ? 'Gunakan email dan kata sandi staf resmi Smart Sedekah.'
              : 'Masukkan 6 digit kode TOTP dari aplikasi Authenticator Anda.'}
          </p>

          {error && (
            <div className="alert alert-danger" role="alert">
              {error}
            </div>
          )}

          {!challenge ? (
            <form onSubmit={handleStepOne} style={{ display: 'grid', gap: 14 }}>
              <div>
                <label
                  htmlFor="staff-email"
                  style={{
                    fontWeight: 600,
                    fontSize: '0.88rem',
                    display: 'block',
                    marginBottom: 6,
                  }}
                >
                  Email Staf
                </label>
                <input
                  id="staff-email"
                  type="email"
                  className="input"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <div>
                <label
                  htmlFor="staff-password"
                  style={{
                    fontWeight: 600,
                    fontSize: '0.88rem',
                    display: 'block',
                    marginBottom: 6,
                  }}
                >
                  Kata Sandi
                </label>
                <input
                  id="staff-password"
                  type="password"
                  className="input"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan kata sandi staf"
                />
              </div>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting}
                style={{ width: '100%', padding: '12px 16px', marginTop: 4 }}
              >
                {submitting
                  ? 'Memeriksa Kredensial...'
                  : 'Lanjut ke Verifikasi MFA →'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleStepTwo} style={{ display: 'grid', gap: 14 }}>
              {challenge.mfaSetupRequired && challenge.manualSecret && (
                <div className="alert alert-warning">
                  <strong>Aktivasi MFA Pertama Kali:</strong> Tambahkan rahasia
                  berikut ke aplikasi Authenticator Anda:
                  <div
                    className="mono"
                    style={{
                      marginTop: 6,
                      wordBreak: 'break-all',
                      fontWeight: 700,
                    }}
                  >
                    {challenge.manualSecret}
                  </div>
                </div>
              )}
              <div>
                <label
                  htmlFor="mfa-code"
                  style={{
                    fontWeight: 600,
                    fontSize: '0.88rem',
                    display: 'block',
                    marginBottom: 6,
                  }}
                >
                  Kode Authenticator (6 digit TOTP)
                </label>
                <input
                  id="mfa-code"
                  className="input mono mfa-code-input"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={totpCode}
                  onChange={(e) =>
                    setTotpCode(e.target.value.replace(/[^0-9]/g, ''))
                  }
                  placeholder="000000"
                />
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={submitting || totpCode.length !== 6}
                  style={{ flex: 1, padding: '12px 16px' }}
                >
                  {submitting ? 'Memverifikasi...' : 'Verifikasi MFA & Masuk'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setChallenge(null);
                    setTotpCode('');
                    setError(null);
                  }}
                >
                  Ulangi
                </button>
              </div>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
