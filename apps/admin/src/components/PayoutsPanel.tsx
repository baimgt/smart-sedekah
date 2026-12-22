'use client';

import { ChangeEvent, FormEvent, useCallback, useEffect, useState } from 'react';
import {
  SUPPORTED_BANKS,
  formatIdrDisplay,
  type CampaignBalanceBreakdownDto,
  type PayoutConfirmOutcome,
  type PayoutDto,
  type ReconciliationRunDto,
  type StaffPermission,
  type StaffProfileDto,
  type SupportedBank,
} from '@smart-sedekah/shared';
import { adminApi, AdminApiError } from '@/lib/admin-api';

interface PayoutsPanelProps {
  me: StaffProfileDto;
  hasPerm: (perm: StaffPermission) => boolean;
  globalSearchQuery: string;
  onSessionExpired: () => void;
}

export function PayoutsPanel({
  me,
  hasPerm,
  globalSearchQuery,
  onSessionExpired,
}: PayoutsPanelProps) {
  const [subTab, setSubTab] = useState<'payouts' | 'balances' | 'reconciliation'>('payouts');
  const [payouts, setPayouts] = useState<PayoutDto[]>([]);
  const [balances, setBalances] = useState<CampaignBalanceBreakdownDto[]>([]);
  const [recons, setRecons] = useState<ReconciliationRunDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'danger' | 'warning';
    text: string;
  } | null>(null);

  // Create payout form (FINANCE_MAKER)
  const [campaignId, setCampaignId] = useState('');
  const [amountIdr, setAmountIdr] = useState('');
  const [bankName, setBankName] = useState<SupportedBank>('BCA');
  const [accountNumber, setAccountNumber] = useState('');
  const [accountHolderName, setAccountHolderName] = useState('');
  const [recipientLabelMasked, setRecipientLabelMasked] = useState('');
  const [mandateNote, setMandateNote] = useState('');

  // Per-row action state
  const [verifySources, setVerifySources] = useState<Record<string, string>>({});
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [bankRefs, setBankRefs] = useState<Record<string, string>>({});
  const [uploadedProofs, setUploadedProofs] = useState<Record<string, string>>({});
  const [confirmNotes, setConfirmNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  // Daily reconciliation form
  const [reconDate, setReconDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [reconNote, setReconNote] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, bRes] = await Promise.all([
        adminApi.listPayouts({ q: globalSearchQuery || undefined }),
        adminApi.listPayoutBalances(),
      ]);
      setPayouts(pRes.items);
      setBalances(bRes);
      if (hasPerm('transactions:reconcile')) {
        const rRes = await adminApi.listReconciliations().catch(() => []);
        setRecons(rRes);
      }
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        onSessionExpired();
        return;
      }
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal memuat data pencairan',
      });
    } finally {
      setLoading(false);
    }
  }, [globalSearchQuery, hasPerm, onSessionExpired]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBusyId('create');
    try {
      const created = await adminApi.createPayout({
        campaignId,
        amountIdr: amountIdr.replace(/[^0-9]/g, ''),
        bankName,
        accountNumber: accountNumber.replace(/[^0-9]/g, ''),
        accountHolderName,
        recipientLabelMasked,
        mandateNote,
      });
      setAmountIdr('');
      setAccountNumber('');
      setAccountHolderName('');
      setRecipientLabelMasked('');
      setMandateNote('');
      setFeedback({
        type: 'success',
        text: `Permintaan pencairan ${formatIdrDisplay(created.amountIdr)} dibuat dan saldo telah ditahan secara atomik.`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal membuat pencairan',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleVerifyDest = async (id: string) => {
    const source = (verifySources[id] || '').trim();
    setBusyId(id);
    setFeedback(null);
    try {
      await adminApi.verifyPayoutDestination(id, { verificationSource: source });
      setFeedback({
        type: 'success',
        text: 'Tujuan rekening & mandat penerima berhasil diverifikasi.',
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal verifikasi rekening',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleApprove = async (id: string) => {
    setBusyId(id);
    setFeedback(null);
    try {
      await adminApi.approvePayout(id, 'Disetujui sesuai saldo dan verifikasi rekening');
      setFeedback({
        type: 'success',
        text: 'Pencairan disetujui. Petugas Keuangan dapat menjalankan transfer bank dan melampirkan bukti.',
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal menyetujui pencairan',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (id: string) => {
    const reason = (rejectReasons[id] || '').trim();
    setBusyId(id);
    setFeedback(null);
    try {
      await adminApi.rejectPayout(id, reason);
      setFeedback({
        type: 'success',
        text: 'Pencairan ditolak dan reservasi saldo telah dilepas kembali.',
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal menolak pencairan',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleUploadProof = async (id: string, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusyId(id);
    setFeedback(null);
    try {
      const res = await adminApi.uploadPayoutProof(id, file);
      setUploadedProofs((prev) => ({ ...prev, [id]: res.proofDocumentId }));
      setFeedback({
        type: 'success',
        text: `Bukti transfer "${res.fileName}" diunggah (${res.scanStatus}).`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal mengunggah bukti transfer',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRecordTransfer = async (p: PayoutDto) => {
    const ref = (bankRefs[p.id] || '').trim();
    const proofId = uploadedProofs[p.id] || p.proofDocumentId || '';
    setBusyId(p.id);
    setFeedback(null);
    try {
      await adminApi.recordPayoutTransfer(p.id, {
        bankReference: ref,
        proofDocumentId: proofId,
      });
      setFeedback({
        type: 'success',
        text: `Transfer dicatat (referensi ${ref}). Reservasi ditahan hingga konfirmasi mutasi bank final.`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal mencatat transfer',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmOutcome = async (id: string, outcome: PayoutConfirmOutcome) => {
    const note = (confirmNotes[id] || '').trim() || `Hasil cek mutasi bank: ${outcome}`;
    setBusyId(id);
    setFeedback(null);
    try {
      await adminApi.confirmPayoutBank(id, { outcome, note });
      setFeedback({
        type: outcome === 'UNCERTAIN' ? 'warning' : 'success',
        text:
          outcome === 'PAID'
            ? 'Pencairan dikonfirmasi PAID. Debit final tercatat & penggalang diberi notifikasi.'
            : outcome === 'FAILED'
              ? 'Transfer gagal definitif. Reservasi saldo telah dilepas kembali.'
              : 'Hasil transfer belum pasti. Status tetap PROCESSING dan reservasi dipertahankan.',
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal mengonfirmasi mutasi bank',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRunRecon = async (e: FormEvent) => {
    e.preventDefault();
    setBusyId('recon');
    setFeedback(null);
    try {
      const run = await adminApi.runDailyReconciliation({
        periodDate: reconDate,
        note: reconNote.trim() || undefined,
      });
      setFeedback({
        type: run.valueDiscrepanciesCount > 0 ? 'warning' : 'success',
        text: `Rekonsiliasi ${run.periodDate} selesai: ${run.matchedDonationsCount} donasi cocok, ${run.matchedPayoutsCount} pencairan cocok, ${run.timingDifferencesCount} beda waktu, ${run.valueDiscrepanciesCount} selisih nilai.`,
      });
      await loadAll();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal menjalankan rekonsiliasi',
      });
    } finally {
      setBusyId(null);
    }
  };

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
          <h1 style={{ margin: 0, fontSize: '1.35rem' }}>
            A04 · Pencairan Manual Dual-Control &amp; Rekonsiliasi Harian
          </h1>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn ${subTab === 'payouts' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setSubTab('payouts')}
            >
              Pencairan ({payouts.length})
            </button>
            <button
              type="button"
              className={`btn ${subTab === 'balances' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setSubTab('balances')}
            >
              Saldo Tersedia ({balances.length})
            </button>
            {hasPerm('transactions:reconcile') && (
              <button
                type="button"
                className={`btn ${subTab === 'reconciliation' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setSubTab('reconciliation')}
              >
                Rekonsiliasi Harian
              </button>
            )}
          </div>
        </div>

        {feedback && (
          <div
            className={`alert ${
              feedback.type === 'success'
                ? 'alert-success'
                : feedback.type === 'warning'
                  ? 'alert-warning'
                  : 'alert-danger'
            }`}
            role={feedback.type === 'danger' ? 'alert' : 'status'}
          >
            {feedback.text}
          </div>
        )}

        {subTab === 'balances' && (
          <table className="table">
            <thead>
              <tr>
                <th>Kampanye</th>
                <th>Terkumpul / Cocok</th>
                <th>Refund / Biaya</th>
                <th>Tersalurkan / Ditahan</th>
                <th>Saldo Tersedia</th>
              </tr>
            </thead>
            <tbody>
              {balances.map((b) => (
                <tr key={b.campaignId}>
                  <td>
                    <strong>{b.campaignTitle}</strong>
                    <div className="mono">{b.campaignStatus}</div>
                    {b.payoutFrozen && (
                      <div style={{ color: '#991b1b', fontSize: '0.8rem' }}>
                        BEKU: {b.payoutFreezeReason}
                      </div>
                    )}
                  </td>
                  <td>
                    <div>{formatIdrDisplay(b.collectedPrincipalIdr)}</div>
                    <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                      Cocok: {formatIdrDisplay(b.reconciledPrincipalIdr)}
                    </div>
                  </td>
                  <td>
                    <div>-{formatIdrDisplay(b.refundsIdr)}</div>
                    <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                      Biaya: -{formatIdrDisplay(b.actualFeesIdr)}
                    </div>
                  </td>
                  <td>
                    <div>-{formatIdrDisplay(b.completedPayoutsIdr)}</div>
                    <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                      Hold: -{formatIdrDisplay(b.reservedHoldsIdr)}
                    </div>
                  </td>
                  <td>
                    <strong>{formatIdrDisplay(b.availableBalanceIdr)}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {subTab === 'payouts' && (
          <>
            {hasPerm('payouts:create') && (
              <form
                onSubmit={handleCreate}
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 10,
                  padding: 14,
                  marginBottom: 18,
                  display: 'grid',
                  gap: 10,
                }}
              >
                <strong>Buat Permintaan Pencairan Baru (Menahan Saldo Atomik)</strong>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                    gap: 8,
                  }}
                >
                  <select
                    className="input"
                    required
                    value={campaignId}
                    onChange={(e) => setCampaignId(e.target.value)}
                  >
                    <option value="">-- Pilih kampanye --</option>
                    {balances.map((b) => (
                      <option key={b.campaignId} value={b.campaignId}>
                        {b.campaignTitle} (Tersedia: {formatIdrDisplay(b.availableBalanceIdr)})
                      </option>
                    ))}
                  </select>
                  <input
                    className="input"
                    required
                    inputMode="numeric"
                    placeholder="Nominal rupiah bulat"
                    value={amountIdr}
                    onChange={(e) => setAmountIdr(e.target.value.replace(/[^0-9]/g, ''))}
                  />
                  <select
                    className="input"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value as SupportedBank)}
                  >
                    {SUPPORTED_BANKS.map((bk) => (
                      <option key={bk} value={bk}>
                        {bk}
                      </option>
                    ))}
                  </select>
                  <input
                    className="input"
                    required
                    placeholder="Nomor rekening (dienkripsi)"
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value.replace(/[^0-9]/g, ''))}
                  />
                  <input
                    className="input"
                    required
                    placeholder="Nama pemilik rekening"
                    value={accountHolderName}
                    onChange={(e) => setAccountHolderName(e.target.value)}
                  />
                  <input
                    className="input"
                    required
                    placeholder="Label penerima tersamarkan (publik)"
                    value={recipientLabelMasked}
                    onChange={(e) => setRecipientLabelMasked(e.target.value)}
                  />
                </div>
                <input
                  className="input"
                  required
                  placeholder="Catatan mandat penerima / dasar pencairan"
                  value={mandateNote}
                  onChange={(e) => setMandateNote(e.target.value)}
                />
                <div>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={busyId === 'create'}
                  >
                    Ajukan &amp; Tahan Saldo
                  </button>
                </div>
              </form>
            )}

            {loading ? (
              <p role="status">Memuat daftar pencairan...</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Kampanye &amp; Tujuan</th>
                    <th>Nominal &amp; Status</th>
                    <th>Kontrol Ganda</th>
                    <th>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {payouts.length === 0 ? (
                    <tr>
                      <td colSpan={4}>Belum ada permintaan pencairan.</td>
                    </tr>
                  ) : (
                    payouts.map((p) => (
                      <tr key={p.id}>
                        <td>
                          <strong>{p.campaignTitle}</strong>
                          <div className="mono">{p.maskedDestination}</div>
                          <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                            Publik: {p.recipientLabelMasked} • Mandat: {p.mandateNote}
                          </div>
                          {p.bankReference && (
                            <div className="mono">Ref Bank: {p.bankReference}</div>
                          )}
                        </td>
                        <td>
                          <strong>{formatIdrDisplay(p.amountIdr)}</strong>
                          <div>
                            <span
                              className={`badge ${
                                p.status === 'PAID'
                                  ? 'badge-success'
                                  : p.status === 'REJECTED' || p.status === 'FAILED'
                                    ? 'badge-danger'
                                    : 'badge-warning'
                              }`}
                            >
                              {p.status}
                            </span>
                          </div>
                        </td>
                        <td style={{ fontSize: '0.82rem' }}>
                          <div>Pembuat: {p.createdByStaffName || p.createdByStaffId}</div>
                          <div>
                            Rekening:{' '}
                            {p.destinationVerifiedAt
                              ? `Terverifikasi (${p.destinationVerificationSource})`
                              : 'Belum diverifikasi'}
                          </div>
                          <div>
                            Penyetuju: {p.approvedByStaffName || p.approvedByStaffId || '-'}
                          </div>
                        </td>
                        <td>
                          <div style={{ display: 'grid', gap: 6, minWidth: 220 }}>
                            {p.status === 'PENDING_APPROVAL' && !p.destinationVerifiedAt && (
                              <>
                                <input
                                  className="input"
                                  placeholder="Sumber verifikasi rekening/mandat"
                                  value={verifySources[p.id] || ''}
                                  onChange={(e) =>
                                    setVerifySources((prev) => ({
                                      ...prev,
                                      [p.id]: e.target.value,
                                    }))
                                  }
                                />
                                <button
                                  type="button"
                                  className="btn btn-secondary"
                                  disabled={busyId === p.id}
                                  onClick={() => void handleVerifyDest(p.id)}
                                >
                                  Verifikasi Rekening
                                </button>
                              </>
                            )}

                            {p.status === 'PENDING_APPROVAL' &&
                              hasPerm('payouts:approve') &&
                              p.createdByStaffId !== me.id && (
                                <>
                                  <button
                                    type="button"
                                    className="btn btn-primary"
                                    disabled={busyId === p.id || !p.destinationVerifiedAt}
                                    onClick={() => void handleApprove(p.id)}
                                  >
                                    Setujui Pencairan
                                  </button>
                                  <input
                                    className="input"
                                    placeholder="Alasan tolak (min. 10 karakter)"
                                    value={rejectReasons[p.id] || ''}
                                    onChange={(e) =>
                                      setRejectReasons((prev) => ({
                                        ...prev,
                                        [p.id]: e.target.value,
                                      }))
                                    }
                                  />
                                  <button
                                    type="button"
                                    className="btn btn-danger"
                                    disabled={busyId === p.id}
                                    onClick={() => void handleReject(p.id)}
                                  >
                                    Tolak &amp; Lepas Hold
                                  </button>
                                </>
                              )}

                            {p.status === 'APPROVED' &&
                              hasPerm('payouts:record_transfer') && (
                                <>
                                  <label style={{ fontSize: '0.8rem' }}>
                                    Bukti transfer:
                                    <input
                                      type="file"
                                      accept=".pdf,.jpg,.jpeg,.png"
                                      onChange={(e) => void handleUploadProof(p.id, e)}
                                    />
                                  </label>
                                  <input
                                    className="input"
                                    placeholder="Referensi unik bank"
                                    value={bankRefs[p.id] || ''}
                                    onChange={(e) =>
                                      setBankRefs((prev) => ({
                                        ...prev,
                                        [p.id]: e.target.value,
                                      }))
                                    }
                                  />
                                  <button
                                    type="button"
                                    className="btn btn-primary"
                                    disabled={busyId === p.id}
                                    onClick={() => void handleRecordTransfer(p)}
                                  >
                                    Catat Transfer (PROCESSING)
                                  </button>
                                </>
                              )}

                            {p.status === 'PROCESSING' &&
                              hasPerm('payouts:record_transfer') && (
                                <>
                                  <input
                                    className="input"
                                    placeholder="Catatan mutasi bank"
                                    value={confirmNotes[p.id] || ''}
                                    onChange={(e) =>
                                      setConfirmNotes((prev) => ({
                                        ...prev,
                                        [p.id]: e.target.value,
                                      }))
                                    }
                                  />
                                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                    <button
                                      type="button"
                                      className="btn btn-primary"
                                      disabled={busyId === p.id}
                                      onClick={() => void handleConfirmOutcome(p.id, 'PAID')}
                                    >
                                      Konfirmasi PAID
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-secondary"
                                      disabled={busyId === p.id}
                                      onClick={() => void handleConfirmOutcome(p.id, 'UNCERTAIN')}
                                    >
                                      Belum Jelas
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-danger"
                                      disabled={busyId === p.id}
                                      onClick={() => void handleConfirmOutcome(p.id, 'FAILED')}
                                    >
                                      Gagal Definitif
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
          </>
        )}

        {subTab === 'reconciliation' && hasPerm('transactions:reconcile') && (
          <>
            <form
              onSubmit={handleRunRecon}
              style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}
            >
              <input
                type="date"
                className="input"
                style={{ width: 180 }}
                value={reconDate}
                onChange={(e) => setReconDate(e.target.value)}
              />
              <input
                className="input"
                style={{ flex: '1 1 240px' }}
                placeholder="Catatan rekonsiliasi harian (opsional)"
                value={reconNote}
                onChange={(e) => setReconNote(e.target.value)}
              />
              <button
                type="submit"
                className="btn btn-primary"
                disabled={busyId === 'recon'}
              >
                Jalankan Rekonsiliasi Harian
              </button>
            </form>

            <table className="table">
              <thead>
                <tr>
                  <th>Periode &amp; Waktu</th>
                  <th>Cocok</th>
                  <th>Beda Waktu / Selisih</th>
                  <th>Ringkasan Nilai</th>
                </tr>
              </thead>
              <tbody>
                {recons.length === 0 ? (
                  <tr>
                    <td colSpan={4}>Belum ada catatan rekonsiliasi harian.</td>
                  </tr>
                ) : (
                  recons.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <strong>{r.periodDate}</strong>
                        <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                          {new Date(r.createdAt).toLocaleString('id-ID')}
                        </div>
                      </td>
                      <td>
                        Donasi: {r.matchedDonationsCount} • Pencairan: {r.matchedPayoutsCount}
                      </td>
                      <td>
                        Waktu: {r.timingDifferencesCount} • Selisih: {r.valueDiscrepanciesCount}
                        {r.overdueDiscrepanciesCount > 0 && (
                          <div style={{ color: '#991b1b', fontSize: '0.8rem' }}>
                            &gt; 1 hari kerja: {r.overdueDiscrepanciesCount}
                          </div>
                        )}
                      </td>
                      <td>
                        <div>Donasi: {formatIdrDisplay(r.totalMatchedDonationsIdr)}</div>
                        <div>Pencairan: {formatIdrDisplay(r.totalMatchedPayoutsIdr)}</div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </>
        )}
      </section>
    </div>
  );
}
