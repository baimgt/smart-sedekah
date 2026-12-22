'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CAMPAIGN_CATEGORIES,
  CAMPAIGN_REVISION_FIELD_LABELS,
  CAMPAIGN_UPLOAD_LIMITS,
  DOCUMENT_TYPE_LABELS,
  ORGANIZER_TYPES,
  PRIVACY_DISCLOSURE_COPY,
  formatIdrDisplay,
  validateBudgetMatchesTarget,
  type BudgetItemDto,
  type CampaignCategory,
  type CampaignOwnerDetailDto,
  type CampaignPublicDto,
  type DocumentType,
  type OrganizerType,
} from '@smart-sedekah/shared';
import { ApiClientError, campaignApi, resolveApiAssetUrl } from '@/lib/api';
import { OwnerUsageReportsPanel } from '@/components/OwnerUsageReportsPanel';

type WizardStep = 1 | 2 | 3 | 4;

const ORGANIZER_TYPE_LABELS: Record<OrganizerType, string> = {
  INDIVIDUAL: 'Perorangan',
  COMMUNITY: 'Komunitas / Warga (RT/RW)',
  ORGANIZATION: 'Lembaga / Yayasan',
};

const DOC_GUIDES: Record<DocumentType, string> = {
  KTP: 'Identitas penanggung jawab harus terbaca jelas & sesuai formulir. Disimpan terenkripsi privat, tidak pernah tampil publik.',
  OFFICIAL_LETTER:
    'Surat dari RT/RW, kelurahan, atau lembaga relevan berisi tanggal, perihal, pengesahan, dan kontak penerbit.',
  PROPOSAL:
    'Memuat penerima, kebutuhan, rencana penggunaan, jadwal, dan rincian biaya yang cocok dengan target.',
  DOCUMENTATION:
    'Foto/dokumen bukti kebutuhan lapangan yang tidak mengekspos data pribadi dan memiliki izin publikasi penerima.',
};

function toDateInputValue(iso: string | null): string {
  if (!iso) return '';
  return iso.slice(0, 10);
}

