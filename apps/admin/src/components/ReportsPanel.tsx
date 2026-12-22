'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CAMPAIGN_CATEGORIES,
  formatIdrDisplay,
  type CampaignCategory,
  type ReportBreakdownResponseDto,
  type ReportsSummaryDto,
  type StaffPermission,
  type UsageReportAdminDto,
} from '@smart-sedekah/shared';
import { adminApi, AdminApiError } from '@/lib/admin-api';

interface ReportsPanelProps {
  hasPerm: (perm: StaffPermission) => boolean;
  onSessionExpired: () => void;
}

export function ReportsPanel({ hasPerm, onSessionExpired }: ReportsPanelProps) {
  const [subTab, setSubTab] = useState<'analytics' | 'usage-review'>('analytics');
  const [from, setFrom] = useState(() =>
    new Date(Date.now() - 13 * 86400_000).toISOString().slice(0, 10),
  );
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [category, setCategory] = useState<CampaignCategory | ''>('');

  const [summary, setSummary] = useState<ReportsSummaryDto | null>(null);
  const [breakdown, setBreakdown] = useState<ReportBreakdownResponseDto | null>(null);
  const [usageReports, setUsageReports] = useState<UsageReportAdminDto[]>([]);
  const [publicSummaries, setPublicSummaries] = useState<Record<string, string>>({});
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setError(null);
    try {
      const [sumRes, usageRes] = await Promise.all([
        adminApi.getReportsSummary({ from, to, category }),
        adminApi.listUsageReports(),
      ]);
      setSummary(sumRes);
      setUsageReports(usageRes);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        onSessionExpired();
        return;
      }
      setError(
        err instanceof AdminApiError
          ? err.message
          : 'Gagal memuat laporan & grafik.',
      );
    }
  }, [from, to, category, onSessionExpired]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const openBreakdown = async (
    type: 'donations' | 'refunds' | 'fees' | 'payouts',
  ) => {
    try {
      const res = await adminApi.getReportsBreakdown({
        from,
        to,
        category,
        type,
      });
      setBreakdown(res);
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Gagal memuat rincian transaksi',
      );
    }
  };

  const handleReviewUsage = async (
    report: UsageReportAdminDto,
    action: 'APPROVE' | 'REJECT',
  ) => {
    setFeedback(null);
    setError(null);
    try {
      await adminApi.reviewUsageReport(report.id, {
        action,
        publicSummary:
          action === 'APPROVE'
            ? publicSummaries[report.id] || report.publicSummary || report.summary
            : undefined,
        reviewNote: reviewNotes[report.id] || undefined,
      });
      setFeedback(
        action === 'APPROVE'
          ? 'Laporan penggunaan disetujui dan versi publik tersamarkan telah diterbitkan.'
          : 'Laporan penggunaan ditolak dengan catatan.',
      );
      await loadAnalytics();
    } catch (err) {
      setError(
        err instanceof AdminApiError ? err.message : 'Gagal meninjau laporan penggunaan',
      );
    }
  };

  const maxDailyDonation = summary
    ? Math.max(
        1,
        ...summary.dailySeries.map((pt) => Number(BigInt(pt.donationsIdr))),
      )
    : 1;

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <section className="card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            marginBottom: 14,
          }}
        >
          <div>
            <h1 style={{ margin: 0, fontSize: '1.35rem' }}>
              A06 · Laporan, Grafik Harian &amp; Tinjauan Penggunaan Dana
            </h1>
            {summary && (
              <div style={{ fontSize: '0.82rem', color: '#475569', marginTop: 4 }}>
                Data terakhir: {new Date(summary.lastSyncedAt).toLocaleString('id-ID')}
                {summary.syncWarning && ` • Peringatan: ${summary.syncWarning}`}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className={`btn ${subTab === 'analytics' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setSubTab('analytics')}
            >
              Ringkasan &amp; Grafik
            </button>
            <button
              type="button"
              className={`btn ${subTab === 'usage-review' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setSubTab('usage-review')}
            >
              Tinjau Laporan Penggunaan ({usageReports.length})
            </button>
          </div>
        </div>

        {error && (
          <div className="alert alert-danger" role="alert">
            {error}{' '}
            {summary && `(Menampilkan data terakhir: ${new Date(summary.lastSyncedAt).toLocaleString('id-ID')})`}
          </div>
        )}
        {feedback && (
          <div className="alert alert-success" role="status">
            {feedback}
          </div>
        )}

        {subTab === 'analytics' && (
          <>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
              <input
                type="date"
                aria-label="Tanggal awal"
                className="input"
                style={{ width: 170 }}
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
              <input
                type="date"
                aria-label="Tanggal akhir"
                className="input"
                style={{ width: 170 }}
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
              <select
                aria-label="Filter kategori laporan"
                className="input"
                style={{ width: 200 }}
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as CampaignCategory | '')
                }
              >
                <option value="">Semua kategori</option>
                {CAMPAIGN_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {summary && (
              <>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
                    gap: 12,
                    marginBottom: 20,
                  }}
                >
                  <button
                    type="button"
                    className="card"
                    style={{ textAlign: 'left', cursor: 'pointer', marginBottom: 0 }}
                    onClick={() => void openBreakdown('donations')}
                  >
                    <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                      Total Donasi ({summary.cards.donationCount} tx)
                    </div>
                    <strong style={{ fontSize: '1.15rem' }}>
                      {formatIdrDisplay(summary.cards.totalDonationsIdr)}
                    </strong>
                    <div style={{ fontSize: '0.75rem', color: '#0f766e', fontWeight: 600 }}>
                      Klik untuk urai transaksi
                    </div>
                  </button>

                  <div className="card" style={{ marginBottom: 0 }}>
                    <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                      Kampanye Aktif
                    </div>
                    <strong style={{ fontSize: '1.15rem' }}>
                      {summary.cards.activeCampaignCount}
                    </strong>
                  </div>

                  <button
                    type="button"
                    className="card"
                    style={{ textAlign: 'left', cursor: 'pointer', marginBottom: 0 }}
                    onClick={() => void openBreakdown('fees')}
                  >
                    <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                      Biaya Aktual
                    </div>
                    <strong style={{ fontSize: '1.15rem' }}>
                      {formatIdrDisplay(summary.cards.totalFeesIdr)}
                    </strong>
                  </button>

                  <button
                    type="button"
                    className="card"
                    style={{ textAlign: 'left', cursor: 'pointer', marginBottom: 0 }}
                    onClick={() => void openBreakdown('refunds')}
                  >
                    <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                      Pengembalian / Refund
                    </div>
                    <strong style={{ fontSize: '1.15rem' }}>
                      {formatIdrDisplay(summary.cards.totalRefundsIdr)}
                    </strong>
                  </button>

                  <button
                    type="button"
                    className="card"
                    style={{ textAlign: 'left', cursor: 'pointer', marginBottom: 0 }}
                    onClick={() => void openBreakdown('payouts')}
                  >
                    <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                      Pencairan Selesai
                    </div>
                    <strong style={{ fontSize: '1.15rem' }}>
                      {formatIdrDisplay(summary.cards.totalDisbursedIdr)}
                    </strong>
                  </button>

                  <div className="card" style={{ marginBottom: 0 }}>
                    <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                      Dana Ditahan (Hold)
                    </div>
                    <strong style={{ fontSize: '1.15rem' }}>
                      {formatIdrDisplay(summary.cards.totalReservedHoldsIdr)}
                    </strong>
                  </div>
                </div>

                {/* Grafik Batang Harian SVG Aksesibel */}
                <div
                  style={{
                    border: '1px solid var(--border)',
                    borderRadius: 10,
                    padding: 16,
                    marginBottom: 18,
                  }}
                >
                  <h2 style={{ marginTop: 0, fontSize: '1.05rem' }}>
                    Grafik Donasi Harian ({summary.from} s.d. {summary.to})
                  </h2>
                  <svg
                    role="img"
                    aria-label="Grafik batang donasi harian"
                    viewBox={`0 0 ${Math.max(400, summary.dailySeries.length * 46)} 170`}
                    style={{ width: '100%', height: 180 }}
                  >
                    {summary.dailySeries.map((pt, idx) => {
                      const val = Number(BigInt(pt.donationsIdr));
                      const barH = Math.round((val / maxDailyDonation) * 115);
                      const x = idx * 46 + 10;
                      const y = 135 - barH;
                      return (
                        <g key={pt.date}>
                          <rect
                            x={x}
                            y={y}
                            width={28}
                            height={Math.max(2, barH)}
                            rx={4}
                            fill={val > 0 ? '#0f766e' : '#cbd5e1'}
                          />
                          <text
                            x={x + 14}
                            y={154}
                            textAnchor="middle"
                            fontSize={9}
                            fill="#475569"
                          >
                            {pt.date.slice(5)}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>

                {breakdown && (
                  <div
                    style={{
                      border: '1px solid var(--border)',
                      borderRadius: 10,
                      padding: 14,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        marginBottom: 8,
                      }}
                    >
                      <strong>
                        Uraian Transaksi ({breakdown.type}) — Total:{' '}
                        {formatIdrDisplay(breakdown.totalIdr)}
                      </strong>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => setBreakdown(null)}
                      >
                        Tutup
                      </button>
                    </div>
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Tanggal</th>
                          <th>Kampanye</th>
                          <th>Referensi</th>
                          <th>Nominal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {breakdown.items.length === 0 ? (
                          <tr>
                            <td colSpan={4}>Tidak ada transaksi pada filter ini (Rp0).</td>
                          </tr>
                        ) : (
                          breakdown.items.map((it) => (
                            <tr key={it.id}>
                              <td>{new Date(it.date).toLocaleString('id-ID')}</td>
                              <td>
                                {it.campaignTitle} ({it.category})
                              </td>
                              <td className="mono">{it.reference}</td>
                              <td>
                                <strong>{formatIdrDisplay(it.amountIdr)}</strong>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {subTab === 'usage-review' && (
          <table className="table">
            <thead>
              <tr>
                <th>Kampanye &amp; Batas Tersalurkan</th>
                <th>Laporan Penggalang</th>
                <th>Tinjauan Publik (A06/U08)</th>
              </tr>
            </thead>
            <tbody>
              {usageReports.length === 0 ? (
                <tr>
                  <td colSpan={3}>Belum ada laporan penggunaan dana.</td>
                </tr>
              ) : (
                usageReports.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.campaignTitle}</strong>
                      <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                        Tersalurkan: {formatIdrDisplay(r.campaignPaidOutIdr)}
                      </div>
                      <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                        Sisa dapat dilaporkan: {formatIdrDisplay(r.remainingReportableIdr)}
                      </div>
                    </td>
                    <td>
                      <strong>{formatIdrDisplay(r.amountIdr)}</strong> •{' '}
                      <span className="badge badge-warning">{r.status}</span>
                      <div>{r.summary}</div>
                      <div style={{ fontSize: '0.8rem', color: '#475569' }}>
                        Lampiran: {r.proofs.length} berkas ({r.proofs.map((p) => p.visibility).join(', ')})
                      </div>
                    </td>
                    <td>
                      {hasPerm('reports:approve_public') &&
                      (r.status === 'SUBMITTED' || r.status === 'UNDER_REVIEW') ? (
                        <div style={{ display: 'grid', gap: 6, minWidth: 250 }}>
                          <textarea
                            className="input"
                            rows={2}
                            placeholder="Ringkasan publik tersamarkan (wajib untuk setujui)"
                            value={
                              publicSummaries[r.id] ??
                              r.publicSummary ??
                              r.summary
                            }
                            onChange={(e) =>
                              setPublicSummaries((prev) => ({
                                ...prev,
                                [r.id]: e.target.value,
                              }))
                            }
                          />
                          <input
                            className="input"
                            placeholder="Catatan peninjauan / alasan tolak (min. 10 kar.)"
                            value={reviewNotes[r.id] || ''}
                            onChange={(e) =>
                              setReviewNotes((prev) => ({
                                ...prev,
                                [r.id]: e.target.value,
                              }))
                            }
                          />
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              type="button"
                              className="btn btn-primary"
                              onClick={() => void handleReviewUsage(r, 'APPROVE')}
                            >
                              Setujui Publik
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger"
                              onClick={() => void handleReviewUsage(r, 'REJECT')}
                            >
                              Tolak
                            </button>
                          </div>
                        </div>
                      ) : (
                        <span style={{ color: '#475569', fontSize: '0.85rem' }}>
                          {r.publicApproved ? 'Terbit di halaman publik' : r.status}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
