'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  formatIdrDisplay,
  type CampaignPublicDto,
} from '@smart-sedekah/shared';
import { campaignApi, resolveApiAssetUrl } from '@/lib/api';
import {
  ArrowRightIcon,
  BrandLogoIcon,
  LockIcon,
  ReceiptIcon,
  ShieldCheckIcon,
  SparklesIcon,
} from '@/components/Icons';

export default function HomePage() {
  const [campaigns, setCampaigns] = useState<CampaignPublicDto[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    campaignApi
      .listPublic()
      .then((res) => setCampaigns(res.items.slice(0, 4)))
      .catch(() => setCampaigns([]))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
      {/* HERO EDITORIAL EMERALD */}
      <section className="hero-banner">
        <div className="hero-content">
          <span className="hero-pill">
            <SparklesIcon size={14} />
            Verifikasi Berkas Berlapis · Audit Dana Real-Time
          </span>
          <h1 className="hero-title">
            Sedekah lebih tenang dengan transparansi dari donasi hingga penyaluran.
          </h1>
          <p className="hero-subtitle">
            Setiap kampanye melewati pemeriksaan KTP, surat resmi, dan rincian
            anggaran sebelum tayang. Berdonasi cepat via QRIS atau ajukan
            bantuan warga dari satu akun terpadu.
          </p>
          <div className="hero-actions">
            <Link href="/jelajahi" className="btn btn-hero-light">
              Jelajahi Kampanye
              <ArrowRightIcon size={17} />
            </Link>
            <Link href="/kampanye-saya" className="btn btn-hero-ghost">
              Ajukan Kampanye
            </Link>
            <Link href="/riwayat" className="btn btn-hero-ghost">
              Bukti Donasi PDF
            </Link>
          </div>
        </div>

        <aside className="hero-glass-panel" aria-label="Jaminan transparansi">
          <div className="hero-metric">
            <span className="hero-metric-icon">
              <ShieldCheckIcon size={18} />
            </span>
            <div>
              <strong>Publikasi Terkendali</strong>
              <span>4 berkas wajib diperiksa &amp; disetujui tim verifikasi</span>
            </div>
          </div>
          <div className="hero-metric">
            <span className="hero-metric-icon">
              <LockIcon size={18} />
            </span>
            <div>
              <strong>Privasi Hamba Allah</strong>
              <span>Nama donatur disembunyikan penuh hingga level API</span>
            </div>
          </div>
          <div className="hero-metric">
            <span className="hero-metric-icon">
              <ReceiptIcon size={18} />
            </span>
            <div>
              <strong>Rp0 Biaya Tambahan Donatur</strong>
              <span>Buku transaksi tunggal &amp; bukti PDF resmi QRIS</span>
            </div>
          </div>
        </aside>
      </section>

      {/* NILAI UTAMA BENTO GRID */}
      <section className="grid-3" aria-label="Keunggulan Smart Sedekah">
        <article className="card-interactive">
          <div className="icon-tile">
            <ShieldCheckIcon size={22} />
          </div>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.12rem' }}>
            Verifikasi 4 Berkas Wajib
          </h2>
          <p className="muted" style={{ margin: 0, fontSize: '0.92rem' }}>
            Hanya versi kampanye yang lolos pemeriksaan KTP, surat resmi penerbit,
            proposal anggaran, dan persetujuan Admin yang tampil di katalog publik.
          </p>
        </article>

        <article className="card-interactive">
          <div className="icon-tile">
            <LockIcon size={22} />
          </div>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.12rem' }}>
            Privasi &amp; Keamanan UU PDP
          </h2>
          <p className="muted" style={{ margin: 0, fontSize: '0.92rem' }}>
            Dokumen identitas terenkripsi privat dengan watermark sesi. Daftar nama
            donatur tidak pernah diekspos secara publik.
          </p>
        </article>

        <article className="card-interactive">
          <div className="icon-tile">
            <ReceiptIcon size={22} />
          </div>
          <h2 style={{ margin: '0 0 8px', fontSize: '1.12rem' }}>
            Pencairan Dual-Control
          </h2>
          <p className="muted" style={{ margin: 0, fontSize: '0.92rem' }}>
            Penyaluran dana memerlukan persetujuan dua petugas keuangan berbeda
            dan disertai laporan penggunaan terverifikasi untuk publik.
          </p>
        </article>
      </section>

      {/* KAMPANYE TERVERIFIKASI */}
      <section aria-labelledby="kampanye-terverifikasi">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            marginBottom: 18,
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <span className="badge badge-success" style={{ marginBottom: 8 }}>
              Pilihan Terverifikasi
            </span>
            <h2 id="kampanye-terverifikasi" style={{ margin: 0, fontSize: '1.45rem' }}>
              Kampanye Aktif Siap Dibantu
            </h2>
          </div>
          <Link href="/jelajahi" className="btn btn-secondary btn-sm">
            Lihat Semua Kampanye
            <ArrowRightIcon size={15} />
          </Link>
        </div>

        {loading ? (
          <div className="card" role="status">
            <p className="muted" style={{ margin: 0 }}>
              Memuat kampanye aktif terverifikasi...
            </p>
          </div>
        ) : campaigns.length === 0 ? (
          <div className="alert alert-info" role="status">
            Belum ada kampanye aktif saat ini.
          </div>
        ) : (
          <div className="grid-2">
            {campaigns.map((c) => (
              <article key={c.id} className="campaign-card">
                <Link
                  href={`/kampanye/${c.slug}`}
                  className="campaign-cover"
                  aria-label={`Lihat detail kampanye ${c.title}`}
                >
                  {c.publicPhotos[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={resolveApiAssetUrl(c.publicPhotos[0].url)}
                      alt={c.title}
                      loading="lazy"
                    />
                  ) : (
                    <div className="campaign-cover-placeholder">
                      <BrandLogoIcon size={64} />
                      <span>Kampanye Terverifikasi</span>
                    </div>
                  )}
                  <div className="campaign-cover-overlay">
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      <span className="badge badge-info">{c.category}</span>
                      <span className="badge badge-success">
                        <ShieldCheckIcon size={12} />
                        Terverifikasi
                      </span>
                    </div>
                    {c.publicPhotos.length > 1 && (
                      <span
                        className="badge"
                        style={{
                          background: 'rgba(15, 23, 42, 0.72)',
                          color: '#ffffff',
                        }}
                      >
                        {c.publicPhotos.length} Foto
                      </span>
                    )}
                  </div>
                </Link>

                <div className="campaign-body">
                  <div>
                    <h3 style={{ margin: '0 0 6px', fontSize: '1.14rem', lineHeight: 1.3 }}>
                      <Link
                        href={`/kampanye/${c.slug}`}
                        className="campaign-title-link"
                      >
                        {c.title}
                      </Link>
                    </h3>
                    <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>
                      {c.organizerDisplayName} · {c.maskedBeneficiaryLabel} ·{' '}
                      {c.generalLocation}
                    </p>
                  </div>

                  <div>
                    <div className="progress-track" style={{ marginBottom: 8 }}>
                      <div
                        className="progress-fill"
                        style={{ width: `${c.progressBarPercent}%` }}
                      />
                    </div>
                    <div
                      className="tabular"
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: '0.88rem',
                        gap: 8,
                      }}
                    >
                      <strong>
                        {formatIdrDisplay(c.raisedIdr)}{' '}
                        <span style={{ color: 'var(--color-primary)' }}>
                          ({c.progressPercent}%)
                        </span>
                      </strong>
                      <span className="muted">
                        Target {formatIdrDisplay(c.targetIdr)}
                      </span>
                    </div>
                  </div>

                  <Link
                    href={`/kampanye/${c.slug}`}
                    className="btn btn-primary"
                    style={{ marginTop: 'auto', width: '100%' }}
                  >
                    Lihat Detail &amp; Sedekah
                    <ArrowRightIcon size={16} />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
