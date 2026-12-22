'use client';

import { FormEvent, Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ApiClientError, userApi } from '@/lib/api';
import { GoogleAuthButton } from '@/components/GoogleAuthButton';
import {
  ArrowRightIcon,
  CheckCircleIcon,
  LockIcon,
} from '@/components/Icons';

function MasukForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next') || '/akun';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const goNext = () => {
    router.push(nextPath.startsWith('/') ? nextPath : '/akun');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await userApi.login({ email, password });
      goNext();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Gagal masuk');
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <aside className="auth-promo" aria-label="Keamanan sesi Smart Sedekah">
        <div>
          <span className="hero-pill">
            <LockIcon size={15} />
            Sesi Aman Terenkripsi
          </span>
          <h2>Selamat datang kembali di Smart Sedekah.</h2>
          <p>
            Pilihan nominal donasi Anda tetap tersimpan lintas proses masuk dan
            seluruh bukti donasi PDF tersedia kapan saja.
          </p>
        </div>

        <ul className="auth-promo-list">
          <li>
            <CheckCircleIcon size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              <strong>Masuk 1-klik dengan Google</strong> atau kombinasi email
              &amp; kata sandi Anda.
            </span>
          </li>
          <li>
            <CheckCircleIcon size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              <strong>Pelacakan penyaluran real-time</strong> untuk setiap
              kampanye yang Anda bantu.
            </span>
          </li>
        </ul>
      </aside>

      <section className="auth-form-pane" aria-labelledby="masuk-heading">
        <div style={{ marginBottom: 20 }}>
          <h1 id="masuk-heading" style={{ margin: '0 0 6px', fontSize: '1.6rem' }}>
            Masuk Akun
          </h1>
          <p className="muted" style={{ margin: 0, fontSize: '0.92rem' }}>
            Lanjutkan sedekah atau kelola pengajuan kampanye Anda.
          </p>
        </div>

        {error && (
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        )}

        <GoogleAuthButton
          mode="login"
          onSuccess={() => goNext()}
          onError={(msg) => setError(msg)}
        />

        <div className="auth-divider">atau masuk dengan email</div>

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="login-email">Alamat email</label>
            <input
              id="login-email"
              type="email"
              className="input"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nama@email.com"
            />
          </div>
          <div className="field">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label htmlFor="login-pass">Kata sandi</label>
              <Link href="/lupa-sandi" style={{ fontSize: '0.82rem', fontWeight: 600 }}>
                Lupa kata sandi?
              </Link>
            </div>
            <input
              id="login-pass"
              type="password"
              className="input"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Masukkan kata sandi Anda"
            />
          </div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting}
            style={{ width: '100%', padding: '12px 18px' }}
          >
            {submitting ? (
              'Memverifikasi...'
            ) : (
              <>
                Masuk ke Akun
                <ArrowRightIcon size={17} />
              </>
            )}
          </button>
        </form>

        <p
          className="muted"
          style={{ marginTop: 20, marginBottom: 0, textAlign: 'center', fontSize: '0.9rem' }}
        >
          Belum punya akun?{' '}
          <Link href="/daftar" style={{ fontWeight: 700 }}>
            Daftar gratis sekarang
          </Link>
        </p>
      </section>
    </div>
  );
}

export default function MasukPage() {
  return (
    <Suspense fallback={<div className="card">Memuat halaman masuk...</div>}>
      <MasukForm />
    </Suspense>
  );
}
