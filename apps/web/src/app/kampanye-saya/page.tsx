'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  formatIdrDisplay,
  type CampaignStatus,
  type CampaignSummaryDto,
  type NotificationDto,
  type UserProfileDto,
} from '@smart-sedekah/shared';
import {
  ApiClientError,
  campaignApi,
  notificationsApi,
  userApi,
} from '@/lib/api';

function statusBadgeClass(status: CampaignStatus): string {
  switch (status) {
    case 'ACTIVE':
      return 'badge badge-success';
    case 'NEEDS_REVISION':
    case 'PAUSED':
      return 'badge badge-warning';
    case 'REJECTED':
      return 'badge badge-danger';
    default:
      return 'badge badge-info';
  }
}

function statusLabel(status: CampaignStatus): string {
  const map: Record<CampaignStatus, string> = {
    DRAFT: 'Draf',
    PENDING_VERIFICATION: 'Menunggu Verifikasi',
    NEEDS_REVISION: 'Perlu Revisi',
    REJECTED: 'Ditolak',
    ACTIVE: 'Aktif',
    PAUSED: 'Dijeda (Verifikasi Ulang)',
    CLOSED: 'Selesai',
  };
  return map[status] || status;
}

export default function KampanyeSayaPage() {
  const router = useRouter();
  const [user, setUser] = useState<UserProfileDto | null>(null);
  const [campaigns, setCampaigns] = useState<CampaignSummaryDto[]>([]);
  const [notifications, setNotifications] = useState<NotificationDto[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const profile = await userApi.me();
      setUser(profile);
      const [mine, notifRes] = await Promise.all([
        campaignApi.listMine(),
        notificationsApi.list(),
      ]);
      setCampaigns(mine);
      setNotifications(notifRes.items);
      setUnreadCount(notifRes.unreadCount);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        setUser(null);
      } else {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Gagal memuat data kampanye Anda.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateDraft = async () => {
    setCreating(true);
    setError(null);
    try {
      const draft = await campaignApi.createDraft({});
      router.push(`/kampanye-saya/${draft.id}`);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Gagal membuat draf kampanye baru.',
      );
      setCreating(false);
    }
  };

  const handleMarkRead = async (notifId: string) => {
    await notificationsApi.markRead(notifId).catch(() => undefined);
    setNotifications((prev) =>
      prev.map((n) =>
        n.id === notifId ? { ...n, readAt: new Date().toISOString() } : n,
      ),
    );
    setUnreadCount((c) => Math.max(0, c - 1));
  };

  const handleMarkAllRead = async () => {
    await notificationsApi.markAllRead().catch(() => undefined);
    const now = new Date().toISOString();
    setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt || now })));
    setUnreadCount(0);
  };

  if (loading) {
    return (
      <div className="card" role="status">
        Memuat daftar kampanye dan pemberitahuan Anda...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="card">
        <h1 style={{ marginTop: 0 }}>Kampanye Saya</h1>
        <p className="muted">
          Masuk ke akun Smart Sedekah Anda untuk menyusun draf kampanye lintas perangkat,
          mengunggah 4 berkas wajib, dan memantau status verifikasi.
        </p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <Link href="/masuk" className="btn btn-primary">
            Masuk Akun
          </Link>
          <Link href="/daftar" className="btn btn-secondary">
            Daftar Akun Baru
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <section className="card">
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
            <h1 style={{ margin: 0 }}>Kampanye Saya</h1>
            <p className="muted" style={{ margin: '6px 0 0' }}>
              Draf otomatis tersimpan di server sehingga dapat dilanjutkan dari ponsel maupun komputer.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!user.emailVerified || creating}
            onClick={handleCreateDraft}
          >
            {creating ? 'Membuat Draf...' : '+ Buat Kampanye Baru'}
          </button>
        </div>

        {!user.emailVerified && (
          <div className="alert alert-warning" style={{ marginTop: 16 }} role="alert">
            <strong>Email belum terverifikasi.</strong> Sesuai kebijakan keamanan, Anda wajib memverifikasi email
            dengan kode OTP 6 digit sebelum membuat atau mengirim pengajuan kampanye.{' '}
            <Link
              href={`/verifikasi-email?email=${encodeURIComponent(user.email)}`}
              style={{ fontWeight: 700 }}
            >
              Verifikasi OTP sekarang →
            </Link>
          </div>
        )}

        {error && (
          <div className="alert alert-danger" style={{ marginTop: 16 }} role="alert">
            {error}
          </div>
        )}

        {campaigns.length === 0 ? (
          <div className="alert alert-info" style={{ marginTop: 18 }} role="status">
            <strong>Belum ada draf atau pengajuan kampanye.</strong> Klik &ldquo;Buat Kampanye Baru&rdquo;
            untuk mulai mengisi informasi, rincian anggaran, dan 4 berkas wajib secara bertahap.
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 14, marginTop: 18 }}>
            {campaigns.map((c) => (
              <article
                key={c.id}
                style={{
                  border: '1px solid var(--color-border)',
                  borderRadius: 12,
                  padding: 16,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 16,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ flex: '1 1 320px' }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className={statusBadgeClass(c.status)}>
                      {statusLabel(c.status)}
                    </span>
                    <span className="badge badge-info">Versi {c.version}</span>
                    {c.submissionNumber && (
                      <span className="muted" style={{ fontSize: '0.85rem' }}>
                        No. {c.submissionNumber}
                      </span>
                    )}
                  </div>
                  <h2 style={{ margin: '8px 0 4px', fontSize: '1.15rem' }}>
                    {c.title || '(Draf belum diberi judul)'}
                  </h2>
                  <p className="muted" style={{ margin: 0, fontSize: '0.9rem' }}>
                    Kategori: {c.category} • Target: {formatIdrDisplay(c.targetIdr)}
                    {c.lastDecisionAt &&
                      ` • Keputusan: ${new Date(c.lastDecisionAt).toLocaleString('id-ID')}`}
                  </p>
                  {c.lastPublicNote && (
                    <p
                      style={{
                        margin: '8px 0 0',
                        fontSize: '0.9rem',
                        background: 'var(--color-surface-subtle)',
                        padding: '8px 10px',
                        borderRadius: 8,
                      }}
                    >
                      <strong>Catatan terakhir:</strong> {c.lastPublicNote}
                    </p>
                  )}
                </div>

                <Link
                  href={`/kampanye-saya/${c.id}`}
                  className="btn btn-secondary"
                >
                  {c.status === 'DRAFT' || c.status === 'PAUSED'
                    ? 'Lanjutkan Editor Draf'
                    : c.status === 'NEEDS_REVISION'
                      ? 'Lihat Catatan & Revisi'
                      : 'Lihat Detail & Linimasa'}
                </Link>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="notif-heading">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            marginBottom: 12,
            flexWrap: 'wrap',
          }}
        >
          <h2 id="notif-heading" style={{ margin: 0, fontSize: '1.2rem' }}>
            Pemberitahuan Kampanye{' '}
            {unreadCount > 0 && (
              <span className="badge badge-warning" style={{ marginLeft: 6 }}>
                {unreadCount} baru
              </span>
            )}
          </h2>
          {unreadCount > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleMarkAllRead}
            >
              Tandai Semua Dibaca
            </button>
          )}
        </div>

        {notifications.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Belum ada pemberitahuan perubahan status kampanye.
          </p>
        ) : (
          <div style={{ display: 'grid', gap: 10 }}>
            {notifications.map((n) => (
              <div
                key={n.id}
                style={{
                  border: '1px solid var(--color-border)',
                  borderRadius: 10,
                  padding: 12,
                  background: n.readAt
                    ? 'var(--color-surface)'
                    : 'var(--color-primary-light)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 12,
                  alignItems: 'flex-start',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ flex: '1 1 300px' }}>
                  <strong>{n.title}</strong>
                  <p style={{ margin: '4px 0', fontSize: '0.92rem' }}>{n.message}</p>
                  <span className="muted" style={{ fontSize: '0.82rem' }}>
                    {new Date(n.createdAt).toLocaleString('id-ID')}
                  </span>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {n.type.startsWith('DONATION_') ? (
                    <Link
                      href={n.donationId ? `/donasi/${n.donationId}` : '/riwayat'}
                      className="btn btn-secondary"
                    >
                      {n.donationId ? 'Lihat Bukti' : 'Lihat Riwayat'}
                    </Link>
                  ) : n.campaignId ? (
                    <Link
                      href={`/kampanye-saya/${n.campaignId}`}
                      className="btn btn-secondary"
                    >
                      Buka
                    </Link>
                  ) : null}
                  {!n.readAt && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => handleMarkRead(n.id)}
                    >
                      Tandai Dibaca
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
