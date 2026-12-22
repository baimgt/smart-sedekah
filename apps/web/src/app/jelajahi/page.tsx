'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  CAMPAIGN_CATEGORIES,
  formatIdrDisplay,
  type CampaignPublicDto,
} from '@smart-sedekah/shared';
import { campaignApi, resolveApiAssetUrl } from '@/lib/api';
import {
  ArrowRightIcon,
  SearchIcon,
  ShieldCheckIcon,
} from '@/components/Icons';

export default function JelajahiPage() {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>('');
  const [campaigns, setCampaigns] = useState<CampaignPublicDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const hasFilter = query.trim().length > 0 || category.length > 0;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    campaignApi
      .listPublic({ q: query, category })
      .then((res) => {
        if (!cancelled) {
          setCampaigns(res.items);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('Gagal memuat katalog kampanye aktif.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [query, category]);

  return (
    <div style={{ display: 'grid', gap: 22 }}>
      <section className="card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: 16,
            flexWrap: 'wrap',
            marginBottom: 18,
          }}
        >
          <div>
            <span className="badge badge-success" style={{ marginBottom: 8 }}>
              <ShieldCheckIcon size={13} />
              Katalog Publik Terverifikasi
            </span>
            <h1 style={{ margin: '0 0 6px', fontSize: '1.75rem' }}>
              Jelajahi Kampanye Aktif
            </h1>
            <p className="muted" style={{ margin: 0, maxWidth: 640 }}>
              Semua kampanye di bawah ini telah lolos pemeriksaan berkas dan
              mendapat persetujuan publikasi resmi.
            </p>
          </div>

          <div style={{ position: 'relative', flex: '1 1 280px', maxWidth: 380 }}>
            <label htmlFor="cari-kampanye" style={{ position: 'absolute', left: -9999 }}>
              Cari judul kampanye
            </label>
            <SearchIcon
              size={17}
              style={{
                position: 'absolute',
                left: 14,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--color-text-muted)',
                pointerEvents: 'none',
              }}
            />
            <input
              id="cari-kampanye"
              className="input"
              style={{ paddingLeft: 42 }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari air bersih, beasiswa, darurat..."
            />
          </div>
        </div>

        <div className="pill-group" role="group" aria-label="Filter kategori">
          <button
            type="button"
            className="pill"
            aria-pressed={category === ''}
            onClick={() => setCategory('')}
          >
            Semua Kategori
          </button>
          {CAMPAIGN_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              className="pill"
              aria-pressed={category === cat}
              onClick={() => setCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
      </section>

      {loading && (
        <div className="alert alert-info" role="status">
          Memuat kampanye aktif terverifikasi...
        </div>
      )}

      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}

      {!loading && !error && campaigns.length === 0 && (
        <div className="card" style={{ textAlign: 'center', padding: 40 }} role="status">
          <h2 style={{ marginTop: 0, fontSize: '1.2rem' }}>
            Belum ada kampanye aktif yang cocok
          </h2>
          <p className="muted" style={{ maxWidth: 480, margin: '0 auto 18px' }}>
            Katalog publik hanya menampilkan kampanye yang telah lolos verifikasi
            dokumen dan masih dalam masa aktif.
          </p>
          {hasFilter && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setQuery('');
                setCategory('');
              }}
            >
              Reset Filter Pencarian
            </button>
          )}
        </div>
      )}

      {!loading && campaigns.length > 0 && (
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
                    <ShieldCheckIcon size={32} />
                    <span>Kampanye Terverifikasi</span>
                  </div>
                )}
                <div className="campaign-cover-overlay">
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <span className="badge badge-info">{c.category}</span>
                    <span className="badge badge-success">
                      <ShieldCheckIcon size={12} />
                      Terverifikasi{' '}
                      {c.verifiedAt
                        ? new Date(c.verifiedAt).toLocaleDateString('id-ID')
                        : ''}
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
                  <h2 style={{ margin: '0 0 6px', fontSize: '1.14rem', lineHeight: 1.3 }}>
                    <Link
                      href={`/kampanye/${c.slug}`}
                      className="campaign-title-link"
                    >
                      {c.title}
                    </Link>
                  </h2>
                  <p className="muted" style={{ margin: 0, fontSize: '0.86rem' }}>
                    {c.organizerDisplayName} · {c.maskedBeneficiaryLabel} ·{' '}
                    {c.generalLocation}
                  </p>
                </div>

                <div>
                  <div
                    className="progress-track"
                    style={{ marginBottom: 8 }}
                    aria-label={`Progres ${c.progressPercent}%`}
                  >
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
                    }}
                  >
                    <strong>Terkumpul {formatIdrDisplay(c.raisedIdr)}</strong>
                    <span className="muted">
                      Target {formatIdrDisplay(c.targetIdr)}
                    </span>
                  </div>
                </div>

                {c.verificationScope && (
                  <p className="muted" style={{ margin: 0, fontSize: '0.8rem' }}>
                    Ruang lingkup: {c.verificationScope}
                  </p>
                )}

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
    </div>
  );
}
