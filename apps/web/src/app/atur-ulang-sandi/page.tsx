'use client';

import { FormEvent, Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ApiClientError, userApi } from '@/lib/api';
import { LockIcon } from '@/components/Icons';

function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const [token, setToken] = useState(searchParams.get('token') || '');
  const [newPassword, setNewPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await userApi.resetPassword(token, newPassword);
      setMessage(res.message);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Gagal mengatur ulang sandi',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="card" style={{ maxWidth: 460, margin: '20px auto 0' }}>
      <div style={{ textAlign: 'center', marginBottom: 18 }}>
        <div className="icon-tile" style={{ margin: '0 auto 12px' }}>
          <LockIcon size={22} />
        </div>
        <h1 style={{ margin: '0 0 6px', fontSize: '1.5rem' }}>
          Atur Ulang Kata Sandi
        </h1>
        <p className="muted" style={{ margin: 0, fontSize: '0.92rem' }}>
          Setelah berhasil, seluruh sesi di perangkat lain akan otomatis dicabut.
        </p>
      </div>

      {message && (
        <div className="alert alert-success" role="status">
          {message}{' '}
          <Link href="/masuk" style={{ fontWeight: 700 }}>
            Masuk sekarang →
          </Link>
        </div>
      )}
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="field">
          <label htmlFor="reset-token">Token atur ulang</label>
          <input
            id="reset-token"
            className="input mono"
            required
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="Tempel token dari email Anda"
          />
        </div>
        <div className="field">
          <label htmlFor="new-pass">
            Kata sandi baru (min. 8 karakter, huruf &amp; angka)
          </label>
          <input
            id="new-pass"
            type="password"
            className="input"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
        </div>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={submitting}
          style={{ width: '100%' }}
        >
          {submitting ? 'Menyimpan...' : 'Simpan Kata Sandi Baru'}
        </button>
      </form>
    </div>
  );
}

export default function AturUlangSandiPage() {
  return (
    <Suspense fallback={<div className="card">Memuat formulir...</div>}>
      <ResetPasswordForm />
    </Suspense>
  );
}
