'use client';

import { FormEvent, useEffect, useRef, useState } from 'react';
import type { AuthProvidersDto, UserAuthResponseDto } from '@smart-sedekah/shared';
import { ApiClientError, userApi } from '@/lib/api';
import { GoogleColorIcon } from './Icons';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (opts: {
            client_id: string;
            callback: (response: { credential?: string }) => void;
          }) => void;
          renderButton: (
            parent: HTMLElement,
            options: Record<string, unknown>,
          ) => void;
        };
      };
    };
  }
}

interface GoogleAuthButtonProps {
  mode: 'register' | 'login';
  onSuccess: (res: UserAuthResponseDto) => void;
  onError: (message: string) => void;
}

const PRESET_DEV_ACCOUNTS = [
  {
    displayName: 'Rani Putri',
    email: 'rani.google@gmail.com',
    googleSub: 'dev-google-sub-rani-001',
  },
  {
    displayName: 'Yusuf Pratama',
    email: 'yusuf.google@gmail.com',
    googleSub: 'dev-google-sub-yusuf-002',
  },
];

export function GoogleAuthButton({
  mode,
  onSuccess,
  onError,
}: GoogleAuthButtonProps) {
  const [providers, setProviders] = useState<AuthProvidersDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [mockModalOpen, setMockModalOpen] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customEmail, setCustomEmail] = useState('');
  const gsiContainerRef = useRef<HTMLDivElement | null>(null);

  const envClientId = (process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '').trim();
  const activeClientId = envClientId || providers?.googleClientId || '';

  useEffect(() => {
    let active = true;
    userApi
      .getProviders()
      .then((res) => {
        if (active) setProviders(res);
      })
      .catch(() => {
        if (active) setProviders(null);
      });
    return () => {
      active = false;
    };
  }, []);

  // Muat Google Identity Services asli saat GOOGLE_CLIENT_ID terkonfigurasi
  useEffect(() => {
    if (!activeClientId || !gsiContainerRef.current) return;
    let cancelled = false;

    const mountGsi = () => {
      if (cancelled || !window.google?.accounts?.id || !gsiContainerRef.current) {
        return;
      }
      gsiContainerRef.current.innerHTML = '';
      window.google.accounts.id.initialize({
        client_id: activeClientId,
        callback: async (response) => {
          if (!response.credential) {
            onError('Gagal menerima token identitas dari Google.');
            return;
          }
          setBusy(true);
          try {
            const authRes = await userApi.googleAuth({
              idToken: response.credential,
            });
            onSuccess(authRes);
          } catch (err) {
            onError(
              err instanceof ApiClientError
                ? err.message
                : 'Autentikasi Google gagal.',
            );
          } finally {
            setBusy(false);
          }
        },
      });
      window.google.accounts.id.renderButton(gsiContainerRef.current, {
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        width: '100%',
        text: mode === 'register' ? 'signup_with' : 'signin_with',
        locale: 'id',
      });
    };

    if (window.google?.accounts?.id) {
      mountGsi();
      return () => {
        cancelled = true;
      };
    }

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[data-google-gsi="true"]',
    );
    if (existingScript) {
      existingScript.addEventListener('load', mountGsi);
      return () => {
        cancelled = true;
        existingScript.removeEventListener('load', mountGsi);
      };
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.googleGsi = 'true';
    script.onload = mountGsi;
    document.head.appendChild(script);

    return () => {
      cancelled = true;
    };
  }, [activeClientId, mode, onError, onSuccess]);

  const submitMockGoogle = async (profile: {
    email: string;
    displayName: string;
    googleSub: string;
  }) => {
    setBusy(true);
    try {
      const authRes = await userApi.googleAuth({ devMockProfile: profile });
      setMockModalOpen(false);
      onSuccess(authRes);
    } catch (err) {
      onError(
        err instanceof ApiClientError
          ? err.message
          : 'Autentikasi Google gagal.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleCustomMock = (e: FormEvent) => {
    e.preventDefault();
    const cleanEmail = customEmail.trim().toLowerCase();
    const cleanName = customName.trim();
    if (!cleanEmail || cleanName.length < 2) return;
    void submitMockGoogle({
      email: cleanEmail,
      displayName: cleanName,
      googleSub: `dev-google-${cleanEmail}`,
    });
  };

  if (activeClientId) {
    return (
      <div>
        <div
          ref={gsiContainerRef}
          style={{
            minHeight: 44,
            display: 'flex',
            justifyContent: 'center',
          }}
        />
        {busy && (
          <p className="muted" style={{ fontSize: '0.82rem', textAlign: 'center', margin: '8px 0 0' }}>
            Memverifikasi akun Google Anda...
          </p>
        )}
      </div>
    );
  }

  const canUseMock = Boolean(providers?.googleMockAllowed);
  const label =
    mode === 'register'
      ? 'Daftar cepat dengan Google'
      : 'Lanjutkan dengan Google';

  return (
    <>
      <button
        type="button"
        className="btn-google"
        disabled={busy || !canUseMock}
        onClick={() => setMockModalOpen(true)}
      >
        <GoogleColorIcon size={19} />
        <span>{busy ? 'Menghubungkan Google...' : label}</span>
      </button>
      {!canUseMock && providers && (
        <p className="muted" style={{ fontSize: '0.78rem', margin: '6px 0 0', textAlign: 'center' }}>
          Isi <code>GOOGLE_CLIENT_ID</code> &amp; <code>NEXT_PUBLIC_GOOGLE_CLIENT_ID</code> di <code>.env</code> untuk mengaktifkan Google Sign-In.
        </p>
      )}

      {mockModalOpen && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="dev-google-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMockModalOpen(false);
          }}
        >
          <div className="modal-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <GoogleColorIcon size={22} />
                <strong id="dev-google-title" style={{ fontSize: '1.05rem' }}>
                  Pilih Akun Google
                </strong>
              </div>
              <span className="badge badge-info">Simulasi Lokal</span>
            </div>
            <p className="muted" style={{ fontSize: '0.84rem', marginTop: 0 }}>
              <code>GOOGLE_CLIENT_ID</code> belum diisi, sehingga mode simulasi lokal aktif. Di produksi, isi <code>GOOGLE_CLIENT_ID</code> untuk login Google asli.
            </p>

            <div style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
              {PRESET_DEV_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  className="btn btn-secondary"
                  style={{ justifyContent: 'flex-start', padding: '10px 14px' }}
                  disabled={busy}
                  onClick={() => void submitMockGoogle(acc)}
                >
                  <span className="avatar-circle">
                    {acc.displayName.slice(0, 1).toUpperCase()}
                  </span>
                  <span style={{ textAlign: 'left' }}>
                    <strong style={{ display: 'block', fontSize: '0.9rem' }}>
                      {acc.displayName}
                    </strong>
                    <span className="muted" style={{ fontSize: '0.78rem', fontWeight: 500 }}>
                      {acc.email}
                    </span>
                  </span>
                </button>
              ))}
            </div>

            <div className="auth-divider">atau akun Google kustom</div>

            <form onSubmit={handleCustomMock}>
              <div className="field" style={{ marginBottom: 10 }}>
                <label htmlFor="mock-g-name">Nama Google</label>
                <input
                  id="mock-g-name"
                  className="input"
                  required
                  minLength={2}
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="Nama lengkap"
                />
              </div>
              <div className="field" style={{ marginBottom: 14 }}>
                <label htmlFor="mock-g-email">Email Google</label>
                <input
                  id="mock-g-email"
                  type="email"
                  className="input"
                  required
                  value={customEmail}
                  onChange={(e) => setCustomEmail(e.target.value)}
                  placeholder="nama@gmail.com"
                />
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ flex: 1 }}
                  disabled={busy}
                >
                  Lanjutkan
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setMockModalOpen(false)}
                >
                  Batal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
