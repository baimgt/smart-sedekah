'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  AnalyticsKpiReportDto,
  KillSwitchKey,
  LaunchReadinessSummaryDto,
  PendingOrderSyncResultDto,
  ReadinessGateKey,
  ReadinessGateStatus,
  StaffPermission,
  SystemControlsDto,
} from '@smart-sedekah/shared';
import { adminApi, AdminApiError } from '@/lib/admin-api';

interface SystemReadinessPanelProps {
  hasPerm: (perm: StaffPermission) => boolean;
  onSessionExpired: () => void;
}

const SWITCH_META: Record<
  KillSwitchKey,
  { title: string; effect: string }
> = {
  ordersPaused: {
    title: 'Penghentian Pesanan Donasi Baru',
    effect:
      'Menghentikan POST /v1/donations (503). Pemeriksaan & pencatatan mutasi pembayaran berjalan tetap aktif.',
  },
  publicationsPaused: {
    title: 'Penghentian Publikasi Kampanye Baru',
    effect:
      'Menghentikan persetujuan/publikasi kampanye baru (503). Revisi & penolakan tetap dapat diproses.',
  },
  payoutsPaused: {
    title: 'Penghentian Pencairan Dana',
    effect:
      'Menghentikan pembuatan, persetujuan, dan eksekusi transfer pencairan (503). Pelepasan hold penolakan tetap dapat dilakukan.',
  },
};

