'use client';

import { FormEvent, Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ApiClientError, userApi } from '@/lib/api';
import { GoogleAuthButton } from '@/components/GoogleAuthButton';
import {
  ArrowRightIcon,
  CheckCircleIcon,
  ShieldCheckIcon,
} from '@/components/Icons';

function DaftarForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next') || '/akun';

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await userApi.register({ displayName, email, password });
      const qs = new URLSearchParams({
        email: res.user.email,
        channel: res.deliveryChannel,
        ttl: String(res.otpExpiresInSeconds),
      });
      if (nextPath && nextPath !== '/akun') {
        qs.set('next', nextPath);
      }
      router.push(`/verifikasi-email?${qs.toString()}`);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Pendaftaran gagal. Silakan periksa kembali data Anda.',
      );
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <aside className="auth-promo" aria-label="Keunggulan akun Smart Sedekah">
        <div>
          <span className="hero-pill">
            <ShieldCheckIcon size={15} />
            Satu Akun · Aman &amp; Terverifikasi
          </span>
          <h2>Mulai kebaikan yang transparan dalam hitungan detik.</h2>
          <p>
            Berdonasi dengan bukti PDF resmi sekaligus ajukan kampanye bantuan
            warga dari satu akun terpadu.
          </p>
        </div>

        <ul className="auth-promo-list">
          <li>
            <CheckCircleIcon size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              <strong>Daftar instan dengan Google</strong> tanpa perlu mengingat
              kata sandi baru.
            </span>
          </li>
          <li>
            <CheckCircleIcon size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              <strong>Verifikasi OTP 6 digit via Resend</strong> menjaga kepemilikan
              email tetap aman sebelum mengajukan kampanye.
            </span>
          </li>
          <li>
            <CheckCircleIcon size={18} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              <strong>Privasi Hamba Allah terjaga</strong> — daftar nama donatur
              tidak pernah ditampilkan di halaman publik.
            </span>
          </li>
        </ul>
      </aside>

      <section className="auth-form-pane" aria-labelledby="daftar-heading">
        <div style={{ marginBottom: 20 }}>
          <h1 id="daftar-heading" style={{ margin: '0 0 6px', fontSize: '1.6rem' }}>
            Buat Akun Baru
          </h1>
          <p className="muted" style={{ margin: 0, fontSize: '0.92rem' }}>
            Pilih daftar cepat dengan Google atau gunakan alamat email aktif Anda.
          </p>
        </div>

        {error && (
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        )}

        <GoogleAuthButton
          mode="register"
          onSuccess={() => router.push(nextPath.startsWith('/') ? nextPath : '/akun')}
          onError={(msg) => setError(msg)}
        />

        <div className="auth-divider">atau daftar dengan email &amp; OTP</div>

        <form onSubmit={handleSubmit}>
          <div className="field">
            <label htmlFor="nama">Nama tampilan</label>
            <input
              id="nama"
              className="input"
              required
              minLength={2}
              autoComplete="name"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Contoh: Rani Putri"
            />
          </div>
          <div className="field">
            <label htmlFor="email">Alamat email aktif</label>
            <input
              id="email"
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
            <label htmlFor="sandi">Kata sandi</label>
            <input
              id="sandi"
              type="password"
              className="input"
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimal 8 karakter (huruf & angka)"
            />
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={submitting}
            style={{ width: '100%', padding: '12px 18px' }}
          >
            {submitting ? (
              'Mengirim Kode OTP...'
            ) : (
              <>
                Daftar &amp; Kirim Kode OTP
                <ArrowRightIcon size={17} />
              </>
            )}
          </button>
        </form>

        <p
          className="muted"
          style={{ marginTop: 20, marginBottom: 0, textAlign: 'center', fontSize: '0.9rem' }}
        >
          Sudah memiliki akun?{' '}
          <Link href="/masuk" style={{ fontWeight: 700 }}>
            Masuk sekarang
          </Link>
        </p>
      </section>
    </div>
  );
}

export default function DaftarPage() {
  return (
    <Suspense fallback={<div className="card">Memuat halaman pendaftaran...</div>}>
      <DaftarForm />
    </Suspense>
  );
}
