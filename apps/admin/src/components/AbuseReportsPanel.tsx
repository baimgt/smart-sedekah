'use client';

import { useCallback, useEffect, useState } from 'react';
import type {
  AbuseReportAdminDto,
  StaffPermission,
} from '@smart-sedekah/shared';
import { adminApi, AdminApiError } from '@/lib/admin-api';

interface AbuseReportsPanelProps {
  hasPerm: (perm: StaffPermission) => boolean;
  globalSearchQuery: string;
  onSessionExpired: () => void;
}

export function AbuseReportsPanel({
  hasPerm,
  globalSearchQuery,
  onSessionExpired,
}: AbuseReportsPanelProps) {
  const [reports, setReports] = useState<AbuseReportAdminDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'danger';
    text: string;
  } | null>(null);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const list = await adminApi.listAbuseReports({
        q: globalSearchQuery || undefined,
      });
      setReports(list);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        onSessionExpired();
        return;
      }
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal memuat laporan kasus',
      });
    } finally {
      setLoading(false);
    }
  }, [globalSearchQuery, onSessionExpired]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const handlePause = async (r: AbuseReportAdminDto) => {
    const reason = (notes[r.id] || '').trim();
    setFeedback(null);
    try {
      await adminApi.pauseCampaign(r.campaignId, {
        reason,
        caseId: r.caseId,
        followUpNote: reason,
      });
      setFeedback({
        type: 'success',
        text: `Kampanye "${r.campaignTitle}" dijeda. Pesanan donasi baru & pencairan dihentikan; penggalang telah diberi tahu.`,
      });
      await loadReports();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal menjeda kampanye',
      });
    }
  };

  const handleResume = async (r: AbuseReportAdminDto) => {
    const reason = (notes[r.id] || '').trim();
    setFeedback(null);
    try {
      await adminApi.resumeCampaign(r.campaignId, { reason });
      setFeedback({
        type: 'success',
        text: `Kampanye "${r.campaignTitle}" berhasil dipulihkan ke status ACTIVE.`,
      });
      await loadReports();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal memulihkan kampanye',
      });
    }
  };

  const handleResolve = async (r: AbuseReportAdminDto) => {
    const note = (notes[r.id] || '').trim();
    setFeedback(null);
    try {
      await adminApi.updateAbuseReport(r.id, {
        status: 'RESOLVED',
        followUpNote: note,
      });
      setFeedback({
        type: 'success',
        text: `Kasus ${r.caseId} ditandai selesai.`,
      });
      await loadReports();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal memperbarui kasus',
      });
    }
  };

  return (
    <section className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
        <h1 style={{ margin: 0, fontSize: '1.35rem' }}>
          A02a · Laporan Dugaan Penyalahgunaan &amp; Jeda Kampanye
        </h1>
        <button type="button" className="btn btn-secondary" onClick={() => void loadReports()}>
          Segarkan
        </button>
      </div>

      {feedback && (
        <div
          className={`alert ${feedback.type === 'success' ? 'alert-success' : 'alert-danger'}`}
          role={feedback.type === 'danger' ? 'alert' : 'status'}
        >
          {feedback.text}
        </div>
      )}

      {loading ? (
        <p role="status">Memuat daftar kasus laporan...</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>ID Kasus &amp; Kampanye</th>
              <th>Isi Laporan</th>
              <th>Status &amp; Tindak Lanjut</th>
            </tr>
          </thead>
          <tbody>
            {reports.length === 0 ? (
              <tr>
                <td colSpan={3}>Belum ada laporan dugaan penyalahgunaan.</td>
              </tr>
            ) : (
              reports.map((r) => (
                <tr key={r.id}>
                  <td>
                    <strong className="mono">{r.caseId}</strong>
                    <div>{r.campaignTitle}</div>
                    <span className="badge badge-warning">{r.campaignStatus}</span>
                  </td>
                  <td>
                    <strong>{r.reasonCategory}</strong>
                    <div>{r.summary}</div>
                    {r.reporterContactMasked && (
                      <div style={{ fontSize: '0.8rem', color: '#475569' }}>
                        Kontak pelapor (tersamarkan): {r.reporterContactMasked}
                      </div>
                    )}
                  </td>
                  <td>
                    <div style={{ display: 'grid', gap: 6, minWidth: 250 }}>
                      <span className="badge badge-warning">{r.status}</span>
                      {hasPerm('campaigns:pause') && (
                        <>
                          <input
                            className="input"
                            placeholder="Alasan / tindak lanjut (min. 10 karakter)"
                            value={notes[r.id] || ''}
                            onChange={(e) =>
                              setNotes((prev) => ({
                                ...prev,
                                [r.id]: e.target.value,
                              }))
                            }
                          />
                          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                            {r.campaignStatus === 'ACTIVE' && (
                              <button
                                type="button"
                                className="btn btn-danger"
                                onClick={() => void handlePause(r)}
                              >
                                Jeda Kampanye
                              </button>
                            )}
                            {r.campaignStatus === 'PAUSED' && (
                              <button
                                type="button"
                                className="btn btn-primary"
                                onClick={() => void handleResume(r)}
                              >
                                Pulihkan Kampanye
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-secondary"
                              onClick={() => void handleResolve(r)}
                            >
                              Tandai Selesai
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      )}
    </section>
  );
}