export default function CampaignEditorTrackingPage() {
  const params = useParams<{ id: string }>();
  const campaignId = params.id;

  const [detail, setDetail] = useState<CampaignOwnerDetailDto | null>(null);
  const [preview, setPreview] = useState<CampaignPublicDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [step, setStep] = useState<WizardStep>(1);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  // Editable draft form state
  const [privacyAck, setPrivacyAck] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<CampaignCategory>('SOSIAL');
  const [organizerType, setOrganizerType] = useState<OrganizerType>('INDIVIDUAL');
  const [purpose, setPurpose] = useState('');
  const [generalLocation, setGeneralLocation] = useState('');
  const [beneficiaryRelation, setBeneficiaryRelation] = useState('');
  const [maskedBeneficiaryLabel, setMaskedBeneficiaryLabel] = useState('');
  const [story, setStory] = useState('');
  const [targetIdr, setTargetIdr] = useState('0');
  const [endsAtDate, setEndsAtDate] = useState('');
  const [budgetItems, setBudgetItems] = useState<BudgetItemDto[]>([]);
  const [truthAccepted, setTruthAccepted] = useState(false);

  // Upload & actions state
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [uploadErrors, setUploadErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [materialReason, setMaterialReason] = useState('');
  const [startingRevision, setStartingRevision] = useState(false);

  const hydratedRef = useRef(false);
  const dirtyRef = useRef(false);

  const hydrateFromDetail = useCallback((data: CampaignOwnerDetailDto) => {
    const v = data.currentVersion;
    setDetail(data);
    setPrivacyAck(Boolean(v.privacyNoticeAcknowledgedAt));
    setTitle(v.title);
    setCategory(v.category);
    setOrganizerType(v.organizerType);
    setPurpose(v.purpose);
    setGeneralLocation(v.generalLocation);
    setBeneficiaryRelation(v.beneficiaryRelation);
    setMaskedBeneficiaryLabel(v.maskedBeneficiaryLabel);
    setStory(v.story);
    setTargetIdr(v.targetIdr);
    setEndsAtDate(toDateInputValue(v.endsAt));
    setBudgetItems(
      v.budgetItems.length > 0
        ? v.budgetItems
        : [{ label: '', amountIdr: '0' }],
    );
    setTruthAccepted(v.truthDeclarationAccepted);
    hydratedRef.current = true;
    dirtyRef.current = false;
  }, []);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await campaignApi.getMine(campaignId);
      hydrateFromDetail(data);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Gagal memuat detail kampanye.',
      );
    } finally {
      setLoading(false);
    }
  }, [campaignId, hydrateFromDetail]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const isEditable = Boolean(detail && detail.currentVersion.lockedAt === null);

  const persistDraft = useCallback(async () => {
    if (!isEditable || !hydratedRef.current) return;
    setSaveState('saving');
    try {
      const validBudget = budgetItems
        .filter((b) => b.label.trim().length >= 2 && /^[1-9][0-9]*$/.test(b.amountIdr.trim()))
        .map((b) => ({ label: b.label.trim(), amountIdr: b.amountIdr.trim() }));

      const cleanTarget = /^(0|[1-9][0-9]*)$/.test(targetIdr.trim())
        ? targetIdr.trim()
        : '0';

      const endsAtIso = endsAtDate
        ? new Date(`${endsAtDate}T23:59:59.000Z`).toISOString()
        : null;

      const updated = await campaignApi.updateDraft(campaignId, {
        title,
        category,
        organizerType,
        purpose,
        generalLocation,
        beneficiaryRelation,
        maskedBeneficiaryLabel,
        story,
        targetIdr: cleanTarget,
        endsAt: endsAtIso,
        budgetItems: validBudget,
        privacyNoticeAcknowledged: privacyAck,
        truthDeclarationAccepted: truthAccepted,
      });
      setDetail(updated);
      dirtyRef.current = false;
      setSaveState('saved');
      setLastSavedAt(new Date().toLocaleTimeString('id-ID'));
    } catch {
      setSaveState('error');
    }
  }, [
    budgetItems,
    campaignId,
    category,
    endsAtDate,
    generalLocation,
    isEditable,
    beneficiaryRelation,
    maskedBeneficiaryLabel,
    organizerType,
    privacyAck,
    purpose,
    story,
    targetIdr,
    title,
    truthAccepted,
  ]);

  // Autosave debounced 1.2 detik lintas perangkat (PRD U06)
  useEffect(() => {
    if (!isEditable || !hydratedRef.current || !dirtyRef.current) return;
    const timer = window.setTimeout(() => {
      void persistDraft();
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [
    isEditable,
    persistDraft,
    privacyAck,
    title,
    category,
    organizerType,
    purpose,
    generalLocation,
    beneficiaryRelation,
    maskedBeneficiaryLabel,
    story,
    targetIdr,
    endsAtDate,
    budgetItems,
    truthAccepted,
  ]);

  useEffect(() => {
    if (step === 4 && detail) {
      campaignApi
        .getMinePreview(detail.id)
        .then((p) => setPreview(p))
        .catch(() => setPreview(null));
    }
  }, [step, detail]);

  const markDirty = () => {
    dirtyRef.current = true;
    setSaveState('idle');
  };

  const budgetValidation = useMemo(() => {
    try {
      const validRows = budgetItems.filter((b) =>
        /^(0|[1-9][0-9]*)$/.test(b.amountIdr.trim()),
      );
      return validateBudgetMatchesTarget(
        /^(0|[1-9][0-9]*)$/.test(targetIdr.trim()) ? targetIdr.trim() : '0',
        validRows,
      );
    } catch {
      return { valid: false, totalBudgetIdr: 0n, targetBigInt: 0n, diffIdr: 0n };
    }
  }, [budgetItems, targetIdr]);

  const latestRevisionLog = useMemo(() => {
    if (!detail) return null;
    return (
      detail.verificationLogs.find(
        (log) =>
          log.action === 'ADMIN_DECISION_NEEDS_REVISION' ||
          log.action === 'ADMIN_DECISION_REJECT',
      ) || null
    );
  }, [detail]);

  const handleUploadFile = async (
    key: string,
    visibility: 'PRIVATE' | 'PUBLIC_PHOTO',
    docType: DocumentType | undefined,
    e: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !detail) return;

    setUploadingKey(key);
    setUploadErrors((prev) => ({ ...prev, [key]: '' }));
    setError(null);
    setFeedback(null);

    try {
      if (dirtyRef.current) {
        await persistDraft();
      }
      await campaignApi.uploadDocument({
        campaignId: detail.id,
        visibility,
        docType,
        file,
      });
      const fresh = await campaignApi.getMine(detail.id);
      setDetail(fresh);
      setFeedback(`Berkas "${file.name}" berhasil diunggah dan lolos pemindaian.`);
    } catch (err) {
      const msg =
        err instanceof ApiClientError
          ? err.message
          : 'Unggahan terputus atau gagal. Silakan ulangi berkas ini saja.';
      setUploadErrors((prev) => ({ ...prev, [key]: msg }));
      // Muat ulang agar status berkas INFECTED/FAILED terlihat jika tercatat
      campaignApi
        .getMine(detail.id)
        .then((fresh) => setDetail(fresh))
        .catch(() => undefined);
    } finally {
      setUploadingKey(null);
    }
  };

  const handleDetachDoc = async (docId: string) => {
    if (!detail) return;
    setError(null);
    try {
      await campaignApi.detachDocument(docId);
      const fresh = await campaignApi.getMine(detail.id);
      setDetail(fresh);
      setFeedback('Berkas dilepas dari versi draf ini.');
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Gagal menghapus berkas.',
      );
    }
  };

  const handleSubmitCampaign = async () => {
    if (!detail) return;
    setSubmitting(true);
    setError(null);
    setFeedback(null);
    try {
      await persistDraft();
      const submitted = await campaignApi.submit(detail.id);
      hydrateFromDetail(submitted);
      setFeedback(
        `Pengajuan berhasil dikunci! Nomor pengajuan: ${submitted.submissionNumber} (Versi ${submitted.version}). Status kini Menunggu Verifikasi.`,
      );
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError('Pengiriman gagal. Periksa kembali kelengkapan kolom & berkas.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleStartRevision = async () => {
    if (!detail) return;
    setStartingRevision(true);
    setError(null);
    setFeedback(null);
    try {
      const revised = await campaignApi.startRevision(
        detail.id,
        detail.status === 'ACTIVE' ? materialReason : undefined,
      );
      hydrateFromDetail(revised);
      setStep(2);
      setFeedback(
        `Versi revisi baru (v${revised.version}) dibuat. Versi lama tetap tersimpan untuk audit.`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : 'Gagal memulai versi revisi baru.',
      );
    } finally {
      setStartingRevision(false);
    }
  };

  if (loading) {
    return (
      <div className="card" role="status">
        Memuat detail kampanye...
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="card">
        <div className="alert alert-danger" role="alert">
          {error || 'Kampanye tidak ditemukan.'}
        </div>
        <Link href="/kampanye-saya" className="btn btn-secondary">
          Kembali ke Kampanye Saya
        </Link>
      </div>
    );
  }

  const currentDocs = detail.currentVersion.documents;

  return (
    <div style={{ display: 'grid', gap: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <Link href="/kampanye-saya" className="btn btn-secondary">
          ← Kembali ke Kampanye Saya
        </Link>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className="badge badge-info">Status: {detail.status}</span>
          <span className="badge badge-info">Versi {detail.version}</span>
          {detail.submissionNumber && (
            <span className="badge badge-success">No. {detail.submissionNumber}</span>
          )}
          {isEditable && (
            <span className="muted" style={{ fontSize: '0.85rem' }} role="status">
              {saveState === 'saving'
                ? 'Menyimpan otomatis...'
                : saveState === 'saved' && lastSavedAt
                  ? `Tersimpan otomatis (${lastSavedAt})`
                  : saveState === 'error'
                    ? 'Gagal autosave — klik Simpan Draf'
                    : 'Draf siap disunting'}
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}
      {feedback && (
        <div className="alert alert-success" role="status">
          {feedback}
        </div>
      )}

      {latestRevisionLog &&
        (detail.status === 'NEEDS_REVISION' ||
          detail.status === 'REJECTED' ||
          (isEditable && detail.version > 1)) && (
          <section className="card" style={{ borderColor: '#f59e0b' }}>
            <h2 style={{ marginTop: 0, fontSize: '1.15rem' }}>
              {detail.status === 'REJECTED'
                ? 'Alasan Penolakan & Kanal Keberatan (U07)'
                : 'Catatan Revisi Per Kolom & Berkas (U07)'}
            </h2>
            {latestRevisionLog.publicNote && (
              <p style={{ marginTop: 4 }}>
                <strong>Catatan Petugas:</strong> {latestRevisionLog.publicNote}
              </p>
            )}
            {detail.appealChannel && (
              <p className="muted" style={{ fontSize: '0.92rem' }}>
                <strong>Kanal Keberatan:</strong> {detail.appealChannel}
              </p>
            )}

            {latestRevisionLog.fieldNotes.filter((f) => f.status === 'NEEDS_REVISION')
              .length > 0 && (
              <div style={{ marginTop: 10 }}>
                <strong>Kolom yang perlu diperbaiki:</strong>
                <ul style={{ marginTop: 4 }}>
                  {latestRevisionLog.fieldNotes
                    .filter((f) => f.status === 'NEEDS_REVISION')
                    .map((f, idx) => (
                      <li key={`${f.field}-${idx}`}>
                        <strong>{CAMPAIGN_REVISION_FIELD_LABELS[f.field]}:</strong>{' '}
                        {f.note || 'Perlu perbaikan'}
                      </li>
                    ))}
                </ul>
              </div>
            )}

            {latestRevisionLog.checks.length > 0 && (
              <div style={{ marginTop: 10 }}>
                <strong>Hasil pemeriksaan per berkas (Versi {latestRevisionLog.version}):</strong>
                <ul style={{ marginTop: 4 }}>
                  {latestRevisionLog.checks.map((c) => (
                    <li key={c.documentId}>
                      <strong>{DOCUMENT_TYPE_LABELS[c.docType]}</strong>:{' '}
                      <span
                        className={`badge ${
                          c.status === 'VALID'
                            ? 'badge-success'
                            : c.status === 'NEEDS_REVISION'
                              ? 'badge-warning'
                              : 'badge-danger'
                        }`}
                      >
                        {c.status}
                      </span>{' '}
                      {c.note && <span>— {c.note}</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

      {/* MODE EDITOR BERTAHAP (U06) KETIKA VERSI BELUM TERKUNCI */}
      {isEditable ? (
        <section className="card">
          <div className="step-bar" role="navigation" aria-label="Tahap pengajuan kampanye">
            {(
              [
                [1, '1. Privasi & Data'],
                [2, '2. Info & Anggaran'],
                [3, '3. Berkas Wajib (4)'],
                [4, '4. Pratinjau & Kirim'],
              ] as const
            ).map(([num, label]) => (
              <button
                key={num}
                type="button"
                className="step-btn"
                aria-current={step === num ? 'step' : undefined}
                onClick={() => setStep(num)}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              className="btn btn-secondary"
              style={{ marginLeft: 'auto' }}
              onClick={() => void persistDraft()}
            >
              Simpan Draf Sekarang
            </button>
          </div>

          {step === 1 && (
            <div>
              <h1 style={{ marginTop: 0, fontSize: '1.35rem' }}>
                {PRIVACY_DISCLOSURE_COPY.title}
              </h1>
              <div className="alert alert-info">
                <p style={{ marginTop: 0 }}>
                  <strong>Tujuan pengumpulan data:</strong> {PRIVACY_DISCLOSURE_COPY.purpose}
                </p>
                <p>
                  <strong>Pihak pengakses &amp; enkripsi:</strong>{' '}
                  {PRIVACY_DISCLOSURE_COPY.accessControl}
                </p>
                <p>
                  <strong>Masa penyimpanan &amp; retensi:</strong>{' '}
                  {PRIVACY_DISCLOSURE_COPY.retention}
                </p>
                <p style={{ marginBottom: 0 }}>
                  <strong>Saluran bantuan &amp; keberatan:</strong>{' '}
                  {PRIVACY_DISCLOSURE_COPY.helpChannel}
                </p>
              </div>

              <label
                style={{
                  display: 'flex',
                  gap: 10,
                  alignItems: 'flex-start',
                  cursor: 'pointer',
                  marginBottom: 18,
                }}
              >
                <input
                  type="checkbox"
                  checked={privacyAck}
                  onChange={(e) => {
                    setPrivacyAck(e.target.checked);
                    markDirty();
                  }}
                />
                <span>
                  Saya telah memahami tujuan pemrosesan data, batas akses privat untuk KTP/surat resmi,
                  masa retensi, serta saluran bantuan Smart Sedekah.
                </span>
              </label>

              <button
                type="button"
                className="btn btn-primary"
                disabled={!privacyAck}
                onClick={async () => {
                  await persistDraft();
                  setStep(2);
                }}
              >
                Lanjut ke Informasi &amp; Anggaran →
              </button>
            </div>
          )}

          {step === 2 && (
            <div>
              <h1 style={{ marginTop: 0, fontSize: '1.35rem' }}>
                Informasi Kampanye &amp; Rincian Anggaran
              </h1>
              <div className="grid-2">
                <div className="field">
                  <label htmlFor="c-title">Judul Kampanye (min. 10 karakter)</label>
                  <input
                    id="c-title"
                    className="input"
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      markDirty();
                    }}
                    placeholder="Contoh: Bantuan Air Bersih untuk 40 Keluarga Desa Sukamaju"
                  />
                </div>
                <div className="field">
                  <label htmlFor="c-category">Kategori</label>
                  <select
                    id="c-category"
                    className="input"
                    value={category}
                    onChange={(e) => {
                      setCategory(e.target.value as CampaignCategory);
                      markDirty();
                    }}
                  >
                    {CAMPAIGN_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="c-org">Identitas Penyelenggara</label>
                  <select
                    id="c-org"
                    className="input"
                    value={organizerType}
                    onChange={(e) => {
                      setOrganizerType(e.target.value as OrganizerType);
                      markDirty();
                    }}
                  >
                    {ORGANIZER_TYPES.map((org) => (
                      <option key={org} value={org}>
                        {ORGANIZER_TYPE_LABELS[org]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="c-location">Lokasi Umum (Kecamatan/Kota — jangan cantumkan alamat rumah lengkap)</label>
                  <input
                    id="c-location"
                    className="input"
                    value={generalLocation}
                    onChange={(e) => {
                      setGeneralLocation(e.target.value);
                      markDirty();
                    }}
                    placeholder="Contoh: Kecamatan Cianjur, Jawa Barat"
                  />
                </div>
                <div className="field">
                  <label htmlFor="c-relation">Hubungan dengan Penerima Manfaat</label>
                  <input
                    id="c-relation"
                    className="input"
                    value={beneficiaryRelation}
                    onChange={(e) => {
                      setBeneficiaryRelation(e.target.value);
                      markDirty();
                    }}
                    placeholder="Contoh: Pengurus RT 04 / Relawan Warga"
                  />
                </div>
                <div className="field">
                  <label htmlFor="c-beneficiary">Label Penerima Manfaat (Tersamarkan untuk Publik)</label>
                  <input
                    id="c-beneficiary"
                    className="input"
                    value={maskedBeneficiaryLabel}
                    onChange={(e) => {
                      setMaskedBeneficiaryLabel(e.target.value);
                      markDirty();
                    }}
                    placeholder="Contoh: Warga RT 04 Dusun Harapan (40 KK)"
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="c-purpose">Tujuan Penggalangan (min. 15 karakter)</label>
                <input
                  id="c-purpose"
                  className="input"
                  value={purpose}
                  onChange={(e) => {
                    setPurpose(e.target.value);
                    markDirty();
                  }}
                  placeholder="Ringkasan tujuan utama penyaluran dana"
                />
              </div>

              <div className="field">
                <label htmlFor="c-story">Cerita, Kebutuhan &amp; Jadwal Penyaluran (min. 50 karakter)</label>
                <textarea
                  id="c-story"
                  className="input"
                  rows={5}
                  value={story}
                  onChange={(e) => {
                    setStory(e.target.value);
                    markDirty();
                  }}
                  placeholder="Jelaskan kondisi lapangan, rencana penggunaan dana, dan jadwal penyaluran tanpa menuliskan NIK atau nomor rekening..."
                />
              </div>

              <div className="grid-2">
                <div className="field">
                  <label htmlFor="c-target">Target Dana Rupiah Bulat (tanpa titik/koma)</label>
                  <input
                    id="c-target"
                    className="input"
                    inputMode="numeric"
                    value={targetIdr}
                    onChange={(e) => {
                      setTargetIdr(e.target.value.replace(/[^0-9]/g, ''));
                      markDirty();
                    }}
                    placeholder="Contoh: 15000000"
                  />
                  <span className="muted" style={{ fontSize: '0.85rem' }}>
                    Tampilan: {formatIdrDisplay(/^(0|[1-9][0-9]*)$/.test(targetIdr) ? targetIdr : '0')}
                  </span>
                </div>
                <div className="field">
                  <label htmlFor="c-ends">Tenggat Berakhir (Wajib Tanggal Mendatang)</label>
                  <input
                    id="c-ends"
                    type="date"
                    className="input"
                    value={endsAtDate}
                    onChange={(e) => {
                      setEndsAtDate(e.target.value);
                      markDirty();
                    }}
                  />
                </div>
              </div>

              <div
                style={{
                  border: '1px solid var(--color-border)',
                  borderRadius: 12,
                  padding: 16,
                  marginBottom: 18,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
                  <strong>Rincian Anggaran (Jumlah HARUS sama dengan Target)</strong>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setBudgetItems((prev) => [...prev, { label: '', amountIdr: '0' }]);
                      markDirty();
                    }}
                  >
                    + Tambah Pos Anggaran
                  </button>
                </div>

                {budgetItems.map((item, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '2fr 1fr auto',
                      gap: 8,
                      marginBottom: 8,
                    }}
                  >
                    <input
                      aria-label={`Nama pos anggaran ${idx + 1}`}
                      className="input"
                      placeholder="Contoh: Pembelian pompa & pipa HDPE"
                      value={item.label}
                      onChange={(e) => {
                        const next = [...budgetItems];
                        next[idx] = { ...next[idx], label: e.target.value };
                        setBudgetItems(next);
                        markDirty();
                      }}
                    />
                    <input
                      aria-label={`Nominal pos anggaran ${idx + 1}`}
                      className="input"
                      inputMode="numeric"
                      placeholder="Nominal Rp"
                      value={item.amountIdr}
                      onChange={(e) => {
                        const next = [...budgetItems];
                        next[idx] = {
                          ...next[idx],
                          amountIdr: e.target.value.replace(/[^0-9]/g, ''),
                        };
                        setBudgetItems(next);
                        markDirty();
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={budgetItems.length <= 1}
                      onClick={() => {
                        setBudgetItems((prev) => prev.filter((_, i) => i !== idx));
                        markDirty();
                      }}
                    >
                      Hapus
                    </button>
                  </div>
                ))}

                <div
                  className={`alert ${budgetValidation.valid ? 'alert-success' : 'alert-warning'}`}
                  style={{ marginTop: 12, marginBottom: 0 }}
                  role="status"
                >
                  Total rincian anggaran:{' '}
                  <strong>{formatIdrDisplay(budgetValidation.totalBudgetIdr)}</strong> | Target:{' '}
                  <strong>{formatIdrDisplay(budgetValidation.targetBigInt)}</strong>{' '}
                  {budgetValidation.valid
                    ? '— Cocok (Rp0 selisih).'
                    : `— Selisih ${formatIdrDisplay(budgetValidation.diffIdr)}.`}
                </div>
              </div>

              <div
                style={{
                  border: '1px solid var(--color-border)',
                  borderRadius: 12,
                  padding: 16,
                  marginBottom: 18,
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    flexWrap: 'wrap',
                    marginBottom: 4,
                  }}
                >
                  <strong>
                    Foto Publik Kampanye ({detail.currentVersion.publicPhotos.length}/
                    {CAMPAIGN_UPLOAD_LIMITS.MAX_PUBLIC_PHOTOS_PER_VERSION})
                  </strong>
                  <span className="badge badge-info">Hosting Cloudinary saat terbit</span>
                </div>
                <p className="muted" style={{ margin: '4px 0 12px', fontSize: '0.88rem' }}>
                  Format JPEG/PNG maks. 5 MB. Metadata lokasi (EXIF/GPS) otomatis dibersihkan di server, lalu foto diunggah ke Cloudinary setelah kampanye disetujui Admin.
                </p>
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                  disabled={
                    uploadingKey === 'PUBLIC_PHOTO' ||
                    detail.currentVersion.publicPhotos.length >=
                      CAMPAIGN_UPLOAD_LIMITS.MAX_PUBLIC_PHOTOS_PER_VERSION
                  }
                  onChange={(e) => void handleUploadFile('PUBLIC_PHOTO', 'PUBLIC_PHOTO', undefined, e)}
                />
                {uploadingKey === 'PUBLIC_PHOTO' && (
                  <p className="muted" role="status" style={{ fontSize: '0.86rem', marginTop: 8 }}>
                    Mengunggah &amp; membersihkan metadata EXIF foto...
                  </p>
                )}
                {uploadErrors.PUBLIC_PHOTO && (
                  <p style={{ color: 'var(--color-danger-text)', fontSize: '0.88rem' }}>
                    {uploadErrors.PUBLIC_PHOTO}
                  </p>
                )}
                {detail.currentVersion.publicPhotos.length > 0 && (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))',
                      gap: 12,
                      marginTop: 14,
                    }}
                  >
                    {detail.currentVersion.publicPhotos.map((ph) => (
                      <div
                        key={ph.documentId}
                        style={{
                          border: '1px solid var(--color-border)',
                          borderRadius: 10,
                          overflow: 'hidden',
                          background: 'var(--color-surface-subtle)',
                        }}
                      >
                        {ph.publicUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={resolveApiAssetUrl(ph.publicUrl)}
                            alt={ph.fileName}
                            style={{
                              width: '100%',
                              height: 112,
                              objectFit: 'cover',
                              display: 'block',
                            }}
                          />
                        )}
                        <div
                          style={{
                            padding: '8px 10px',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <span
                            style={{
                              fontSize: '0.78rem',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                            title={ph.fileName}
                          >
                            {ph.fileName}
                          </span>
                          {!ph.documentId.startsWith('public:') && (
                            <button
                              type="button"
                              className="btn btn-secondary"
                              style={{ padding: '4px 8px', fontSize: '0.76rem', flexShrink: 0 }}
                              onClick={() => void handleDetachDoc(ph.documentId)}
                            >
                              Lepas
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setStep(1)}>
                  ← Sebelumnya
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={async () => {
                    await persistDraft();
                    setStep(3);
                  }}
                >
                  Lanjut ke Unggah 4 Berkas Wajib →
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div>
              <h1 style={{ marginTop: 0, fontSize: '1.35rem' }}>
                Unggah 4 Kelompok Berkas Wajib (Privat &amp; Terenkripsi)
              </h1>
              <p className="muted">
                Batas per berkas: <strong>5 MB</strong> (PDF, JPEG, atau PNG), maksimal{' '}
                <strong>{CAMPAIGN_UPLOAD_LIMITS.MAX_FILES_PER_VERSION} berkas</strong> per versi
                (saat ini: {currentDocs.length}/{CAMPAIGN_UPLOAD_LIMITS.MAX_FILES_PER_VERSION}).
                Jika satu unggahan gagal, cukup ulangi berkas tersebut.
              </p>

              {!privacyAck && (
                <div className="alert alert-warning" role="alert">
                  Setujui pemberitahuan privasi di Tahap 1 terlebih dahulu sebelum mengunggah dokumen.
                </div>
              )}

              <div style={{ display: 'grid', gap: 14, marginBottom: 18 }}>
                {CAMPAIGN_UPLOAD_LIMITS.MANDATORY_DOC_TYPES.map((docType) => {
                  const docsForType = currentDocs.filter((d) => d.docType === docType);
                  const hasClean = docsForType.some((d) => d.scanStatus === 'CLEAN');
                  return (
                    <div
                      key={docType}
                      style={{
                        border: '1px solid var(--color-border)',
                        borderRadius: 12,
                        padding: 16,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <strong>{DOCUMENT_TYPE_LABELS[docType]}</strong>
                        <span className={`badge ${hasClean ? 'badge-success' : 'badge-warning'}`}>
                          {hasClean ? 'Siap (CLEAN)' : 'Wajib Diunggah'}
                        </span>
                      </div>
                      <p className="muted" style={{ margin: '4px 0 10px', fontSize: '0.88rem' }}>
                        {DOC_GUIDES[docType]}
                      </p>

                      <input
                        aria-label={`Unggah ${DOCUMENT_TYPE_LABELS[docType]}`}
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                        disabled={!privacyAck || uploadingKey === docType}
                        onChange={(e) => void handleUploadFile(docType, 'PRIVATE', docType, e)}
                      />

                      {uploadingKey === docType && (
                        <p className="muted" role="status" style={{ fontSize: '0.88rem' }}>
                          Mengunggah, memvalidasi format &amp; memindai keamanan berkas...
                        </p>
                      )}

                      {uploadErrors[docType] && (
                        <div className="alert alert-danger" style={{ marginTop: 10 }} role="alert">
                          {uploadErrors[docType]}
                        </div>
                      )}

                      {docsForType.length > 0 && (
                        <div style={{ marginTop: 10, display: 'grid', gap: 6 }}>
                          {docsForType.map((doc) => (
                            <div
                              key={doc.id}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: 10,
                                background: 'var(--color-surface-subtle)',
                                padding: '8px 10px',
                                borderRadius: 8,
                                flexWrap: 'wrap',
                              }}
                            >
                              <div>
                                <strong>{doc.originalFileName}</strong>{' '}
                                <span className="muted" style={{ fontSize: '0.82rem' }}>
                                  ({Math.max(1, Math.round(doc.sizeBytes / 1024))} KB)
                                </span>
                                <div>
                                  <span
                                    className={`badge ${
                                      doc.scanStatus === 'CLEAN'
                                        ? 'badge-success'
                                        : doc.scanStatus === 'PENDING'
                                          ? 'badge-warning'
                                          : 'badge-danger'
                                    }`}
                                  >
                                    Scan: {doc.scanStatus}
                                  </span>
                                  {doc.scanError && (
                                    <span style={{ color: 'var(--color-danger-text)', marginLeft: 8, fontSize: '0.84rem' }}>
                                      {doc.scanError}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ padding: '6px 10px', fontSize: '0.84rem' }}
                                onClick={() => void handleDetachDoc(doc.id)}
                              >
                                Hapus
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div style={{ display: 'flex', gap: 10 }}>
                <button type="button" className="btn btn-secondary" onClick={() => setStep(2)}>
                  ← Sebelumnya
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={async () => {
                    await persistDraft();
                    setStep(4);
                  }}
                >
                  Lanjut ke Pratinjau Publik &amp; Kirim →
                </button>
              </div>
            </div>
          )}

          {step === 4 && (
            <div>
              <h1 style={{ marginTop: 0, fontSize: '1.35rem' }}>
                Pratinjau Tampilan Publik &amp; Pernyataan Kebenaran
              </h1>
              <div className="alert alert-info">
                Pratinjau di bawah adalah satu-satunya informasi yang akan dilihat calon donatur jika kampanye disetujui.
                <strong> KTP, surat resmi, dan dokumen privat lainnya TIDAK ditampilkan di sini maupun di API publik.</strong>
              </div>

              {preview && (
                <article
                  style={{
                    border: '1px solid var(--color-border)',
                    borderRadius: 12,
                    padding: 18,
                    marginBottom: 18,
                    background: '#ffffff',
                  }}
                >
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <span className="badge badge-info">{preview.category}</span>
                    <span className="badge badge-success">
                      Penyelenggara: {preview.organizerDisplayName} ({ORGANIZER_TYPE_LABELS[preview.organizerType]})
                    </span>
                  </div>
                  <h2 style={{ margin: '10px 0 6px' }}>
                    {preview.title || '(Belum diberi judul)'}
                  </h2>
                  <p className="muted" style={{ margin: '0 0 10px' }}>
                    Lokasi: {preview.generalLocation || '-'} • Penerima: {preview.maskedBeneficiaryLabel || '-'} ({preview.beneficiaryRelation || '-'})
                  </p>
                  {preview.publicPhotos.length > 0 && (
                    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
                      {preview.publicPhotos.map((ph, i) => (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          key={i}
                          src={resolveApiAssetUrl(ph.url)}
                          alt={`Foto publik kampanye ${i + 1}`}
                          style={{
                            maxHeight: 160,
                            borderRadius: 8,
                            border: '1px solid var(--color-border)',
                          }}
                        />
                      ))}
                    </div>
                  )}
                  <p>
                    <strong>Target:</strong> {formatIdrDisplay(preview.targetIdr)} •{' '}
                    <strong>Tenggat:</strong>{' '}
                    {preview.endsAt ? new Date(preview.endsAt).toLocaleDateString('id-ID') : '-'}
                  </p>
                  <p>
                    <strong>Tujuan:</strong> {preview.purpose || '-'}
                  </p>
                  <p style={{ whiteSpace: 'pre-wrap' }}>{preview.story || '-'}</p>
                  <h3 style={{ fontSize: '1rem' }}>Rincian Anggaran</h3>
                  <ul>
                    {preview.budgetItems.map((b, idx) => (
                      <li key={idx}>
                        {b.label}: <strong>{formatIdrDisplay(b.amountIdr)}</strong>
                      </li>
                    ))}
                  </ul>
                </article>
              )}

              <label
                style={{
                  display: 'flex',
                  gap: 10,
                  alignItems: 'flex-start',
                  cursor: 'pointer',
                  marginBottom: 18,
                }}
              >
                <input
                  type="checkbox"
                  checked={truthAccepted}
                  onChange={(e) => {
                    setTruthAccepted(e.target.checked);
                    markDirty();
                  }}
                />
                <span>
                  <strong>Pernyataan Kebenaran:</strong> Saya menyatakan seluruh informasi, rincian anggaran,
                  dan berkas yang dilampirkan adalah benar, sah, dan memiliki izin publikasi dari penerima manfaat.
                  Saya memahami versi ini akan dikunci setelah dikirim untuk diverifikasi.
                </span>
              </label>

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-secondary" onClick={() => setStep(3)}>
                  ← Sebelumnya
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!truthAccepted || submitting}
                  onClick={handleSubmitCampaign}
                >
                  {submitting
                    ? 'Mengunci Versi & Mengirim...'
                    : 'Kunci Versi & Kirim untuk Verifikasi'}
                </button>
              </div>
            </div>
          )}
        </section>
      ) : (
        /* MODE PELACAKAN & REVISI (U07) KETIKA VERSI TERKUNCI */
        <section className="card">
          <h1 style={{ marginTop: 0, fontSize: '1.35rem' }}>
            {detail.currentVersion.title}
          </h1>
          <p className="muted">
            Nomor Pengajuan: <strong>{detail.submissionNumber || '-'}</strong> • Versi{' '}
            <strong>v{detail.version}</strong> • Target:{' '}
            <strong>{formatIdrDisplay(detail.targetIdr)}</strong>
            {detail.submittedAt &&
              ` • Dikirim: ${new Date(detail.submittedAt).toLocaleString('id-ID')}`}
            {detail.lastDecisionAt &&
              ` • Keputusan terakhir: ${new Date(detail.lastDecisionAt).toLocaleString('id-ID')}`}
          </p>

          {detail.status === 'PENDING_VERIFICATION' && (
            <div className="alert alert-info" role="status">
              Pengajuan versi {detail.version} sedang terkunci dan menunggu pemeriksaan Verifikator serta keputusan Admin.
            </div>
          )}

          {detail.status === 'ACTIVE' && (
            <div
              className="alert alert-success"
              role="status"
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <strong>Kampanye Aktif &amp; Terverifikasi!</strong>
                {detail.approvedAt &&
                  ` Disetujui pada ${new Date(detail.approvedAt).toLocaleString('id-ID')}. `}
                {detail.verificationScope && `Ruang lingkup: ${detail.verificationScope}.`}
              </div>
              <Link
                href={`/kampanye/${detail.slug}`}
                className="btn btn-primary btn-sm"
              >
                Lihat Halaman Publik →
              </Link>
            </div>
          )}

          {detail.currentVersion.publicPhotos.length > 0 && (
            <div style={{ marginBottom: 18 }}>
              <h2 style={{ fontSize: '1.1rem', marginBottom: 10 }}>
                Foto Publik Kampanye
              </h2>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))',
                  gap: 12,
                }}
              >
                {detail.currentVersion.publicPhotos.map((ph) => (
                  <div
                    key={ph.documentId}
                    style={{
                      border: '1px solid var(--color-border)',
                      borderRadius: 10,
                      overflow: 'hidden',
                    }}
                  >
                    {ph.publicUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={resolveApiAssetUrl(ph.publicUrl)}
                        alt={ph.fileName}
                        style={{
                          width: '100%',
                          height: 112,
                          objectFit: 'cover',
                          display: 'block',
                        }}
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {detail.status === 'NEEDS_REVISION' && (
            <div style={{ marginBottom: 16 }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={startingRevision}
                onClick={handleStartRevision}
              >
                {startingRevision
                  ? 'Membuat Versi Revisi Baru...'
                  : `Buat Revisi (Versi v${detail.version + 1})`}
              </button>
              <p className="muted" style={{ fontSize: '0.86rem', marginTop: 6 }}>
                Berkas lama yang sudah valid otomatis diwariskan agar Anda cukup mengganti bagian yang diminta. Versi v{detail.version} tetap tersimpan untuk audit.
              </p>
            </div>
          )}

          {detail.status === 'ACTIVE' && (
            <div
              style={{
                border: '1px solid var(--color-border)',
                borderRadius: 10,
                padding: 14,
                marginBottom: 16,
              }}
            >
              <strong>Perlu mengubah tujuan, penerima, target, atau dokumen?</strong>
              <p className="muted" style={{ fontSize: '0.88rem', margin: '4px 0 10px' }}>
                Sesuai PRD 5.2, perubahan material setelah aktif akan menjeda penerimaan donasi sementara dan memerlukan verifikasi ulang pada versi baru.
              </p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  className="input"
                  style={{ flex: '1 1 260px' }}
                  value={materialReason}
                  onChange={(e) => setMaterialReason(e.target.value)}
                  placeholder="Alasan perubahan material (minimal 10 karakter)"
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={startingRevision || materialReason.trim().length < 10}
                  onClick={handleStartRevision}
                >
                  Ajukan Revisi &amp; Jeda Sementara
                </button>
              </div>
            </div>
          )}

          <h2 style={{ fontSize: '1.1rem' }}>Berkas Terlampir pada Versi v{detail.version}</h2>
          <table className="table">
            <thead>
              <tr>
                <th>Kelompok Berkas</th>
                <th>Nama Berkas</th>
                <th>Status Scan</th>
              </tr>
            </thead>
            <tbody>
              {currentDocs.map((doc) => (
                <tr key={doc.id}>
                  <td>{doc.docType ? DOCUMENT_TYPE_LABELS[doc.docType] : 'Foto Publik'}</td>
                  <td>{doc.originalFileName}</td>
                  <td>
                    <span className="badge badge-success">{doc.scanStatus}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* RIWAYAT VERSI & LINIMASA KEPUTUSAN (U07) */}
      <section className="card">
        <h2 style={{ marginTop: 0, fontSize: '1.15rem' }}>
          Linimasa Status &amp; Riwayat Versi (U07)
        </h2>

        <h3 style={{ fontSize: '1rem' }}>Riwayat Versi</h3>
        <table className="table" style={{ marginBottom: 18 }}>
          <thead>
            <tr>
              <th>Versi</th>
              <th>Judul</th>
              <th>Target</th>
              <th>Jumlah Berkas</th>
              <th>Waktu Kirim</th>
            </tr>
          </thead>
          <tbody>
            {detail.versionHistory.map((vh) => (
              <tr key={vh.id}>
                <td>
                  <strong>v{vh.version}</strong>
                </td>
                <td>{vh.title}</td>
                <td>{formatIdrDisplay(vh.targetIdr)}</td>
                <td>{vh.documentCount} berkas</td>
                <td>
                  {vh.submittedAt
                    ? new Date(vh.submittedAt).toLocaleString('id-ID')
                    : 'Draf belum dikirim'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <h3 style={{ fontSize: '1rem' }}>Linimasa Verifikasi &amp; Keputusan</h3>
        {detail.verificationLogs.length === 0 ? (
          <p className="muted">Belum ada catatan perubahan status.</p>
        ) : (
          <div style={{ display: 'grid', gap: 10 }}>
            {detail.verificationLogs.map((log) => (
              <div
                key={log.id}
                style={{
                  border: '1px solid var(--color-border)',
                  borderRadius: 10,
                  padding: 12,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                  <strong>
                    v{log.version} · {log.action} ({log.fromStatus} → {log.toStatus})
                  </strong>
                  <span className="muted" style={{ fontSize: '0.84rem' }}>
                    {new Date(log.createdAt).toLocaleString('id-ID')}
                  </span>
                </div>
                {log.publicNote && <p style={{ margin: '6px 0 0' }}>{log.publicNote}</p>}
              </div>
            ))}
          </div>
        )}
      </section>

      {(detail.status === 'ACTIVE' ||
        detail.status === 'PAUSED' ||
        detail.status === 'CLOSED') && (
        <OwnerUsageReportsPanel
          campaignId={detail.id}
          paidOutIdr={detail.paidOutIdr}
        />
      )}
    </div>
  );
}
