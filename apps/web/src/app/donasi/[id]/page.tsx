'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import {
  formatIdrDisplay,
  type DonationDetailDto,
  type DonationReceiptDto,
} from '@smart-sedekah/shared';
import { ApiClientError, donationApi } from '@/lib/api';

function statusCopy(status: DonationDetailDto['status']): {
  badgeClass: string;
  label: string;
  description: string;
} {
  switch (status) {
    case 'PENDING':
      return {
        badgeClass: 'badge badge-warning',
        label: 'Menunggu konfirmasi',
        description:
          'Pembayaran QRIS belum terkonfirmasi oleh server. Jika Anda sudah membayar, tekan "Cek Status" tanpa membuat pesanan baru.',
      };
    case 'SETTLEMENT':
      return {
        badgeClass: 'badge badge-success',
        label: 'Berhasil (Settlement)',
        description:
          'Pembayaran QRIS telah terverifikasi server dan dicatat ke buku transaksi. Bukti resmi siap diunduh.',
      };
    case 'UNDER_REVIEW':
      return {
        badgeClass: 'badge badge-warning',
        label: 'Sedang diperiksa',
        description:
          'Kami sedang mencocokkan status atau nominal transaksi bersama tim Keuangan. Anda tidak perlu membayar ulang saat ini.',
      };
    case 'REFUND':
    case 'PARTIAL_REFUND':
    case 'REVERSAL':
      return {
        badgeClass: 'badge badge-info',
        label: `Terkoreksi (${status})`,
        description:
          'Catatan koreksi atau pengembalian dana telah ditambahkan tanpa menghapus bukti awal.',
      };
    default:
      return {
        badgeClass: 'badge badge-danger',
        label: status,
        description:
          'Pesanan tidak berhasil diselesaikan (kedaluwarsa/dibatalkan/ditolak). Anda dapat membuat pesanan baru selama kampanye masih aktif.',
      };
  }
}

