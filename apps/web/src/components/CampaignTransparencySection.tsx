'use client';

import { FormEvent, useEffect, useState } from 'react';
import {
  ABUSE_REPORT_REASONS,
  formatIdrDisplay,
  type AbuseReportReason,
  type CampaignTransparencyDto,
} from '@smart-sedekah/shared';
import {
  ApiClientError,
  resolveApiAssetUrl,
  transparencyApi,
} from '@/lib/api';

const REASON_LABELS: Record<AbuseReportReason, string> = {
  PENYALAHGUNAAN_DANA: 'Dugaan penyalahgunaan dana',
  DATA_PALSU: 'Data atau dokumen tidak sesuai / palsu',
  PENGGALANG_TIDAK_BERWENANG: 'Penggalang tidak berwenang',
  PELANGGARAN_PRIVASI: 'Foto / isi mengekspos data pribadi',
  LAINNYA: 'Lainnya',
};

export function CampaignTransparencySection({ slug }: { slug: string }) {
  const [data, setData] = useState<CampaignTransparencyDto | null>(null);
  const [loading, setLoading] = useState(true);

  // Form laporan dugaan penyalahgunaan (A02a)
  const [showReportForm, setShowReportForm] = useState(false);
  const [reasonCategory, setReasonCategory] =
    useState<AbuseReportReason>('PENYALAHGUNAAN_DANA');
  const [summary, setSummary] = useState('');
  const [reporterContact, setReporterContact] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [reportCaseId, setReportCaseId] = useState<string | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);

  useEffect(() => {
    transparencyApi
      .getPublic(slug)
      .then((res) => setData(res))
      .catch(() => setData(null))
      .finally(() => setLoading(false));
  }, [slug]);

  const handleSubmitAbuse = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setReportError(null);
    setReportCaseId(null);
    try {
      const res = await transparencyApi.submitAbuseReport(slug, {
        reasonCategory,
        summary,
        reporterContact: reporterContact.trim() || undefined,
      });
      setReportCaseId(res.caseId);
      setSummary('');
      setReporterContact('');
    } catch (err) {
      setReportError(
        err instanceof ApiClientError
          ? err.message
          : 'Gagal mengirim laporan. Periksa kembali isian Anda.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <section className="card" aria-labelledby="transparansi-heading">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            marginBottom: 10,
          }}
        >
          <h2 id="transparansi-heading" style={{ margin: 0, fontSize: '1.25rem' }}>
            Transparansi Penyaluran &amp; Laporan Penggunaan Dana (U08)
          </h2>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowReportForm((prev) => !prev)}
          >
            {showReportForm ? 'Tutup Form Laporan' : 'Laporkan Dugaan Penyalahgunaan'}
          </button>
        </div>

        {loading && (
          <p className="muted" role="status">
            Memuat data penyaluran dan laporan penggunaan...
          </p>
        )}

        {!loading && data && (
          <>
            <div className="grid-3" style={{ marginBottom: 16 }}>
              <div
                style={{
                  background: 'var(--color-surface-subtle)',
                  padding: 12,
                  borderRadius: 10,
                }}
              >
                <div className="muted" style={{ fontSize: '0.84rem' }}>
                  Total Dana Tersalurkan
                </div>
                <strong style={{ fontSize: '1.15rem' }}>
                  {formatIdrDisplay(data.paidOutIdr)}
                </strong>
              </div>
              <div
                style={{
                  background: 'var(--color-surface-subtle)',
                  padding: 12,
                  borderRadius: 10,
                }}
              >
                <div className="muted" style={{ fontSize: '0.84rem' }}>
                  Total Penggunaan Terverifikasi
                </div>
                <strong style={{ fontSize: '1.15rem' }}>
                  {formatIdrDisplay(data.approvedUsageIdr)}
                </strong>
              </div>
              <div
                style={{
                  background: 'var(--color-surface-subtle)',
                  padding: 12,
                  borderRadius: 10,
                }}
              >
                <div className="muted" style={{ fontSize: '0.84rem' }}>
                  Tahap Pencairan Bank
                </div>
                <strong style={{ fontSize: '1.15rem' }}>
                  {data.disbursements.length} kali transfer
                </strong>
              </div>
            </div>

            <h3 style={{ fontSize: '1rem', marginBottom: 8 }}>
              Riwayat Penyaluran Bank (Tersamarkan)
            </h3>
            {data.disbursements.length === 0 ? (
              <p className="muted">Belum ada transfer penyaluran yang dikonfirmasi bank.</p>
            ) : (
              <table className="table" style={{ marginBottom: 18 }}>
                <thead>
                  <tr>
                    <th>Tanggal Konfirmasi</th>
                    <th>Penerima (Tersamarkan)</th>
                    <th>Nominal</th>
                  </tr>
                </thead>
                <tbody>
                  {data.disbursements.map((d) => (
                    <tr key={d.id}>
                      <td>{new Date(d.disbursedAt).toLocaleDateString('id-ID')}</td>
                      <td>{d.recipientLabelMasked}</td>
                      <td>
                        <strong>{formatIdrDisplay(d.amountIdr)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <h3 style={{ fontSize: '1rem', marginBottom: 8 }}>
              Pembaruan Penggunaan Dana Publik (Disetujui Admin)
            </h3>
            {data.usageReports.length === 0 ? (
              <p className="muted">
                Belum ada laporan penggunaan dana yang telah ditinjau dan disetujui untuk publik.
              </p>
            ) : (
              <div style={{ display: 'grid', gap: 12 }}>
                {data.usageReports.map((r) => (
                  <article
                    key={r.id}
                    style={{
                      border: '1px solid var(--color-border)',
                      borderRadius: 10,
                      padding: 14,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                      <strong>{formatIdrDisplay(r.amountIdr)}</strong>
                      <span className="muted" style={{ fontSize: '0.84rem' }}>
                        Tanggal penggunaan: {new Date(r.spentAt).toLocaleDateString('id-ID')} • Disetujui{' '}
                        {new Date(r.approvedAt).toLocaleDateString('id-ID')}
                      </span>
                    </div>
                    <p style={{ margin: '8px 0 0', whiteSpace: 'pre-wrap' }}>
                      {r.publicSummary}
                    </p>
                    {r.publicMediaUrls.length > 0 && (
                      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
                        {r.publicMediaUrls.map((url, idx) => (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            key={idx}
                            src={resolveApiAssetUrl(url)}
                            alt={`Dokumentasi publik penggunaan dana ${idx + 1}`}
                            style={{
                              maxHeight: 150,
                              borderRadius: 8,
                              border: '1px solid var(--color-border)',
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </>
        )}

        {showReportForm && (
          <div
            style={{
              marginTop: 18,
              borderTop: '1px solid var(--color-border)',
              paddingTop: 16,
            }}
          >
            <h3 style={{ marginTop: 0, fontSize: '1.05rem' }}>
              Laporkan Dugaan Penyalahgunaan (A02a)
            </h3>
            <p className="muted" style={{ fontSize: '0.88rem' }}>
              Setelah laporan dikirim, Anda akan menerima <strong>ID kasus</strong> untuk pelacakan.
              Identitas pelapor tidak pernah ditampilkan di halaman publik.
            </p>

            {reportCaseId && (
              <div className="alert alert-success" role="status">
                Laporan berhasil diterima! <strong>ID Kasus Anda: {reportCaseId}</strong>.
                Tim operasional akan meninjau kasus ini dan dapat menjeda kampanye bila ditemukan risiko.
              </div>
            )}
            {reportError && (
              <div className="alert alert-danger" role="alert">
                {reportError}
              </div>
            )}

            <form onSubmit={handleSubmitAbuse} style={{ display: 'grid', gap: 12, maxWidth: 620 }}>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="abuse-reason">Kategori laporan</label>
                <select
                  id="abuse-reason"
                  className="input"
                  value={reasonCategory}
                  onChange={(e) =>
                    setReasonCategory(e.target.value as AbuseReportReason)
                  }
                >
                  {ABUSE_REPORT_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {REASON_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="abuse-summary">Uraian temuan (minimal 20 karakter)</label>
                <textarea
                  id="abuse-summary"
                  className="input"
                  rows={3}
                  required
                  minLength={20}
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="Jelaskan secara jelas hal yang Anda temukan..."
                />
              </div>
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="abuse-contact">Kontak pelapor (opsional, disimpan terenkripsi)</label>
                <input
                  id="abuse-contact"
                  className="input"
                  value={reporterContact}
                  onChange={(e) => setReporterContact(e.target.value)}
                  placeholder="Email atau nomor telepon untuk tindak lanjut"
                />
              </div>
              <button
                type="submit"
                className="btn btn-danger"
                disabled={submitting}
              >
                {submitting ? 'Mengirim Laporan...' : 'Kirim Laporan Penyalahgunaan'}
              </button>
            </form>
          </div>
        )}
      </section>
    </div>
  );
}
