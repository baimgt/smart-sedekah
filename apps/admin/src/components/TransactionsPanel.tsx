'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  DONATION_STATUSES,
  PAYMENT_METHODS,
  formatIdrDisplay,
  type AdminTransactionItemDto,
  type LedgerEntryDto,
  type StaffPermission,
} from '@smart-sedekah/shared';
import { adminApi, AdminApiError } from '@/lib/admin-api';

interface TransactionsPanelProps {
  hasPerm: (perm: StaffPermission) => boolean;
  globalSearchQuery: string;
  onSessionExpired: () => void;
}

export function TransactionsPanel({
  hasPerm,
  globalSearchQuery,
  onSessionExpired,
}: TransactionsPanelProps) {
  const [items, setItems] = useState<AdminTransactionItemDto[]>([]);
  const [ledger, setLedger] = useState<LedgerEntryDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'transactions' | 'ledger'>('transactions');

  // Filter A03
  const [statusFilter, setStatusFilter] = useState('');
  const [methodFilter, setMethodFilter] = useState('');
  const [discrepancyOnly, setDiscrepancyOnly] = useState(false);

  // SSE + fallback polling 15 detik (PRD 7.1)
  const [streamMode, setStreamMode] = useState<'sse' | 'polling'>('sse');
  const [lastSyncTime, setLastSyncTime] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [feedback, setFeedback] = useState<{
    type: 'success' | 'danger';
    text: string;
  } | null>(null);
  const [resolutionNotes, setResolutionNotes] = useState<Record<string, string>>({});
  const [manualRefs, setManualRefs] = useState<Record<string, string>>({});
  const [manualNotes, setManualNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [txRes, ledgerRes] = await Promise.all([
        adminApi.listTransactions({
          q: globalSearchQuery || undefined,
          status: statusFilter || undefined,
          method: methodFilter || undefined,
          discrepancyOnly,
          limit: 50,
        }),
        adminApi.listLedgerEntries({
          q: globalSearchQuery || undefined,
          limit: 50,
        }),
      ]);
      setItems(txRes.items);
      setLedger(ledgerRes.items);
      setLastSyncTime(new Date().toLocaleTimeString('id-ID'));
      setSyncError(null);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        onSessionExpired();
        return;
      }
      setSyncError(
        err instanceof AdminApiError
          ? err.message
          : 'Sinkronisasi transaksi gagal; menampilkan data terakhir.',
      );
    } finally {
      setLoading(false);
    }
  }, [
    discrepancyOnly,
    globalSearchQuery,
    methodFilter,
    onSessionExpired,
    statusFilter,
  ]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Koneksi SSE real-time dengan fallback polling 15 detik bila SSE putus (PRD 7.1)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
      setStreamMode('polling');
      return;
    }

    const es = new EventSource(adminApi.getTransactionStreamUrl(), {
      withCredentials: true,
    });

    es.onopen = () => {
      setStreamMode('sse');
      setSyncError(null);
    };

    es.addEventListener('transaction_updated', (ev: MessageEvent) => {
      try {
        const updated = JSON.parse(ev.data) as AdminTransactionItemDto;
        setLastSyncTime(new Date().toLocaleTimeString('id-ID'));
        setItems((prev) => {
          const exists = prev.some((item) => item.id === updated.id);
          if (exists) {
            return prev.map((item) => (item.id === updated.id ? updated : item));
          }
          return [updated, ...prev];
        });
      } catch {
        // Abaikan event tak terurai
      }
    });

    es.addEventListener('heartbeat', () => {
      setLastSyncTime(new Date().toLocaleTimeString('id-ID'));
    });

    es.onerror = () => {
      setStreamMode('polling');
      es.close();
    };

    return () => {
      es.close();
    };
  }, []);

  useEffect(() => {
    if (streamMode !== 'polling') return;
    const timer = window.setInterval(() => {
      void loadData();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [streamMode, loadData]);

  const handleRecheck = async (id: string) => {
    setBusyId(id);
    setFeedback(null);
    try {
      const updated = await adminApi.recheckTransaction(id);
      setItems((prev) => prev.map((item) => (item.id === id ? updated : item)));
      setLastSyncTime(new Date().toLocaleTimeString('id-ID'));
      setFeedback({
        type: 'success',
        text: `Pemeriksaan ulang mutasi untuk ${updated.orderId} selesai (status: ${updated.status}).`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text:
          err instanceof AdminApiError
            ? err.message
            : 'Gagal menjalankan pemeriksaan ulang.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveDiscrepancy = async (id: string) => {
    const note = (resolutionNotes[id] || '').trim();
    if (note.length < 10) {
      setFeedback({
        type: 'danger',
        text: 'Catatan tindak lanjut selisih wajib minimal 10 karakter.',
      });
      return;
    }
    setBusyId(id);
    setFeedback(null);
    try {
      const updated = await adminApi.resolveDiscrepancy(id, {
        action: 'MARK_RESOLVED_NO_CREDIT',
        resolutionNote: note,
      });
      setItems((prev) => prev.map((item) => (item.id === id ? updated : item)));
      setFeedback({
        type: 'success',
        text: `Kasus selisih ${updated.orderId} ditandai selesai (tanpa penambahan kredit palsu).`,
      });
    } catch (err) {
      setFeedback({
        type: 'danger',
        text:
          err instanceof AdminApiError
            ? err.message
            : 'Gagal memperbarui kasus selisih.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmManualQris = async (txId: string) => {
    const merchantTransactionId = (manualRefs[txId] || '').trim();
    const note = (manualNotes[txId] || '').trim();
    setBusyId(txId);
    setFeedback(null);
    try {
      const updated = await adminApi.confirmManualQris(txId, {
        merchantTransactionId,
        note,
      });
      setItems((prev) => prev.map((it) => (it.id === txId ? updated : it)));
      setFeedback({
        type: 'success',
        text: `Mutasi QRIS ${updated.orderId} dikonfirmasi lunas (ref: ${merchantTransactionId}) dan dicatat di buku transaksi.`,
      });
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text:
          err instanceof AdminApiError
            ? err.message
            : 'Gagal mengonfirmasi mutasi QRIS manual.',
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
            marginBottom: 12,
          }}
        >
          <div>
            <h1 style={{ margin: 0, fontSize: '1.35rem' }}>
              A03 · Pemantauan Transaksi &amp; Buku Transaksi
            </h1>
            <div style={{ fontSize: '0.84rem', color: '#475569', marginTop: 4 }}>
              Mode sinkronisasi:{' '}
              <strong>
                {streamMode === 'sse'
                  ? 'SSE Real-Time Aktif'
                  : 'Polling Cadangan 15 Detik'}
              </strong>
              {lastSyncTime && ` • Sinkronisasi terakhir: ${lastSyncTime}`}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn ${viewMode === 'transactions' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setViewMode('transactions')}
            >
              Transaksi ({items.length})
            </button>
            <button
              type="button"
              className={`btn ${viewMode === 'ledger' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setViewMode('ledger')}
            >
              Buku Transaksi ({ledger.length})
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void loadData()}
            >
              Segarkan
            </button>
          </div>
        </div>

        {streamMode === 'polling' && (
          <div className="alert alert-warning" role="status">
            Koneksi SSE real-time terputus — dasbor otomatis beralih ke polling setiap 15 detik.
          </div>
        )}

        {syncError && (
          <div className="alert alert-danger" role="alert">
            {syncError} {lastSyncTime && `(Data terakhir: ${lastSyncTime})`}
          </div>
        )}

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

        {viewMode === 'transactions' && (
          <>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                gap: 10,
                marginBottom: 14,
                alignItems: 'center',
              }}
            >
              <select
                aria-label="Filter status transaksi"
                className="input"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="">Semua status</option>
                {DONATION_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter metode pembayaran"
                className="input"
                value={methodFilter}
                onChange={(e) => setMethodFilter(e.target.value)}
              >
                <option value="">Semua metode</option>
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>

              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.9rem' }}>
                <input
                  type="checkbox"
                  checked={discrepancyOnly}
                  onChange={(e) => setDiscrepancyOnly(e.target.checked)}
                />
                Hanya kasus selisih / perhatian
              </label>
            </div>

            {loading ? (
              <p role="status">Memuat daftar transaksi...</p>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Order ID &amp; Kampanye</th>
                    <th>Nominal &amp; Metode</th>
                    <th>Status &amp; Sinkronisasi</th>
                    <th>Tindakan Keuangan</th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={4}>Tidak ada transaksi yang cocok.</td>
                    </tr>
                  ) : (
                    items.map((tx) => (
                      <tr key={tx.id}>
                        <td>
                          <strong className="mono">{tx.orderId}</strong>
                          <div>{tx.campaignTitle}</div>
                          <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                            TxID: {tx.transactionId || '-'} • Donatur: {tx.donorEmail}{' '}
                            {tx.anonymous ? '(Anonim di publik/penggalang)' : ''}
                          </div>
                        </td>
                        <td>
                          <strong>{formatIdrDisplay(tx.grossIdr)}</strong>
                          <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                            Metode: {tx.method || '-'}
                            {tx.refundedIdr !== '0' &&
                              ` • Refund: ${formatIdrDisplay(tx.refundedIdr)}`}
                          </div>
                        </td>
                        <td>
                          <span
                            className={`badge ${
                              tx.status === 'SETTLEMENT'
                                ? 'badge-success'
                                : tx.status === 'PENDING' ||
                                    tx.status === 'UNDER_REVIEW'
                                  ? 'badge-warning'
                                  : 'badge-danger'
                            }`}
                          >
                            {tx.status}
                          </span>
                          {tx.discrepancyFlag && (
                            <div style={{ color: '#991b1b', fontSize: '0.82rem', marginTop: 4 }}>
                              <strong>SELISIH:</strong> {tx.discrepancyReason}
                            </div>
                          )}
                          {tx.payoutHoldFlag && (
                            <div style={{ color: '#92400e', fontSize: '0.82rem' }}>
                              Pencairan ditahan (hold)
                            </div>
                          )}
                          <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: 4 }}>
                            Sync:{' '}
                            {tx.lastSyncedAt
                              ? new Date(tx.lastSyncedAt).toLocaleString('id-ID')
                              : '-'}
                          </div>
                        </td>
                        <td>
                          <div style={{ display: 'grid', gap: 6 }}>
                            {hasPerm('transactions:reconcile') && (
                              <button
                                type="button"
                                className="btn btn-secondary"
                                disabled={busyId === tx.id}
                                onClick={() => void handleRecheck(tx.id)}
                              >
                                {busyId === tx.id
                                  ? 'Memeriksa...'
                                  : tx.paymentProvider === 'SHOPEEPAY_GATEWAY'
                                    ? 'Cek Mutasi QRIS'
                                    : 'Periksa Ulang (GET Status)'}
                              </button>
                            )}
                            {tx.paymentProvider === 'SHOPEEPAY_GATEWAY' &&
                              tx.status === 'PENDING' &&
                              hasPerm('transactions:reconcile') && (
                                <div style={{ display: 'grid', gap: 6, marginTop: 4 }}>
                                  <input
                                    className="input"
                                    placeholder="ID Transaksi ShopeePay Merchant"
                                    value={manualRefs[tx.id] || ''}
                                    onChange={(e) =>
                                      setManualRefs((prev) => ({
                                        ...prev,
                                        [tx.id]: e.target.value,
                                      }))
                                    }
                                  />
                                  <input
                                    className="input"
                                    placeholder="Catatan verifikasi mutasi (min. 10 kar.)"
                                    value={manualNotes[tx.id] || ''}
                                    onChange={(e) =>
                                      setManualNotes((prev) => ({
                                        ...prev,
                                        [tx.id]: e.target.value,
                                      }))
                                    }
                                  />
                                  <button
                                    type="button"
                                    className="btn btn-primary"
                                    disabled={busyId === tx.id}
                                    onClick={() =>
                                      void handleConfirmManualQris(tx.id)
                                    }
                                  >
                                    Konfirmasi Mutasi QRIS Manual
                                  </button>
                                </div>
                              )}
                            {tx.discrepancyFlag &&
                              hasPerm('transactions:reconcile') && (
                                <div style={{ display: 'grid', gap: 6 }}>
                                  <input
                                    className="input"
                                    placeholder="Catatan resolusi selisih (min. 10 karakter)"
                                    value={resolutionNotes[tx.id] || ''}
                                    onChange={(e) =>
                                      setResolutionNotes((prev) => ({
                                        ...prev,
                                        [tx.id]: e.target.value,
                                      }))
                                    }
                                  />
                                  <button
                                    type="button"
                                    className="btn btn-primary"
                                    disabled={busyId === tx.id}
                                    onClick={() => void handleResolveDiscrepancy(tx.id)}
                                  >
                                    Catat Resolusi Selisih
                                  </button>
                                </div>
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

        {viewMode === 'ledger' && (
          <table className="table">
            <thead>
              <tr>
                <th>Waktu</th>
                <th>Source Key (Unik)</th>
                <th>Jenis &amp; Arah</th>
                <th>Nominal</th>
              </tr>
            </thead>
            <tbody>
              {ledger.length === 0 ? (
                <tr>
                  <td colSpan={4}>Belum ada entri buku transaksi.</td>
                </tr>
              ) : (
                ledger.map((entry) => (
                  <tr key={entry.id}>
                    <td>{new Date(entry.createdAt).toLocaleString('id-ID')}</td>
                    <td className="mono">
                      {entry.sourceKey}
                      <div style={{ color: '#64748b' }}>Ref: {entry.refId || '-'}</div>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          entry.direction === 'CREDIT'
                            ? 'badge-success'
                            : 'badge-danger'
                        }`}
                      >
                        {entry.entryType} ({entry.direction})
                      </span>
                    </td>
                    <td>
                      <strong>{formatIdrDisplay(entry.amountIdr)}</strong>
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
