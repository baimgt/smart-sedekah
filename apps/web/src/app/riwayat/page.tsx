'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import {
  DONATION_STATUSES,
  formatIdrDisplay,
  type DonationDetailDto,
} from '@smart-sedekah/shared';
import { ApiClientError, donationApi } from '@/lib/api';
import { ReceiptIcon } from '@/components/Icons';

export default function RiwayatPage() {
  const [items, setItems] = useState<DonationDetailDto[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await donationApi.listMine({
        status: statusFilter || undefined,
        limit: 50,
      });
      setItems(res.items);
      setUnauthenticated(false);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        setUnauthenticated(true);
      } else {
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Gagal memuat riwayat donasi.',
        );
      }
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  if (unauthenticated) {
    return (
      <div className="card" style={{ textAlign: 'center', padding: 40 }}>
        <div className="icon-tile" style={{ margin: '0 auto 14px' }}>
          <ReceiptIcon size={22} />
        </div>
        <h1 style={{ margin: '0 0 8px', fontSize: '1.5rem' }}>Riwayat Donasi</h1>
        <p className="muted" style={{ maxWidth: 460, margin: '0 auto 20px' }}>
          Masuk ke akun Anda untuk melihat daftar transaksi dan mengunduh bukti
          donasi resmi lintas perangkat.
        </p>
        <Link href="/masuk?next=/riwayat" className="btn btn-primary">
          Masuk Akun
        </Link>
      </div>
    );
  }

  return (
    <div className="card">
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 14,
          flexWrap: 'wrap',
          marginBottom: 20,
        }}
      >
        <div>
          <h1 style={{ margin: 0, fontSize: '1.55rem' }}>
            Riwayat &amp; Bukti Donasi
          </h1>
          <p className="muted" style={{ margin: '4px 0 0', fontSize: '0.92rem' }}>
            Bukti PDF resmi terbit otomatis setelah pembayaran QRIS terverifikasi
            server.
          </p>
        </div>

        <select
          aria-label="Filter status transaksi"
          className="input"
          style={{ width: 220 }}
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
      </div>

      {loading && (
        <div className="alert alert-info" role="status">
          Memuat riwayat transaksi donasi Anda...
        </div>
      )}

      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}

      {!loading && !error && items.length === 0 && (
        <div className="alert alert-info" role="status">
          Belum ada transaksi donasi yang cocok.{' '}
          <Link href="/jelajahi" style={{ fontWeight: 700 }}>
            Jelajahi kampanye aktif →
          </Link>
        </div>
      )}

      {!loading && items.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Order &amp; Kampanye</th>
                <th>Nominal &amp; Metode</th>
                <th>Status</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {items.map((d) => (
                <tr key={d.id}>
                  <td>
                    <strong>{d.campaignTitle}</strong>
                    <div className="muted mono" style={{ fontSize: '0.8rem', marginTop: 2 }}>
                      {d.orderId} · {new Date(d.createdAt).toLocaleString('id-ID')}
                    </div>
                    {d.receiptNumber && (
                      <div style={{ fontSize: '0.82rem', marginTop: 2 }}>
                        Bukti: <strong className="mono">{d.receiptNumber}</strong>
                      </div>
                    )}
                  </td>
                  <td className="tabular">
                    <strong>{formatIdrDisplay(d.grossIdr)}</strong>
                    <div className="muted" style={{ fontSize: '0.82rem' }}>
                      {d.method || 'Belum dipilih'}
                      {d.refundedIdr !== '0' &&
                        ` · Dikembalikan ${formatIdrDisplay(d.refundedIdr)}`}
                    </div>
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        d.status === 'SETTLEMENT'
                          ? 'badge-success'
                          : d.status === 'PENDING' || d.status === 'UNDER_REVIEW'
                            ? 'badge-warning'
                            : d.status === 'REFUND' ||
                                d.status === 'PARTIAL_REFUND' ||
                                d.status === 'REVERSAL'
                              ? 'badge-info'
                              : 'badge-danger'
                      }`}
                    >
                      {d.status === 'PENDING' ? 'Menunggu konfirmasi' : d.status}
                    </span>
                  </td>
                  <td>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <Link href={`/donasi/${d.id}`} className="btn btn-secondary btn-sm">
                        Detail
                      </Link>
                      {d.receiptAvailable && (
                        <a
                          href={donationApi.getReceiptPdfUrl(d.id)}
                          className="btn btn-primary btn-sm"
                          target="_blank"
                          rel="noreferrer"
                        >
                          Unduh PDF
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
