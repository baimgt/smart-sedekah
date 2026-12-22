'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  STAFF_ROLES,
  type AuditLogDto,
  type RoleChangeRequestDto,
  type StaffPermission,
  type StaffProfileDto,
  type StaffRole,
  type UserProfileDto,
} from '@smart-sedekah/shared';
import { adminApi, AdminApiError } from '@/lib/admin-api';
import { AbuseReportsPanel } from '@/components/AbuseReportsPanel';
import {
  ActivityAuditIcon,
  AdminBrandIcon,
  AlertFlagIcon,
  BanknoteIcon,
  BarChartIcon,
  ClipboardCheckIcon,
  CreditCardIcon,
  LogOutIcon,
  SearchIcon,
  ShieldUserIcon,
  SlidersControlIcon,
  UsersIcon,
} from '@/components/AdminIcons';
import { CampaignQueuePanel } from '@/components/CampaignQueuePanel';
import { PayoutsPanel } from '@/components/PayoutsPanel';
import { ReportsPanel } from '@/components/ReportsPanel';
import { SystemReadinessPanel } from '@/components/SystemReadinessPanel';
import { TransactionsPanel } from '@/components/TransactionsPanel';

type AdminTab =
  | 'users'
  | 'staff'
  | 'audit'
  | 'queue'
  | 'abuse'
  | 'transactions'
  | 'payouts'
  | 'reports'
  | 'system';

const TAB_META: Record<AdminTab, { title: string; subtitle: string }> = {
  users: {
    title: 'Pengguna Publik',
    subtitle: 'Kelola akun donatur & penggalang, penangguhan beralasan, serta pencabutan sesi',
  },
  staff: {
    title: 'Staf & Dual-Admin',
    subtitle: 'Pemisahan wewenang (SoD) dan persetujuan perubahan peran oleh dua Admin berbeda',
  },
  audit: {
    title: 'Riwayat Audit',
    subtitle: 'Jejak akses administratif, penolakan wewenang, dan redaksi PII otomatis',
  },
  queue: {
    title: 'Antrean Verifikasi Kampanye',
    subtitle: 'Pratinjau dokumen ber-watermark ≤60 detik, rekomendasi Verifikator & keputusan Admin',
  },
  abuse: {
    title: 'Kasus Penyalahgunaan & Jeda',
    subtitle: 'Penanganan laporan masyarakat, jeda darurat kampanye, dan pemulihan teraudit',
  },
  transactions: {
    title: 'Transaksi & Buku Kas',
    subtitle: 'Pemantauan transaksi QRIS real-time (SSE), pengecekan mutasi, dan resolusi selisih',
  },
  payouts: {
    title: 'Pencairan & Rekonsiliasi',
    subtitle: 'Pencairan manual dual-control, reservasi saldo atomik, dan rekonsiliasi harian',
  },
  reports: {
    title: 'Laporan & Grafik Operasional',
    subtitle: 'Tren donasi harian, uraian transaksi, dan persetujuan laporan penggunaan dana',
  },
  system: {
    title: 'Kesiapan Pilot & Kill Switch',
    subtitle: 'Tombol penghentian layanan terpisah, register keputusan PRD 7.1, dan 6 KPI non-PII',
  },
};

