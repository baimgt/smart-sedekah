'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  DONATION_LIMITS,
  IDR_QUICK_AMOUNTS,
  formatIdrDisplay,
  parseIdrDecimalString,
  type CampaignPublicDto,
  type UserProfileDto,
} from '@smart-sedekah/shared';
import {
  ApiClientError,
  campaignApi,
  clearDonationIntent,
  donationApi,
  loadDonationIntent,
  resolveApiAssetUrl,
  saveDonationIntent,
  systemApi,
  userApi,
} from '@/lib/api';
import { CampaignTransparencySection } from '@/components/CampaignTransparencySection';
import {
  ArrowRightIcon,
  LockIcon,
  ShieldCheckIcon,
} from '@/components/Icons';

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `ss-web-${crypto.randomUUID()}`;
  }
  return `ss-web-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function getDaysRemaining(endsAtIso: string): number {
  const diffMs = new Date(endsAtIso).getTime() - Date.now();
  return Math.max(0, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
}

export default function CampaignDetailPage() {
  const params = useParams<{ slug: string }>();
  const router = useRouter();
  const slug = params.slug;

  const [campaign, setCampaign] = useState<CampaignPublicDto | null>(null);
  const [user, setUser] = useState<UserProfileDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Galeri foto & lightbox
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  // Form U03
  const [amountStr, setAmountStr] = useState('1000');
  const [anonymous, setAnonymous] = useState(false);
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [ordersPaused, setOrdersPaused] = useState(false);
  const [ordersPausedReason, setOrdersPausedReason] = useState<string | null>(
    null,
  );

  // Satu Idempotency-Key per maksud pembayaran (berubah hanya saat user mengubah isi form)
  const idemKeyRef = useRef<string>(generateIdempotencyKey());
  const donateStartedRef = useRef(false);

  const resetIdemKey = () => {
    idemKeyRef.current = generateIdempotencyKey();
  };

  const markDonateStart = () => {
    if (!donateStartedRef.current && campaign) {
      donateStartedRef.current = true;
      void systemApi.trackEvent({
        eventName: 'donate_start',
        platform: 'web',
        entityId: campaign.id,
      });
    }
  };

  useEffect(() => {
    let active = true;
    donateStartedRef.current = false;
    setLoading(true);
    setError(null);
    setActivePhotoIndex(0);
    setLightboxOpen(false);
    Promise.all([
      campaignApi.getPublic(slug),
      userApi.me().catch(() => null),
      systemApi.getHealth().catch(() => null),
    ])
      .then(([camp, profile, health]) => {
        if (!active) return;
        setCampaign(camp);
        setUser(profile);
        setOrdersPaused(Boolean(health?.ordersPaused));
        setOrdersPausedReason(health?.ordersPausedReason ?? null);

        void systemApi.trackEvent({
          eventName: 'campaign_view',
          platform: 'web',
          entityId: camp.id,
        });

        // Pulihkan pilihan nominal lintas login (PRD 1 & 5.1)
        const savedIntent = loadDonationIntent();
        if (
          savedIntent &&
          (savedIntent.campaignId === camp.id ||
            savedIntent.campaignId === camp.slug)
        ) {
          setAmountStr(savedIntent.amountIdr);
          setAnonymous(Boolean(savedIntent.anonymous));
          setMessage(savedIntent.message || '');
          resetIdemKey();
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof ApiClientError
            ? err.message
            : 'Kampanye tidak ditemukan atau sedang tidak aktif.',
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug]);

  const photoUrls = useMemo(
    () => (campaign?.publicPhotos || []).map((ph) => resolveApiAssetUrl(ph.url)),
    [campaign],
  );

  // Navigasi keyboard pada Lightbox (Escape, panah kiri/kanan)
  useEffect(() => {
    if (!lightboxOpen || photoUrls.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxOpen(false);
      } else if (e.key === 'ArrowRight') {
        setActivePhotoIndex((i) => (i + 1) % photoUrls.length);
      } else if (e.key === 'ArrowLeft') {
        setActivePhotoIndex((i) => (i - 1 + photoUrls.length) % photoUrls.length);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxOpen, photoUrls.length]);

  const parsedAmount = useMemo(() => {
    try {
      const val = parseIdrDecimalString(amountStr.trim());
      if (val < DONATION_LIMITS.MIN_AMOUNT_IDR) {
        return {
          valid: false as const,
          error: `Nominal minimal ${formatIdrDisplay(DONATION_LIMITS.MIN_AMOUNT_IDR)}`,
          value: val,
        };
      }
      if (val > DONATION_LIMITS.MAX_AMOUNT_IDR) {
        return {
          valid: false as const,
          error: `Nominal maksimal ${formatIdrDisplay(DONATION_LIMITS.MAX_AMOUNT_IDR)}`,
          value: val,
        };
      }
      return { valid: true as const, value: val, error: null };
    } catch {
      return {
        valid: false as const,
        error: 'Masukkan nominal rupiah bulat tanpa pecahan atau pemisah ribuan',
        value: 0n,
      };
    }
  }, [amountStr]);

  const campaignClosedReason = useMemo(() => {
    if (!campaign) return null;
    if (new Date(campaign.endsAt).getTime() <= Date.now()) {
      return 'Periode kampanye telah berakhir sehingga penerimaan donasi baru ditutup.';
    }
    const raised = parseIdrDecimalString(campaign.raisedIdr);
    const target = parseIdrDecimalString(campaign.targetIdr);
    if (target > 0n && raised >= target) {
      return 'Target donasi kampanye telah tercapai sehingga pesanan baru ditutup.';
    }
    return null;
  }, [campaign]);

  const handleCheckout = async (e: FormEvent) => {
    e.preventDefault();
    if (!campaign || !parsedAmount.valid || campaignClosedReason || ordersPaused)
      return;

    markDonateStart();
    setSubmitError(null);

    if (!user) {
      saveDonationIntent({
        campaignId: campaign.id,
        campaignTitle: campaign.title,
        amountIdr: amountStr.trim(),
        anonymous,
        message: message.trim() || undefined,
      });
      router.push(`/masuk?next=${encodeURIComponent(`/kampanye/${campaign.slug}`)}`);
      return;
    }

    setSubmitting(true);
    try {
      const donation = await donationApi.create(
        {
          campaignId: campaign.id,
          amountIdr: amountStr.trim(),
          anonymous,
          message: message.trim() || undefined,
        },
        idemKeyRef.current,
      );
      clearDonationIntent();

      void systemApi.trackEvent({
        eventName: 'checkout_open',
        platform: 'web',
        entityId: campaign.id,
        status: donation.status,
      });

      if (donation.checkoutUrl) {
        window.location.href = donation.checkoutUrl;
      } else {
        router.push(`/donasi/${donation.id}`);
      }
    } catch (err) {
      setSubmitError(
        err instanceof ApiClientError
          ? err.message
          : 'Gagal membuat sesi pembayaran. Silakan coba lagi.',
      );
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="card" role="status">
        Memuat detail kampanye terverifikasi...
      </div>
    );
  }

  if (error || !campaign) {
    return (
      <div className="card">
        <div className="alert alert-danger" role="alert">
          {error || 'Kampanye aktif tidak ditemukan.'}
        </div>
        <Link href="/jelajahi" className="btn btn-secondary">
          ← Kembali ke Jelajahi Kampanye
        </Link>
      </div>
    );
  }

  const safeIndex =
    photoUrls.length > 0 ? Math.min(activePhotoIndex, photoUrls.length - 1) : 0;
  const currentHeroPhoto = photoUrls[safeIndex] || null;
  const daysLeft = getDaysRemaining(campaign.endsAt);

  return (
    <div style={{ display: 'grid', gap: 22 }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
        }}
      >
        <Link href="/jelajahi" className="btn btn-secondary btn-sm">
          ← Kembali ke Jelajahi
        </Link>
        <span className="badge badge-success">
          <ShieldCheckIcon size={13} />
          Terverifikasi Resmi{' '}
          {campaign.verifiedAt
            ? `· ${new Date(campaign.verifiedAt).toLocaleDateString('id-ID')}`
            : ''}
        </span>
      </div>

      <div className="campaign-detail-grid">
        {/* DETAIL KAMPANYE PUBLIK (U02 — TANPA KTP & TANPA DAFTAR NAMA DONATUR) */}
        <article className="card" style={{ padding: 26 }}>
          {/* GALERI FOTO HERO */}
          <div className="campaign-hero-frame">
            {currentHeroPhoto ? (
              <button
                type="button"
                className="campaign-hero-btn"
                onClick={() => setLightboxOpen(true)}
                aria-label="Perbesar foto kampanye"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={currentHeroPhoto}
                  alt={`${campaign.title} — foto ${safeIndex + 1}`}
                />
                <span className="campaign-hero-caption">
                  {photoUrls.length > 1
                    ? `Foto ${safeIndex + 1} / ${photoUrls.length} · Klik untuk perbesar`
                    : 'Klik untuk perbesar'}
                </span>
              </button>
            ) : (
              <div className="campaign-cover-placeholder">
                <ShieldCheckIcon size={40} />
                <strong style={{ fontSize: '0.96rem', color: '#ffffff' }}>
                  {campaign.category} · Kampanye Terverifikasi
                </strong>
                <span>Foto dokumentasi belum ditambahkan oleh penyelenggara</span>
              </div>
            )}
          </div>

          {photoUrls.length > 1 && (
            <div
              className="campaign-thumb-strip"
              role="group"
              aria-label="Galeri foto kampanye"
            >
              {photoUrls.map((url, idx) => (
                <button
                  key={`${url}-${idx}`}
                  type="button"
                  className="campaign-thumb-btn"
                  aria-current={idx === safeIndex ? 'true' : undefined}
                  aria-label={`Tampilkan foto ${idx + 1}`}
                  onClick={() => setActivePhotoIndex(idx)}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={url}
                    alt={`${campaign.title} thumbnail ${idx + 1}`}
                    loading="lazy"
                  />
                </button>
              ))}
            </div>
          )}

          <div
            style={{
              display: 'flex',
              gap: 8,
              flexWrap: 'wrap',
              marginBottom: 12,
            }}
          >
            <span className="badge badge-info">{campaign.category}</span>
            <span className="badge badge-success">
              <ShieldCheckIcon size={12} />
              Versi Terverifikasi v{campaign.version}
            </span>
          </div>

          <h1
            style={{
              margin: '0 0 10px',
              fontSize: 'clamp(1.45rem, 2.3vw, 1.85rem)',
              lineHeight: 1.22,
            }}
          >
            {campaign.title}
          </h1>

          <p
            className="muted"
            style={{ margin: '0 0 18px', fontSize: '0.93rem', lineHeight: 1.55 }}
          >
            Penyelenggara:{' '}
            <strong style={{ color: 'var(--color-text)' }}>
              {campaign.organizerDisplayName}
            </strong>{' '}
            · Penerima:{' '}
            <strong style={{ color: 'var(--color-text)' }}>
              {campaign.maskedBeneficiaryLabel}
            </strong>{' '}
            ({campaign.beneficiaryRelation}) · {campaign.generalLocation}
          </p>

          <div
            className="progress-track"
            role="progressbar"
            aria-valuenow={campaign.progressBarPercent}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div
              className="progress-fill"
              style={{ width: `${campaign.progressBarPercent}%` }}
            />
          </div>

          <div className="campaign-metric-strip">
            <div className="campaign-metric-box">
              <div className="campaign-metric-label">
                Terkumpul ({campaign.progressPercent}%)
              </div>
              <div
                className="campaign-metric-val"
                style={{ color: 'var(--color-primary)' }}
              >
                {formatIdrDisplay(campaign.raisedIdr)}
              </div>
            </div>
            <div className="campaign-metric-box">
              <div className="campaign-metric-label">Target Dana</div>
              <div className="campaign-metric-val">
                {formatIdrDisplay(campaign.targetIdr)}
              </div>
            </div>
            <div className="campaign-metric-box">
              <div className="campaign-metric-label">Tersalurkan</div>
              <div className="campaign-metric-val">
                {formatIdrDisplay(campaign.paidOutIdr)}
              </div>
            </div>
            <div className="campaign-metric-box">
              <div className="campaign-metric-label">Sisa Waktu</div>
              <div className="campaign-metric-val">
                {daysLeft > 0 ? `${daysLeft} hari` : 'Berakhir'}
              </div>
            </div>
          </div>

          <div
            className="alert alert-info"
            style={{ marginBottom: 20, fontSize: '0.86rem' }}
          >
            <div>
              <strong>Batas waktu penggalangan:</strong>{' '}
              {new Date(campaign.endsAt).toLocaleDateString('id-ID', {
                day: 'numeric',
                month: 'long',
                year: 'numeric',
              })}
            </div>
            {campaign.verificationScope && (
              <div style={{ marginTop: 4 }}>
                <strong>Ruang lingkup verifikasi:</strong>{' '}
                {campaign.verificationScope}
              </div>
            )}
          </div>

          <hr
            style={{
              border: 'none',
              borderTop: '1px solid var(--color-border)',
              margin: '20px 0',
            }}
          />

          <h2 style={{ fontSize: '1.18rem', margin: '0 0 8px' }}>
            Tujuan &amp; Cerita Kampanye
          </h2>
          <p
            style={{
              fontWeight: 700,
              color: 'var(--color-text)',
              margin: '0 0 10px',
            }}
          >
            {campaign.purpose}
          </p>
          <p
            style={{
              whiteSpace: 'pre-wrap',
              color: 'var(--color-text-secondary)',
              lineHeight: 1.7,
              margin: '0 0 22px',
            }}
          >
            {campaign.story}
          </p>

          <h2 style={{ fontSize: '1.18rem', margin: '0 0 12px' }}>
            Rincian Anggaran Terverifikasi
          </h2>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Pos Kebutuhan</th>
                  <th style={{ textAlign: 'right' }}>Nominal</th>
                </tr>
              </thead>
              <tbody>
                {campaign.budgetItems.map((item, idx) => (
                  <tr key={idx}>
                    <td>{item.label}</td>
                    <td style={{ textAlign: 'right' }} className="tabular">
                      <strong>{formatIdrDisplay(item.amountIdr)}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p
            className="muted"
            style={{
              fontSize: '0.82rem',
              marginTop: 16,
              marginBottom: 0,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <LockIcon size={14} />
            Privasi donatur dilindungi: daftar nama donatur tidak ditampilkan pada
            halaman publik.
          </p>
        </article>

        {/* FORMULIR DONASI & RINGKASAN BIAYA (STICKY) */}
        <aside className="campaign-sticky-aside">
          <section className="card" aria-labelledby="form-sedekah-heading">
            <span className="badge badge-success" style={{ marginBottom: 10 }}>
              QRIS Merchant · Rp0 Biaya Tambahan
            </span>
            <h2 id="form-sedekah-heading" style={{ margin: '0 0 14px', fontSize: '1.35rem' }}>
              Sedekah Sekarang
            </h2>

            {ordersPaused && (
              <div className="alert alert-danger" role="alert">
                <strong>Penerimaan donasi baru dihentikan sementara.</strong>{' '}
                {ordersPausedReason ? `Alasan: ${ordersPausedReason}. ` : ''}
                Pembayaran yang sudah berjalan tetap diproses otomatis.
              </div>
            )}

            {campaignClosedReason && (
              <div className="alert alert-warning" role="status">
                {campaignClosedReason}
              </div>
            )}

            {submitError && (
              <div className="alert alert-danger" role="alert">
                {submitError}
              </div>
            )}

            <form onSubmit={handleCheckout}>
              <div className="field">
                <label>Pilih nominal cepat</label>
                <div className="pill-group">
                  {IDR_QUICK_AMOUNTS.map((amt) => {
                    const val = amt.toString(10);
                    return (
                      <button
                        key={val}
                        type="button"
                        className="pill"
                        aria-pressed={amountStr === val}
                        onClick={() => {
                          setAmountStr(val);
                          resetIdemKey();
                          markDonateStart();
                        }}
                      >
                        {formatIdrDisplay(amt)}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="field">
                <label htmlFor="manual-amount">
                  Atau ketik nominal bebas (mulai Rp1 — boleh Rp1.000)
                </label>
                <input
                  id="manual-amount"
                  className="input tabular"
                  inputMode="numeric"
                  value={amountStr}
                  onChange={(e) => {
                    setAmountStr(e.target.value.replace(/[^0-9]/g, ''));
                    resetIdemKey();
                    markDonateStart();
                  }}
                  placeholder="Contoh: 1000"
                />
                {!parsedAmount.valid && (
                  <span
                    style={{
                      color: 'var(--color-danger-text)',
                      fontSize: '0.84rem',
                    }}
                  >
                    {parsedAmount.error}
                  </span>
                )}
              </div>

              <div className="field">
                <label
                  style={{
                    display: 'flex',
                    gap: 8,
                    alignItems: 'flex-start',
                    fontWeight: 500,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={anonymous}
                    style={{ marginTop: 3 }}
                    onChange={(e) => {
                      setAnonymous(e.target.checked);
                      resetIdemKey();
                      markDonateStart();
                    }}
                  />
                  <span>
                    Sembunyikan nama saya sebagai &ldquo;Hamba Allah&rdquo;
                    (termasuk pada respons API penggalang)
                  </span>
                </label>
              </div>

              <div className="field">
                <label htmlFor="donor-message">
                  Doa atau pesan opsional ({message.length}/250 karakter)
                </label>
                <textarea
                  id="donor-message"
                  className="input"
                  rows={3}
                  maxLength={250}
                  value={message}
                  onChange={(e) => {
                    setMessage(e.target.value);
                    resetIdemKey();
                    markDonateStart();
                  }}
                  placeholder="Tulis doa terbaik Anda..."
                />
                <span className="muted" style={{ fontSize: '0.78rem' }}>
                  Doa/pesan hanya terlihat oleh Anda dan penggalang.
                </span>
              </div>

              <div
                style={{
                  background: 'var(--color-surface-subtle)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 14,
                  padding: 15,
                  marginBottom: 16,
                  fontSize: '0.9rem',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    marginBottom: 6,
                  }}
                >
                  <span>Nominal sedekah</span>
                  <strong className="tabular">
                    {parsedAmount.valid
                      ? formatIdrDisplay(parsedAmount.value)
                      : '-'}
                  </strong>
                </div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    marginBottom: 8,
                  }}
                >
                  <span>Biaya dibayar donatur</span>
                  <strong>Rp0</strong>
                </div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    paddingTop: 8,
                    borderTop: '1px solid var(--color-border)',
                    fontSize: '0.98rem',
                  }}
                >
                  <strong>Total pokok</strong>
                  <strong
                    className="tabular"
                    style={{ color: 'var(--color-primary)' }}
                  >
                    {parsedAmount.valid
                      ? formatIdrDisplay(parsedAmount.value)
                      : '-'}
                  </strong>
                </div>
                <p
                  className="muted"
                  style={{ fontSize: '0.76rem', margin: '8px 0 0' }}
                >
                  Kode unik verifikasi QRIS (Rp1–Rp999) ikut dibukukan sebagai
                  sedekah kampanye.
                </p>
              </div>

              <button
                type="submit"
                className="btn btn-primary"
                style={{ width: '100%' }}
                disabled={
                  submitting ||
                  !parsedAmount.valid ||
                  Boolean(campaignClosedReason) ||
                  ordersPaused
                }
              >
                {ordersPaused ? (
                  'Penerimaan Donasi Dihentikan Sementara'
                ) : submitting ? (
                  'Menyiapkan QRIS Dinamis...'
                ) : user ? (
                  <>
                    Bayar via QRIS (
                    {parsedAmount.valid
                      ? formatIdrDisplay(parsedAmount.value)
                      : ''}
                    )
                    <ArrowRightIcon size={16} />
                  </>
                ) : (
                  <>
                    Masuk untuk Melanjutkan Sedekah
                    <ArrowRightIcon size={16} />
                  </>
                )}
              </button>
            </form>
          </section>
        </aside>
      </div>

      <CampaignTransparencySection slug={campaign.slug} />

      {/* LIGHTBOX FULLSCREEN GALERI FOTO */}
      {lightboxOpen && currentHeroPhoto && (
        <div
          className="lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau foto kampanye layar penuh"
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="lightbox-stage"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="lightbox-toolbar">
              <strong style={{ fontSize: '0.94rem' }}>
                {campaign.title} · Foto {safeIndex + 1} dari {photoUrls.length}
              </strong>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => setLightboxOpen(false)}
              >
                Tutup (Esc)
              </button>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={currentHeroPhoto}
              alt={`${campaign.title} ukuran penuh ${safeIndex + 1}`}
            />
            {photoUrls.length > 1 && (
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    setActivePhotoIndex(
                      (i) => (i - 1 + photoUrls.length) % photoUrls.length,
                    )
                  }
                >
                  ← Sebelumnya
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    setActivePhotoIndex((i) => (i + 1) % photoUrls.length)
                  }
                >
                  Berikutnya →
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