export default function DonationStatusPage() {
  const params = useParams<{ id: string }>();
  const donationId = params.id;

  const [donation, setDonation] = useState<DonationDetailDto | null>(null);
  const [receipt, setReceipt] = useState<DonationReceiptDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDonation = useCallback(async () => {
    setError(null);
    try {
      const data = await donationApi.getOne(donationId);
      setDonation(data);
      if (data.receiptAvailable) {
        const rec = await donationApi.getReceipt(donationId).catch(() => null);
        setReceipt(rec);
      } else {
        setReceipt(null);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Gagal memuat status donasi.',
      );
    } finally {
      setLoading(false);
    }
  }, [donationId]);

  useEffect(() => {
    void loadDonation();
  }, [loadDonation]);

  const handleCheckStatus = async () => {
    setChecking(true);
    setError(null);
    try {
      const fresh = await donationApi.checkStatus(donationId);
      setDonation(fresh);
      if (fresh.receiptAvailable) {
        const rec = await donationApi.getReceipt(donationId).catch(() => null);
        setReceipt(rec);
      }
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Gagal memeriksa status pembayaran ke server.',
      );
    } finally {
      setChecking(false);
    }
  };

  if (loading) {
    return (
      <div className="card" role="status">
        Memeriksa status pembayaran dari server...
      </div>
    );
  }

  if (error || !donation) {
    return (
      <div className="card">
        <div className="alert alert-danger" role="alert">
          {error || 'Transaksi tidak ditemukan.'}
        </div>
        <Link href="/riwayat" className="btn btn-secondary">
          ← Ke Riwayat Donasi
        </Link>
      </div>
    );
  }

  const info = statusCopy(donation.status);

  return (
    <div style={{ display: 'grid', gap: 20, maxWidth: 780, margin: '0 auto' }}>
      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className={info.badgeClass}>{info.label}</span>
          <span className="muted" style={{ fontSize: '0.86rem' }}>
            Order ID: <strong>{donation.orderId}</strong>
          </span>
        </div>

        <h1 style={{ margin: '10px 0 6px', fontSize: '1.5rem' }}>
          {donation.campaignTitle}
        </h1>
        <p className="muted" style={{ marginTop: 0 }}>
          {info.description}
        </p>

        <table className="table" style={{ marginBottom: 16 }}>
          <tbody>
            <tr>
              <th>Nominal Pokok</th>
              <td>{formatIdrDisplay(donation.amountIdr)}</td>
            </tr>
            <tr>
              <th>Biaya Donatur</th>
              <td>{formatIdrDisplay(donation.feeIdr)}</td>
            </tr>
            <tr>
              <th>Total Dibayar</th>
              <td>
                <strong>{formatIdrDisplay(donation.grossIdr)}</strong>
              </td>
            </tr>
            <tr>
              <th>Metode Pembayaran</th>
              <td>{donation.method ? donation.method.toUpperCase() : 'QRIS'}</td>
            </tr>
            <tr>
              <th>Tampilan Nama</th>
              <td>{donation.anonymous ? 'Hamba Allah (Anonim)' : 'Nama Akun Anda'}</td>
            </tr>
            {donation.message && (
              <tr>
                <th>Doa / Pesan</th>
                <td>{donation.message}</td>
              </tr>
            )}
            {donation.paymentExpiresAt && donation.status === 'PENDING' && (
              <tr>
                <th>Batas Waktu Sesi</th>
                <td>{new Date(donation.paymentExpiresAt).toLocaleString('id-ID')}</td>
              </tr>
            )}
            {donation.settledAt && (
              <tr>
                <th>Waktu Settlement</th>
                <td>{new Date(donation.settledAt).toLocaleString('id-ID')}</td>
              </tr>
            )}
          </tbody>
        </table>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {donation.status === 'PENDING' && donation.checkoutUrl && (
            <a href={donation.checkoutUrl} className="btn btn-primary">
              Buka QRIS Pembayaran →
            </a>
          )}

          {(donation.status === 'PENDING' || donation.status === 'UNDER_REVIEW') && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={checking}
              onClick={handleCheckStatus}
            >
              {checking ? 'Memeriksa Server...' : 'Cek Status'}
            </button>
          )}

          {donation.receiptAvailable && (
            <a
              href={donationApi.getReceiptPdfUrl(donation.id)}
              className="btn btn-primary"
              target="_blank"
              rel="noreferrer"
            >
              Unduh Bukti Resmi (PDF)
            </a>
          )}

          {(donation.status === 'EXPIRE' ||
            donation.status === 'CANCEL' ||
            donation.status === 'DENY' ||
            donation.status === 'FAILURE') &&
            donation.campaignSlug && (
              <Link
                href={`/kampanye/${donation.campaignSlug}`}
                className="btn btn-primary"
              >
                Buat Pesanan Donasi Baru
              </Link>
            )}

          <Link href="/riwayat" className="btn btn-secondary">
            Lihat Riwayat Donasi
          </Link>
        </div>
      </section>

      {receipt && (
        <section className="card">
          <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>
            Bukti Donasi Resmi ({receipt.receiptNumber})
          </h2>
          <p className="muted" style={{ marginTop: 0, fontSize: '0.9rem' }}>
            ID Transaksi Pembayaran: <strong>{receipt.transactionId || '-'}</strong> • Penyelenggara:{' '}
            <strong>{receipt.organizerDisplayName}</strong> • Pokok Bersih:{' '}
            <strong>{formatIdrDisplay(receipt.netPrincipalIdr)}</strong>
          </p>

          {receipt.corrections.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <h3 style={{ fontSize: '1rem', marginBottom: 8 }}>
                Catatan Koreksi &amp; Pengembalian Dana
              </h3>
              <table className="table">
                <thead>
                  <tr>
                    <th>Waktu</th>
                    <th>Jenis</th>
                    <th>Nominal</th>
                    <th>Keterangan</th>
                  </tr>
                </thead>
                <tbody>
                  {receipt.corrections.map((c, idx) => (
                    <tr key={idx}>
                      <td>{new Date(c.recordedAt).toLocaleString('id-ID')}</td>
                      <td>{c.type}</td>
                      <td>{formatIdrDisplay(c.amountIdr)}</td>
                      <td>{c.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