export default function AdminDashboardPage() {
  const router = useRouter();
  const [me, setMe] = useState<StaffProfileDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<AdminTab>('users');
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'danger';
    text: string;
  } | null>(null);

  // Pencarian global berbasis ID/email
  const [searchIdQuery, setSearchIdQuery] = useState('');

  // A05 Pengguna
  const [users, setUsers] = useState<UserProfileDto[]>([]);
  const [suspendReasons, setSuspendReasons] = useState<Record<string, string>>(
    {},
  );

  // A05 Staf & Dual-Admin
  const [staffList, setStaffList] = useState<StaffProfileDto[]>([]);
  const [roleRequests, setRoleRequests] = useState<RoleChangeRequestDto[]>([]);
  const [targetStaffId, setTargetStaffId] = useState('');
  const [requestedRole, setRequestedRole] = useState<StaffRole>('VERIFIER');
  const [roleChangeReason, setRoleChangeReason] = useState('');

  // A05 Audit
  const [auditLogs, setAuditLogs] = useState<AuditLogDto[]>([]);
  const [auditOutcomeFilter, setAuditOutcomeFilter] = useState('');

  const hasPerm = useCallback(
    (perm: StaffPermission) => Boolean(me?.permissions.includes(perm)),
    [me],
  );

  const loadDataForTab = useCallback(
    async (tab: AdminTab, q = '') => {
      try {
        if (tab === 'users' && hasPerm('users:read')) {
          const res = await adminApi.searchUsers(q);
          setUsers(res.items);
        } else if (tab === 'staff' && hasPerm('staff:read')) {
          const [sList, reqList] = await Promise.all([
            adminApi.listStaff(),
            adminApi.listRoleRequests(),
          ]);
          setStaffList(sList);
          setRoleRequests(reqList);
        } else if (tab === 'audit' && hasPerm('audit:read')) {
          const res = await adminApi.queryAuditLogs({
            outcome: auditOutcomeFilter || undefined,
          });
          setAuditLogs(res.items);
        }
      } catch (err) {
        if (err instanceof AdminApiError && err.status === 401) {
          router.push('/masuk');
          return;
        }
        setFeedback({
          type: 'danger',
          text:
            err instanceof AdminApiError ? err.message : 'Gagal memuat data',
        });
      }
    },
    [auditOutcomeFilter, hasPerm, router],
  );

  useEffect(() => {
    adminApi
      .me()
      .then((profile) => {
        setMe(profile);
        if (profile.permissions.includes('users:read')) {
          setActiveTab('users');
        } else if (profile.permissions.includes('queue:read')) {
          setActiveTab('queue');
        } else if (profile.permissions.includes('transactions:read')) {
          setActiveTab('transactions');
        } else {
          setActiveTab('payouts');
        }
      })
      .catch(() => {
        router.push('/masuk');
      })
      .finally(() => setLoading(false));
  }, [router]);

  useEffect(() => {
    if (me) {
      void loadDataForTab(activeTab, searchIdQuery);
    }
  }, [me, activeTab, loadDataForTab, searchIdQuery]);

  const handleGlobalSearch = (e: FormEvent) => {
    e.preventDefault();
    if (
      (activeTab === 'queue' && hasPerm('queue:read')) ||
      (activeTab === 'transactions' && hasPerm('transactions:read')) ||
      (activeTab === 'payouts' && hasPerm('payouts:read')) ||
      (activeTab === 'abuse' && hasPerm('reports:read'))
    ) {
      return;
    }
    if (hasPerm('users:read')) {
      setActiveTab('users');
      void loadDataForTab('users', searchIdQuery);
    } else if (hasPerm('transactions:read')) {
      setActiveTab('transactions');
    } else if (hasPerm('queue:read')) {
      setActiveTab('queue');
    }
  };

  const handleSuspendOrRestore = async (user: UserProfileDto) => {
    const reason = (suspendReasons[user.id] || '').trim();
    setFeedback(null);
    try {
      if (user.status === 'ACTIVE') {
        await adminApi.suspendUser(user.id, reason);
        setFeedback({
          type: 'success',
          text: `Akun ${user.email} ditangguhkan & seluruh sesi dicabut.`,
        });
      } else {
        await adminApi.restoreUser(
          user.id,
          reason || 'Dipulihkan setelah verifikasi',
        );
        setFeedback({
          type: 'success',
          text: `Akun ${user.email} berhasil dipulihkan.`,
        });
      }
      await loadDataForTab('users', searchIdQuery);
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Tindakan gagal',
      });
    }
  };

  const handleRevokeUserSessions = async (userId: string) => {
    setFeedback(null);
    try {
      const res = await adminApi.revokeUserSessions(userId);
      setFeedback({ type: 'success', text: res.message });
    } catch (err) {
      setFeedback({
        type: 'danger',
        text:
          err instanceof AdminApiError ? err.message : 'Gagal mencabut sesi',
      });
    }
  };

  const handleCreateRoleRequest = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await adminApi.createRoleRequest(
        targetStaffId,
        [requestedRole],
        roleChangeReason,
      );
      setFeedback({
        type: 'success',
        text: 'Permintaan perubahan peran dibuat. Menunggu persetujuan Admin kedua yang berbeda.',
      });
      setRoleChangeReason('');
      await loadDataForTab('staff');
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Pengajuan ditolak',
      });
    }
  };

  const handleDecideRoleRequest = async (
    requestId: string,
    action: 'APPROVE' | 'REJECT',
  ) => {
    setFeedback(null);
    try {
      await adminApi.decideRoleRequest(requestId, action);
      setFeedback({
        type: 'success',
        text:
          action === 'APPROVE'
            ? 'Perubahan peran disetujui & sesi lama target dicabut otomatis.'
            : 'Permintaan perubahan peran ditolak.',
      });
      await loadDataForTab('staff');
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Keputusan ditolak',
      });
    }
  };

  const handleLogout = async () => {
    await adminApi.logout();
    router.push('/masuk');
  };

  if (loading || !me) {
    return (
      <main
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#475569',
          fontWeight: 600,
        }}
        role="status"
      >
        Memeriksa sesi administratif staf...
      </main>
    );
  }

  const meta = TAB_META[activeTab];
  const activeUsersCount = users.filter((u) => u.status === 'ACTIVE').length;
  const suspendedUsersCount = users.filter((u) => u.status !== 'ACTIVE').length;
  const verifiedUsersCount = users.filter((u) => u.emailVerified).length;
  const pendingRoleReqCount = roleRequests.filter(
    (r) => r.status === 'PENDING',
  ).length;
  const deniedAuditCount = auditLogs.filter((l) => l.outcome === 'DENIED').length;

  return (
    <div className="admin-shell">
      <aside className="sidebar" aria-label="Menu operasional berdasarkan izin">
        <div className="sidebar-brand">
          <span className="sidebar-brand-mark" aria-hidden="true">
            <AdminBrandIcon size={20} />
          </span>
          <div>
            <span className="sidebar-brand-title">Smart Sedekah</span>
            <span className="sidebar-brand-eyebrow">Operations Console</span>
          </div>
        </div>

        <nav className="sidebar-nav">
          {(hasPerm('users:read') ||
            hasPerm('staff:read') ||
            hasPerm('audit:read')) && (
            <div className="sidebar-group">
              <div className="sidebar-group-label">Akses &amp; Keamanan</div>
              {hasPerm('users:read') && (
                <button
                  type="button"
                  className="sidebar-btn"
                  aria-current={activeTab === 'users' ? 'page' : undefined}
                  onClick={() => setActiveTab('users')}
                >
                  <UsersIcon />
                  <span>Pengguna Publik</span>
                </button>
              )}
              {hasPerm('staff:read') && (
                <button
                  type="button"
                  className="sidebar-btn"
                  aria-current={activeTab === 'staff' ? 'page' : undefined}
                  onClick={() => setActiveTab('staff')}
                >
                  <ShieldUserIcon />
                  <span>Staf &amp; Dual-Admin</span>
                </button>
              )}
              {hasPerm('audit:read') && (
                <button
                  type="button"
                  className="sidebar-btn"
                  aria-current={activeTab === 'audit' ? 'page' : undefined}
                  onClick={() => setActiveTab('audit')}
                >
                  <ActivityAuditIcon />
                  <span>Riwayat Audit</span>
                </button>
              )}
            </div>
          )}

          {(hasPerm('queue:read') || hasPerm('reports:read')) && (
            <div className="sidebar-group">
              <div className="sidebar-group-label">Verifikasi &amp; Moderasi</div>
              {hasPerm('queue:read') && (
                <button
                  type="button"
                  className="sidebar-btn"
                  aria-current={activeTab === 'queue' ? 'page' : undefined}
                  onClick={() => setActiveTab('queue')}
                >
                  <ClipboardCheckIcon />
                  <span>Antrean Verifikasi</span>
                </button>
              )}
              {hasPerm('reports:read') && (
                <button
                  type="button"
                  className="sidebar-btn"
                  aria-current={activeTab === 'abuse' ? 'page' : undefined}
                  onClick={() => setActiveTab('abuse')}
                >
                  <AlertFlagIcon />
                  <span>Kasus &amp; Jeda</span>
                </button>
              )}
            </div>
          )}

          {(hasPerm('transactions:read') ||
            hasPerm('payouts:read') ||
            hasPerm('reports:read')) && (
            <div className="sidebar-group">
              <div className="sidebar-group-label">Keuangan &amp; Laporan</div>
              {hasPerm('transactions:read') && (
                <button
                  type="button"
                  className="sidebar-btn"
                  aria-current={
                    activeTab === 'transactions' ? 'page' : undefined
                  }
                  onClick={() => setActiveTab('transactions')}
                >
                  <CreditCardIcon />
                  <span>Transaksi &amp; Buku</span>
                </button>
              )}
              {hasPerm('payouts:read') && (
                <button
                  type="button"
                  className="sidebar-btn"
                  aria-current={activeTab === 'payouts' ? 'page' : undefined}
                  onClick={() => setActiveTab('payouts')}
                >
                  <BanknoteIcon />
                  <span>Pencairan &amp; Rekonsiliasi</span>
                </button>
              )}
              {hasPerm('reports:read') && (
                <button
                  type="button"
                  className="sidebar-btn"
                  aria-current={activeTab === 'reports' ? 'page' : undefined}
                  onClick={() => setActiveTab('reports')}
                >
                  <BarChartIcon />
                  <span>Laporan &amp; Grafik</span>
                </button>
              )}
            </div>
          )}

          {hasPerm('system:read') && (
            <div className="sidebar-group">
              <div className="sidebar-group-label">Pilot &amp; Kontrol</div>
              <button
                type="button"
                className="sidebar-btn"
                aria-current={activeTab === 'system' ? 'page' : undefined}
                onClick={() => setActiveTab('system')}
              >
                <SlidersControlIcon />
                <span>Kesiapan &amp; Kontrol</span>
              </button>
            </div>
          )}
        </nav>

        <div className="sidebar-profile">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="staff-avatar" aria-hidden="true">
              {me.displayName.slice(0, 2).toUpperCase()}
            </span>
            <div style={{ minWidth: 0 }}>
              <strong
                style={{
                  display: 'block',
                  fontSize: '0.88rem',
                  color: '#ffffff',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {me.displayName}
              </strong>
              <span
                style={{
                  display: 'block',
                  fontSize: '0.74rem',
                  color: '#94a3b8',
                }}
              >
                {me.roles.join(' · ')}
              </span>
            </div>
          </div>
          <div style={{ fontSize: '0.74rem', color: '#94a3b8' }}>
            Batas sesi diam otomatis:{' '}
            <strong style={{ color: '#e2e8f0' }}>
              {Math.round(me.idleTimeoutSeconds / 60)} menit
            </strong>
          </div>
          <button
            type="button"
            className="btn-sidebar-logout"
            onClick={handleLogout}
          >
            <LogOutIcon />
            <span>Keluar Sesi Staf</span>
          </button>
        </div>
      </aside>

      <div className="content-column">
        <div className="admin-topbar-wrap">
          <header className="admin-topbar">
            <div>
              <h1 className="topbar-title">{meta.title}</h1>
              <p className="topbar-sub">{meta.subtitle}</p>
            </div>

            <form onSubmit={handleGlobalSearch} className="search-wrap">
              <label
                htmlFor="global-id-search"
                style={{ position: 'absolute', left: -9999 }}
              >
                Cari berdasarkan ID atau email
              </label>
              <SearchIcon className="search-icon" />
              <input
                id="global-id-search"
                className="input"
                style={{ paddingLeft: 38, borderRadius: 999 }}
                value={searchIdQuery}
                onChange={(e) => setSearchIdQuery(e.target.value)}
                placeholder="Cari ID akun, kampanye, order, atau email..."
              />
              <button
                type="submit"
                className="btn btn-primary"
                style={{ borderRadius: 999 }}
              >
                Cari
              </button>
            </form>

            <span className="badge badge-success">
              <span className="live-dot" aria-hidden="true" />
              MFA Terverifikasi
            </span>
          </header>
        </div>

        <main className="main-area">
          <section className="admin-hero-banner" aria-label="Ringkasan konsol staf">
            <div className="admin-hero-content">
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                  marginBottom: 8,
                }}
              >
                <span
                  className="badge"
                  style={{
                    background: 'rgba(94, 234, 212, 0.18)',
                    color: '#99f6e4',
                    border: '1px solid rgba(94, 234, 212, 0.35)',
                  }}
                >
                  <span className="live-dot" aria-hidden="true" />
                  Konsol Aktif
                </span>
                {me.roles.map((r) => (
                  <span
                    key={r}
                    className="badge"
                    style={{
                      background: 'rgba(255, 255, 255, 0.14)',
                      color: '#f8fafc',
                      border: '1px solid rgba(255, 255, 255, 0.22)',
                    }}
                  >
                    {r}
                  </span>
                ))}
              </div>
              <h2
                style={{
                  margin: '0 0 4px',
                  fontSize: '1.35rem',
                  color: '#ffffff',
                }}
              >
                Selamat datang, {me.displayName}
              </h2>
              <p
                style={{
                  margin: 0,
                  fontSize: '0.88rem',
                  color: 'rgba(226, 232, 240, 0.88)',
                }}
              >
                Akses cepat operasional sesuai pemisahan wewenang (SoD) &amp;
                audit real-time.
              </p>
            </div>

            <div className="admin-hero-actions">
              {hasPerm('queue:read') && (
                <button
                  type="button"
                  className={`btn-hero-glass ${activeTab === 'queue' ? 'btn-hero-glass-active' : ''}`}
                  onClick={() => setActiveTab('queue')}
                >
                  <ClipboardCheckIcon />
                  <span>Kampanye &amp; Foto</span>
                </button>
              )}
              {hasPerm('users:read') && (
                <button
                  type="button"
                  className={`btn-hero-glass ${activeTab === 'users' ? 'btn-hero-glass-active' : ''}`}
                  onClick={() => setActiveTab('users')}
                >
                  <UsersIcon />
                  <span>Pengguna</span>
                </button>
              )}
              {hasPerm('transactions:read') && (
                <button
                  type="button"
                  className={`btn-hero-glass ${activeTab === 'transactions' ? 'btn-hero-glass-active' : ''}`}
                  onClick={() => setActiveTab('transactions')}
                >
                  <CreditCardIcon />
                  <span>Transaksi QRIS</span>
                </button>
              )}
              {hasPerm('reports:read') && (
                <button
                  type="button"
                  className={`btn-hero-glass ${activeTab === 'reports' ? 'btn-hero-glass-active' : ''}`}
                  onClick={() => setActiveTab('reports')}
                >
                  <BarChartIcon />
                  <span>Laporan</span>
                </button>
              )}
              {hasPerm('system:read') && (
                <button
                  type="button"
                  className={`btn-hero-glass ${activeTab === 'system' ? 'btn-hero-glass-active' : ''}`}
                  onClick={() => setActiveTab('system')}
                >
                  <SlidersControlIcon />
                  <span>Kill Switch</span>
                </button>
              )}
            </div>
          </section>

          {feedback && (
            <div
              className={`alert ${
                feedback.type === 'success' ? 'alert-success' : 'alert-danger'
              }`}
              role={feedback.type === 'danger' ? 'alert' : 'status'}
            >
              {feedback.text}
            </div>
          )}

          {activeTab === 'users' && hasPerm('users:read') && (
            <>
              <div className="kpi-strip">
                <div className="kpi-card">
                  <div className="kpi-label">Total Akun Ditemukan</div>
                  <div className="kpi-value">{users.length}</div>
                  <div className="kpi-sub">Hasil kueri pengguna publik</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Akun Aktif</div>
                  <div className="kpi-value" style={{ color: '#065f46' }}>
                    {activeUsersCount}
                  </div>
                  <div className="kpi-sub">
                    {verifiedUsersCount} sudah verifikasi email
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Ditangguhkan</div>
                  <div className="kpi-value" style={{ color: '#991b1b' }}>
                    {suspendedUsersCount}
                  </div>
                  <div className="kpi-sub">Sesi dicabut &amp; login diblokir</div>
                </div>
              </div>

              <section className="card">
                <div style={{ marginBottom: 16 }}>
                  <h2 style={{ margin: '0 0 4px', fontSize: '1.15rem' }}>
                    Direktori Akun Pengguna
                  </h2>
                  <p style={{ margin: 0, fontSize: '0.86rem', color: '#475569' }}>
                    Setiap tindakan penangguhan atau pemulihan wajib menyertakan
                    alasan dan dicatat otomatis ke riwayat audit.
                  </p>
                </div>

                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Akun &amp; ID</th>
                        <th>Verifikasi &amp; Status</th>
                        <th>Tindakan (Wajib Alasan)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.length === 0 ? (
                        <tr>
                          <td colSpan={3} style={{ textAlign: 'center', padding: 28, color: '#64748b' }}>
                            Tidak ada akun pengguna yang cocok dengan pencarian Anda.
                          </td>
                        </tr>
                      ) : (
                        users.map((u) => (
                          <tr key={u.id}>
                            <td>
                              <strong>{u.displayName}</strong>
                              <div style={{ color: '#475569', fontSize: '0.85rem' }}>
                                {u.email}
                              </div>
                              <div className="mono" style={{ color: '#64748b', marginTop: 2 }}>
                                {u.id}
                              </div>
                            </td>
                            <td>
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-start' }}>
                                <span
                                  className={`badge ${
                                    u.status === 'ACTIVE'
                                      ? 'badge-success'
                                      : 'badge-danger'
                                  }`}
                                >
                                  {u.status}
                                </span>
                                <span
                                  className={`badge ${
                                    u.emailVerified
                                      ? 'badge-info'
                                      : 'badge-warning'
                                  }`}
                                >
                                  {u.emailVerified
                                    ? u.authProvider === 'GOOGLE'
                                      ? 'Google Verified'
                                      : 'OTP Verified'
                                    : 'Belum Verifikasi'}
                                </span>
                              </div>
                            </td>
                            <td>
                              <div
                                style={{
                                  display: 'flex',
                                  gap: 8,
                                  flexWrap: 'wrap',
                                  alignItems: 'center',
                                }}
                              >
                                <input
                                  className="input"
                                  style={{ maxWidth: 250 }}
                                  placeholder="Alasan wajib (min. 10 karakter)"
                                  value={suspendReasons[u.id] || ''}
                                  onChange={(e) =>
                                    setSuspendReasons((prev) => ({
                                      ...prev,
                                      [u.id]: e.target.value,
                                    }))
                                  }
                                />
                                <button
                                  type="button"
                                  className={`btn ${
                                    u.status === 'ACTIVE'
                                      ? 'btn-danger'
                                      : 'btn-primary'
                                  }`}
                                  onClick={() => handleSuspendOrRestore(u)}
                                >
                                  {u.status === 'ACTIVE'
                                    ? 'Tangguhkan'
                                    : 'Pulihkan'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  onClick={() => handleRevokeUserSessions(u.id)}
                                >
                                  Cabut Sesi
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {activeTab === 'staff' && hasPerm('staff:read') && (
            <>
              <div className="kpi-strip">
                <div className="kpi-card">
                  <div className="kpi-label">Total Staf Terdaftar</div>
                  <div className="kpi-value">{staffList.length}</div>
                  <div className="kpi-sub">Terisolasi dari koleksi pengguna</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Permintaan Peran Pending</div>
                  <div className="kpi-value" style={{ color: '#92400e' }}>
                    {pendingRoleReqCount}
                  </div>
                  <div className="kpi-sub">Menunggu persetujuan Admin kedua</div>
                </div>
              </div>

              <section className="card">
                <h2 style={{ marginTop: 0, fontSize: '1.15rem' }}>
                  Daftar Staf &amp; Pemisahan Wewenang (SoD)
                </h2>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Staf</th>
                        <th>Peran Aktif</th>
                        <th>MFA</th>
                        <th>Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {staffList.map((s) => (
                        <tr key={s.id}>
                          <td>
                            <strong>{s.displayName}</strong>
                            <div style={{ color: '#475569', fontSize: '0.85rem' }}>
                              {s.email}
                            </div>
                            <div className="mono" style={{ color: '#64748b' }}>
                              {s.id}
                            </div>
                          </td>
                          <td>
                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                              {s.roles.map((r) => (
                                <span key={r} className="badge badge-info">
                                  {r}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td>
                            <span className="badge badge-success">
                              {s.mfaEnabled ? 'Aktif' : 'Belum'}
                            </span>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={async () => {
                                await adminApi.revokeStaffSessions(s.id);
                                setFeedback({
                                  type: 'success',
                                  text: `Sesi staf ${s.email} dicabut.`,
                                });
                              }}
                            >
                              Cabut Sesi
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="card">
                <h2 style={{ marginTop: 0, fontSize: '1.15rem' }}>
                  Ajukan Perubahan Peran Staf (Wajib Dual-Admin)
                </h2>
                <form
                  onSubmit={handleCreateRoleRequest}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: 12,
                    alignItems: 'end',
                  }}
                >
                  <select
                    className="input"
                    required
                    value={targetStaffId}
                    onChange={(e) => setTargetStaffId(e.target.value)}
                  >
                    <option value="">
                      -- Pilih staf target (bukan diri sendiri) --
                    </option>
                    {staffList
                      .filter((s) => s.id !== me.id)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.displayName} ({s.roles.join(', ')})
                        </option>
                      ))}
                  </select>
                  <select
                    className="input"
                    value={requestedRole}
                    onChange={(e) =>
                      setRequestedRole(e.target.value as StaffRole)
                    }
                  >
                    {STAFF_ROLES.map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>
                  <input
                    className="input"
                    required
                    minLength={10}
                    value={roleChangeReason}
                    onChange={(e) => setRoleChangeReason(e.target.value)}
                    placeholder="Alasan perubahan peran (min. 10 karakter)"
                  />
                  <button type="submit" className="btn btn-primary">
                    Ajukan Perubahan Peran
                  </button>
                </form>

                <h3 style={{ marginTop: 26, fontSize: '1.02rem' }}>
                  Antrean Persetujuan Dual-Admin
                </h3>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Target</th>
                        <th>Perubahan Peran</th>
                        <th>Alasan &amp; Status</th>
                        <th>Keputusan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {roleRequests.length === 0 ? (
                        <tr>
                          <td colSpan={4} style={{ textAlign: 'center', padding: 24, color: '#64748b' }}>
                            Belum ada permintaan perubahan peran.
                          </td>
                        </tr>
                      ) : (
                        roleRequests.map((reqItem) => (
                          <tr key={reqItem.id}>
                            <td>
                              {reqItem.targetStaffEmail || reqItem.targetStaffId}
                            </td>
                            <td>
                              {reqItem.previousRoles.join(', ')} →{' '}
                              <strong>
                                {reqItem.requestedRoles.join(', ')}
                              </strong>
                            </td>
                            <td>
                              <div style={{ marginBottom: 4 }}>
                                {reqItem.reason}
                              </div>
                              <span
                                className={`badge ${
                                  reqItem.status === 'APPROVED'
                                    ? 'badge-success'
                                    : reqItem.status === 'REJECTED'
                                      ? 'badge-danger'
                                      : 'badge-warning'
                                }`}
                              >
                                {reqItem.status}
                              </span>
                            </td>
                            <td>
                              {reqItem.status === 'PENDING' &&
                              reqItem.requestedByStaffId !== me.id ? (
                                <div style={{ display: 'flex', gap: 6 }}>
                                  <button
                                    type="button"
                                    className="btn btn-primary"
                                    onClick={() =>
                                      handleDecideRoleRequest(
                                        reqItem.id,
                                        'APPROVE',
                                      )
                                    }
                                  >
                                    Setujui
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-danger"
                                    onClick={() =>
                                      handleDecideRoleRequest(
                                        reqItem.id,
                                        'REJECT',
                                      )
                                    }
                                  >
                                    Tolak
                                  </button>
                                </div>
                              ) : (
                                <span
                                  style={{
                                    color: '#64748b',
                                    fontSize: '0.84rem',
                                  }}
                                >
                                  {reqItem.status === 'PENDING'
                                    ? 'Menunggu Admin lain'
                                    : 'Selesai'}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {activeTab === 'audit' && hasPerm('audit:read') && (
            <>
              <div className="kpi-strip">
                <div className="kpi-card">
                  <div className="kpi-label">Entri Ditampilkan</div>
                  <div className="kpi-value">{auditLogs.length}</div>
                  <div className="kpi-sub">PII tersamarkan otomatis</div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Percobaan Ditolak (DENIED)</div>
                  <div className="kpi-value" style={{ color: '#991b1b' }}>
                    {deniedAuditCount}
                  </div>
                  <div className="kpi-sub">Termasuk akses lintas-batas API</div>
                </div>
              </div>

              <section className="card">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: 16,
                    flexWrap: 'wrap',
                    gap: 10,
                  }}
                >
                  <h2 style={{ margin: 0, fontSize: '1.15rem' }}>
                    Log Audit &amp; Akses Ditolak
                  </h2>
                  <select
                    className="input"
                    style={{ width: 200 }}
                    value={auditOutcomeFilter}
                    onChange={(e) => setAuditOutcomeFilter(e.target.value)}
                  >
                    <option value="">Semua hasil</option>
                    <option value="SUCCESS">SUCCESS</option>
                    <option value="DENIED">DENIED</option>
                    <option value="ERROR">ERROR</option>
                  </select>
                </div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Waktu &amp; Request ID</th>
                        <th>Aktor</th>
                        <th>Aksi &amp; Sumber Daya</th>
                        <th>Hasil &amp; Alasan</th>
                      </tr>
                    </thead>
                    <tbody>
                      {auditLogs.map((log) => (
                        <tr key={log.id}>
                          <td>
                            <div>
                              {new Date(log.createdAt).toLocaleString('id-ID')}
                            </div>
                            <div className="mono" style={{ color: '#64748b' }}>
                              {log.requestId}
                            </div>
                          </td>
                          <td>
                            <span className="badge badge-info">
                              {log.actorType}
                            </span>
                            <div
                              className="mono"
                              style={{ color: '#64748b', marginTop: 4 }}
                            >
                              {log.actorId || '-'}
                            </div>
                          </td>
                          <td>
                            <strong>{log.action}</strong>
                            <div
                              style={{ color: '#475569', fontSize: '0.84rem' }}
                            >
                              {log.resourceType}{' '}
                              {log.resourceId ? `(${log.resourceId})` : ''}
                            </div>
                          </td>
                          <td>
                            <span
                              className={`badge ${
                                log.outcome === 'SUCCESS'
                                  ? 'badge-success'
                                  : 'badge-danger'
                              }`}
                            >
                              {log.outcome}
                            </span>
                            {log.reason && (
                              <div
                                style={{
                                  marginTop: 4,
                                  fontSize: '0.84rem',
                                  color: '#475569',
                                }}
                              >
                                {log.reason}
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </>
          )}

          {activeTab === 'queue' && hasPerm('queue:read') && (
            <CampaignQueuePanel
              me={me}
              hasPerm={hasPerm}
              globalSearchQuery={searchIdQuery}
              onSessionExpired={() => router.push('/masuk')}
            />
          )}

          {activeTab === 'transactions' && hasPerm('transactions:read') && (
            <TransactionsPanel
              hasPerm={hasPerm}
              globalSearchQuery={searchIdQuery}
              onSessionExpired={() => router.push('/masuk')}
            />
          )}

          {activeTab === 'payouts' && hasPerm('payouts:read') && (
            <PayoutsPanel
              me={me}
              hasPerm={hasPerm}
              globalSearchQuery={searchIdQuery}
              onSessionExpired={() => router.push('/masuk')}
            />
          )}

          {activeTab === 'reports' && hasPerm('reports:read') && (
            <ReportsPanel
              hasPerm={hasPerm}
              onSessionExpired={() => router.push('/masuk')}
            />
          )}

          {activeTab === 'abuse' && hasPerm('reports:read') && (
            <AbuseReportsPanel
              hasPerm={hasPerm}
              globalSearchQuery={searchIdQuery}
              onSessionExpired={() => router.push('/masuk')}
            />
          )}

          {activeTab === 'system' && hasPerm('system:read') && (
            <SystemReadinessPanel
              hasPerm={hasPerm}
              onSessionExpired={() => router.push('/masuk')}
            />
          )}
        </main>
      </div>
    </div>
  );
}
