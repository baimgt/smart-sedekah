'use client';

import { ChangeEvent, FormEvent, useCallback, useEffect, useState } from 'react';
import {
  formatIdrDisplay,
  type UsageReportOwnerDto,
} from '@smart-sedekah/shared';
import { ApiClientError, transparencyApi } from '@/lib/api';

interface OwnerUsageReportsPanelProps {
  campaignId: string;
  paidOutIdr: string;
}

export function OwnerUsageReportsPanel({
  campaignId,
  paidOutIdr,
}: OwnerUsageReportsPanelProps) {
  const [reports, setReports] = useState<UsageReportOwnerDto[]>([]);
  const [spentAt, setSpentAt] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [amountIdr, setAmountIdr] = useState('');
  const [summary, setSummary] = useState('');
  const [publicSummary, setPublicSummary] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'danger';
    text: string;
  } | null>(null);

  const loadReports = useCallback(async () => {
    try {
      const list = await transparencyApi.listOwnerUsageReports(campaignId);
      setReports(list);
    } catch {
      setReports([]);
    }
  }, [campaignId]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      await transparencyApi.createUsageReport(campaignId, {
        spentAt: new Date(`${spentAt}T08:00:00.000Z`).toISOString(),
        amountIdr: amountIdr.replace(/[^0-9]/g, ''),
        summary,
        publicSummary: publicSummary.trim() || undefined,
      });
      setAmountIdr('');
      setSummary('');
      setPublicSummary('');
      setFeedback({
        type: 'success',
        text: 'Draf laporan penggunaan dibuat. Unggah minimal 1 bukti privat lalu klik "Kirim untuk Tinjauan Admin".',
      });
      await loadReports();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text:
          err instanceof ApiClientError
            ? err.message
            : 'Gagal membuat laporan penggunaan dana.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleUploadMedia = async (
    reportId: string,
    visibility: 'PRIVATE' | 'PUBLIC_PHOTO',
    e: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setFeedback(null);
    try {
      await transparencyApi.uploadUsageMedia({ reportId, visibility, file });
      setFeedback({
        type: 'success',
        text: `Berkas "${file.name}" (${visibility === 'PRIVATE' ? 'Bukti Privat' : 'Media Publik'}) berhasil diunggah & dipindai.`,
      });
      await loadReports();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text:
          err instanceof ApiClientError
            ? err.message
            : 'Gagal mengunggah berkas laporan.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitReview = async (reportId: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await transparencyApi.submitUsageReport(reportId);
      setFeedback({
        type: 'success',
        text: 'Laporan penggunaan dana dikirim ke Admin untuk ditinjau sebelum tampil publik.',
      });
      await loadReports();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text:
          err instanceof ApiClientError
            ? err.message
            : 'Gagal mengirim laporan penggunaan.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card">
      <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>
        Laporan Penggunaan Dana (U08)
      </h2>
      <p className="muted" style={{ marginTop: 0, fontSize: '0.9rem' }}>
        Dana tersalurkan saat ini: <strong>{formatIdrDisplay(paidOutIdr)}</strong>.
        Total laporan yang disetujui Admin tidak boleh melebihi dana yang sudah tersalurkan.
        Bukti kuitansi/nota disimpan privat; hanya ringkasan &amp; media publik yang disamarkan yang terbit.
      </p>

      {feedback && (
        <div
          className={`alert ${feedback.type === 'success' ? 'alert-success' : 'alert-danger'}`}
          role={feedback.type === 'danger' ? 'alert' : 'status'}
        >
          {feedback.text}
        </div>
      )}

      <form
        onSubmit={handleCreate}
        style={{
          border: '1px solid var(--color-border)',
          borderRadius: 10,
          padding: 14,
          marginBottom: 18,
          display: 'grid',
          gap: 10,
        }}
      >
        <strong>Buat Laporan Penggunaan Baru</strong>
        <div className="grid-2">
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="usage-date">Tanggal penggunaan</label>
            <input
              id="usage-date"
              type="date"
              className="input"
              required
              value={spentAt}
              onChange={(e) => setSpentAt(e.target.value)}
            />
          </div>
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="usage-amount">Nominal rupiah bulat</label>
            <input
              id="usage-amount"
              className="input"
              inputMode="numeric"
              required
              value={amountIdr}
              onChange={(e) => setAmountIdr(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="Contoh: 2500000"
            />
          </div>
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="usage-summary">Uraian penggunaan dana (min. 15 karakter)</label>
          <textarea
            id="usage-summary"
            className="input"
            rows={2}
            required
            minLength={15}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="Rincian pembelian / penyaluran yang dapat diperiksa Admin..."
          />
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="usage-pub-summary">Usulan ringkasan publik tersamarkan (opsional)</label>
          <input
            id="usage-pub-summary"
            className="input"
            value={publicSummary}
            onChange={(e) => setPublicSummary(e.target.value)}
            placeholder="Hindari mencantumkan nama lengkap penerima, NIK, atau rekening"
          />
        </div>
        <div>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Simpan Draf Laporan Penggunaan
          </button>
        </div>
      </form>

      {reports.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Belum ada laporan penggunaan dana pada kampanye ini.
        </p>
      ) : (
        <div style={{ display: 'grid', gap: 12 }}>
          {reports.map((r) => (
            <div
              key={r.id}
              style={{
                border: '1px solid var(--color-border)',
                borderRadius: 10,
                padding: 14,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <strong>
                  {formatIdrDisplay(r.amountIdr)} —{' '}
                  {new Date(r.spentAt).toLocaleDateString('id-ID')}
                </strong>
                <span
                  className={`badge ${
                    r.status === 'APPROVED'
                      ? 'badge-success'
                      : r.status === 'REJECTED'
                        ? 'badge-danger'
                        : 'badge-warning'
                  }`}
                >
                  {r.status} {r.publicApproved ? '(Tayang Publik)' : ''}
                </span>
              </div>
              <p style={{ margin: '6px 0' }}>{r.summary}</p>
              {r.reviewNote && (
                <p className="muted" style={{ fontSize: '0.86rem', margin: '4px 0' }}>
                  <strong>Catatan Admin:</strong> {r.reviewNote}
                </p>
              )}

              <div style={{ fontSize: '0.86rem', marginTop: 8 }}>
                <strong>Bukti &amp; Media ({r.proofs.length}):</strong>
                {r.proofs.length > 0 && (
                  <ul style={{ margin: '4px 0 8px', paddingLeft: 18 }}>
                    {r.proofs.map((p) => (
                      <li key={p.documentId}>
                        {p.fileName} [{p.visibility} · {p.scanStatus}]
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {r.status === 'SUBMITTED' && (
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
                  <label style={{ fontSize: '0.84rem' }}>
                    <strong>+ Bukti Privat (PDF/JPG/PNG):</strong>{' '}
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                      disabled={busy}
                      onChange={(e) => void handleUploadMedia(r.id, 'PRIVATE', e)}
                    />
                  </label>
                  <label style={{ fontSize: '0.84rem' }}>
                    <strong>+ Foto Publik Tersamarkan (JPG/PNG):</strong>{' '}
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                      disabled={busy}
                      onChange={(e) => void handleUploadMedia(r.id, 'PUBLIC_PHOTO', e)}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() => void handleSubmitReview(r.id)}
                  >
                    Kirim untuk Tinjauan Admin
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
