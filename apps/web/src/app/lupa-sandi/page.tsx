'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { ApiClientError, userApi } from '@/lib/api';
import { LockIcon } from '@/components/Icons';

export default function LupaSandiPage() {
  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSubmitting(true);
    try {
      const res = await userApi.forgotPassword(email);
      setMessage(res.message);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Permintaan gagal',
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
        <h1 style={{ margin: '0 0 6px', fontSize: '1.5rem' }}>Lupa Kata Sandi</h1>
        <p className="muted" style={{ margin: 0, fontSize: '0.92rem' }}>
          Masukkan email terdaftar. Tautan sekali pakai berlaku selama 15 menit.
        </p>
      </div>

      {message && (
        <div className="alert alert-success" role="status">
          {message}
        </div>
      )}
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="field">
          <label htmlFor="forgot-email">Alamat email</label>
          <input
            id="forgot-email"
            type="email"
            className="input"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nama@email.com"
          />
        </div>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={submitting}
          style={{ width: '100%' }}
        >
          {submitting ? 'Mengirim...' : 'Kirim Tautan Atur Ulang'}
        </button>
      </form>

      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 18, fontSize: '0.88rem' }}>
        <Link href="/masuk">← Kembali Masuk</Link>
        <Link href="/atur-ulang-sandi">Sudah punya token?</Link>
      </div>
    </div>
  );
}