export function SystemReadinessPanel({
  hasPerm,
  onSessionExpired,
}: SystemReadinessPanelProps) {
  const [controls, setControls] = useState<SystemControlsDto | null>(null);
  const [readiness, setReadiness] = useState<LaunchReadinessSummaryDto | null>(null);
  const [kpis, setKpis] = useState<AnalyticsKpiReportDto | null>(null);
  const [switchReasons, setSwitchReasons] = useState<Record<string, string>>({});
  const [gateEdits, setGateEdits] = useState<
    Record<
      string,
      { status: ReadinessGateStatus; ownerName: string; evidenceRef: string; notes: string }
    >
  >({});
  const [syncResult, setSyncResult] = useState<PendingOrderSyncResultDto | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'danger';
    text: string;
  } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [cRes, rRes] = await Promise.all([
        adminApi.getSystemControls(),
        adminApi.getLaunchReadiness(),
      ]);
      setControls(cRes);
      setReadiness(rRes);

      const editInit: typeof gateEdits = {};
      for (const g of rRes.gates) {
        editInit[g.key] = {
          status: g.status,
          ownerName: g.ownerName || '',
          evidenceRef: g.evidenceRef || '',
          notes: g.notes || '',
        };
      }
      setGateEdits(editInit);

      if (hasPerm('reports:read')) {
        const kRes = await adminApi.getAnalyticsKpis().catch(() => null);
        setKpis(kRes);
      }
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        onSessionExpired();
        return;
      }
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal memuat status sistem',
      });
    }
  }, [hasPerm, onSessionExpired]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleToggleSwitch = async (key: KillSwitchKey, nextPaused: boolean) => {
    const reason = (switchReasons[key] || '').trim();
    setFeedback(null);
    try {
      const updated = await adminApi.updateKillSwitch({
        key,
        paused: nextPaused,
        reason,
      });
      setControls(updated);
      setSwitchReasons((prev) => ({ ...prev, [key]: '' }));
      setFeedback({
        type: 'success',
        text: `${SWITCH_META[key].title} ${nextPaused ? 'DIHENTIKAN' : 'DIAKTIFKAN KEMBALI'} dan tercatat di audit_logs.`,
      });
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal memperbarui kill switch',
      });
    }
  };

  const handleSaveGate = async (key: ReadinessGateKey) => {
    const ed = gateEdits[key];
    if (!ed) return;
    setFeedback(null);
    try {
      const updated = await adminApi.updateReadinessGate(key, {
        status: ed.status,
        ownerName: ed.ownerName,
        evidenceRef: ed.evidenceRef || undefined,
        notes: ed.notes || undefined,
      });
      setReadiness(updated);
      setFeedback({
        type: 'success',
        text: `Keputusan kesiapan ${key} disimpan (${ed.status}).`,
      });
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal menyimpan keputusan 7.1',
      });
    }
  };

  const handleSyncPending = async () => {
    setFeedback(null);
    try {
      const res = await adminApi.syncPendingOrders();
      setSyncResult(res);
      setFeedback({
        type: 'success',
        text: `Sinkronisasi ${res.checkedCount} pesanan tertunda selesai (${res.settledCount} settlement, ${res.expiredCount} berakhir, ${res.underReviewCount} perlu tinjauan).`,
      });
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal menyinkronkan pesanan tertunda',
      });
    }
  };

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {feedback && (
        <div
          className={`alert ${feedback.type === 'success' ? 'alert-success' : 'alert-danger'}`}
          role={feedback.type === 'danger' ? 'alert' : 'status'}
        >
          {feedback.text}
        </div>
      )}

      {/* KILL SWITCHES (PRD 7.1 #4) */}
      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          <h1 style={{ margin: 0, fontSize: '1.35rem' }}>
            Sprint 5 · Tombol Penghentian Terpisah (Kill Switches)
          </h1>
          <span className="badge badge-success">
            Rekonsiliasi &amp; Mutasi Pembayaran: SELALU AKTIF
          </span>
        </div>

        {controls && (
          <div style={{ display: 'grid', gap: 12 }}>
            {(['ordersPaused', 'publicationsPaused', 'payoutsPaused'] as const).map(
              (key) => {
                const st = controls[key];
                const meta = SWITCH_META[key];
                return (
                  <div
                    key={key}
                    style={{
                      border: st.paused ? '2px solid #b91c1c' : '1px solid var(--border)',
                      borderRadius: 10,
                      padding: 14,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                      <div>
                        <strong>{meta.title}</strong>
                        <div style={{ fontSize: '0.84rem', color: '#475569' }}>
                          {meta.effect}
                        </div>
                      </div>
                      <span
                        className={`badge ${st.paused ? 'badge-danger' : 'badge-success'}`}
                      >
                        {st.paused ? 'DIHENTIKAN' : 'BERJALAN NORMAL'}
                      </span>
                    </div>
                    {st.reason && (
                      <div style={{ fontSize: '0.82rem', marginTop: 6 }}>
                        Alasan terakhir: <strong>{st.reason}</strong>
                      </div>
                    )}
                    {hasPerm('system:controls') && (
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                        <input
                          className="input"
                          style={{ flex: '1 1 260px' }}
                          placeholder="Alasan wajib (min. 10 karakter)"
                          value={switchReasons[key] || ''}
                          onChange={(e) =>
                            setSwitchReasons((prev) => ({
                              ...prev,
                              [key]: e.target.value,
                            }))
                          }
                        />
                        <button
                          type="button"
                          className={`btn ${st.paused ? 'btn-primary' : 'btn-danger'}`}
                          onClick={() => void handleToggleSwitch(key, !st.paused)}
                        >
                          {st.paused ? 'Aktifkan Kembali' : 'Hentikan Sementara'}
                        </button>
                      </div>
                    )}
                  </div>
                );
              },
            )}
          </div>
        )}

        {hasPerm('transactions:reconcile') && (
          <div style={{ marginTop: 16, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void handleSyncPending()}
            >
              Jalankan Sweep Pesanan Tertunda (5 mnt)
            </button>
            {syncResult && (
              <span style={{ fontSize: '0.84rem', color: '#475569' }}>
                Terakhir diperiksa: {syncResult.checkedCount} order pada{' '}
                {new Date(syncResult.syncedAt).toLocaleTimeString('id-ID')}
              </span>
            )}
          </div>
        )}
      </section>

      {/* KEPUTUSAN WAJIB PRD 7.1 */}
      {readiness && (
        <section className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: '1.2rem' }}>
              Prasyarat Wajib Sebelum Menerima Dana Publik (PRD 7.1)
            </h2>
            <span
              className={`badge ${readiness.readyForPublicFunds ? 'badge-success' : 'badge-warning'}`}
            >
              {readiness.approvedCount}/{readiness.totalCount} Disetujui{' '}
              {readiness.readyForPublicFunds ? '— SIAP PILOT' : '— BELUM LENGKAP'}
            </span>
          </div>

          <div style={{ display: 'grid', gap: 12 }}>
            {readiness.gates.map((g) => {
              const ed = gateEdits[g.key] || {
                status: g.status,
                ownerName: '',
                evidenceRef: '',
                notes: '',
              };
              return (
                <div
                  key={g.key}
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: 10,
                    padding: 14,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <strong>{g.title}</strong>
                    <span
                      className={`badge ${
                        g.status === 'APPROVED'
                          ? 'badge-success'
                          : g.status === 'BLOCKED'
                            ? 'badge-danger'
                            : 'badge-warning'
                      }`}
                    >
                      {g.status}
                    </span>
                  </div>
                  <p style={{ fontSize: '0.86rem', color: '#475569', margin: '4px 0 10px' }}>
                    {g.description}
                  </p>
                  {hasPerm('system:controls') && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
                      <select
                        className="input"
                        value={ed.status}
                        onChange={(e) =>
                          setGateEdits((prev) => ({
                            ...prev,
                            [g.key]: {
                              ...ed,
                              status: e.target.value as ReadinessGateStatus,
                            },
                          }))
                        }
                      >
                        <option value="PENDING">PENDING</option>
                        <option value="APPROVED">APPROVED</option>
                        <option value="BLOCKED">BLOCKED</option>
                      </select>
                      <input
                        className="input"
                        placeholder="Pemilik keputusan"
                        value={ed.ownerName}
                        onChange={(e) =>
                          setGateEdits((prev) => ({
                            ...prev,
                            [g.key]: { ...ed, ownerName: e.target.value },
                          }))
                        }
                      />
                      <input
                        className="input"
                        placeholder="No. dokumen / referensi bukti"
                        value={ed.evidenceRef}
                        onChange={(e) =>
                          setGateEdits((prev) => ({
                            ...prev,
                            [g.key]: { ...ed, evidenceRef: e.target.value },
                          }))
                        }
                      />
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void handleSaveGate(g.key)}
                      >
                        Simpan Gate
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 6 KPI PRD BAGIAN 8 (ANALITIK NON-PII) */}
      {kpis && (
        <section className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>
            KPI 30 Hari Pilot (Analitik Non-PII · PRD Bagian 8)
          </h2>
          <table className="table">
            <thead>
              <tr>
                <th>KPI</th>
                <th>Target &amp; Pemilik</th>
                <th>Nilai Aktual &amp; Sampel</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {kpis.kpis.map((k) => (
                <tr key={k.key}>
                  <td>
                    <strong>{k.label}</strong>
                  </td>
                  <td>
                    {k.target} • {k.owner}
                  </td>
                  <td>
                    {k.value === null
                      ? 'Belum ada sampel'
                      : k.unit === 'percent'
                        ? `${k.value}% (n=${k.sampleSize})`
                        : k.unit === 'seconds'
                          ? `${k.value} dtk (n=${k.sampleSize})`
                          : `${k.value} kasus`}
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        k.meetsTarget === true
                          ? 'badge-success'
                          : k.meetsTarget === false
                            ? 'badge-danger'
                            : 'badge-warning'
                      }`}
                    >
                      {k.meetsTarget === true
                        ? 'MEMENUHI'
                        : k.meetsTarget === false
                          ? 'PERLU TINDAKAN'
                          : 'DATA KURANG'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {kpis.byPlatform.length > 0 && (
            <p style={{ fontSize: '0.84rem', color: '#475569', marginBottom: 0 }}>
              Volume event non-PII per kanal:{' '}
              {kpis.byPlatform
                .map((p) => `${p.platform}: ${p.eventCount}`)
                .join(' • ')}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
