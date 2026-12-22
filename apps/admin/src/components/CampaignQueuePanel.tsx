'use client';

import { ChangeEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  CAMPAIGN_CATEGORIES,
  CAMPAIGN_REVISION_FIELDS,
  CAMPAIGN_REVISION_FIELD_LABELS,
  CAMPAIGN_STATUSES,
  CAMPAIGN_UPLOAD_LIMITS,
  DEFAULT_APPEAL_CHANNEL,
  DEFAULT_VERIFICATION_SCOPE,
  DOCUMENT_CHECK_STATUSES,
  DOCUMENT_TYPE_LABELS,
  formatIdrDisplay,
  type AdminCampaignDetailDto,
  type AdminCampaignQueueItemDto,
  type CampaignDecisionAction,
  type CampaignRevisionField,
  type DocumentAssetDto,
  type DocumentCheckInput,
  type DocumentCheckStatus,
  type FieldNoteInput,
  type StaffPermission,
  type StaffProfileDto,
  type VerificationRecommendation,
} from '@smart-sedekah/shared';
import {
  adminApi,
  AdminApiError,
  resolveAdminAssetUrl,
} from '@/lib/admin-api';
import { DocumentPreviewModal } from './DocumentPreviewModal';

interface CampaignQueuePanelProps {
  me: StaffProfileDto;
  hasPerm: (perm: StaffPermission) => boolean;
  globalSearchQuery: string;
  onSessionExpired: () => void;
}

export function CampaignQueuePanel({
  me,
  hasPerm,
  globalSearchQuery,
  onSessionExpired,
}: CampaignQueuePanelProps) {
  const [queue, setQueue] = useState<AdminCampaignQueueItemDto[]>([]);
  const [loadingQueue, setLoadingQueue] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<AdminCampaignDetailDto | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [feedback, setFeedback] = useState<{
    type: 'success' | 'danger' | 'warning';
    text: string;
  } | null>(null);

  // Filter A01
  const [statusFilter, setStatusFilter] = useState('PENDING_VERIFICATION');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [ageFilter, setAgeFilter] = useState('');
  const [assigneeFilter, setAssigneeFilter] = useState<'all' | 'unassigned' | 'mine'>('all');

  // Version comparison & document preview
  const [compareVersionNum, setCompareVersionNum] = useState<number | null>(null);
  const [previewDoc, setPreviewDoc] = useState<DocumentAssetDto | null>(null);

  // Verifier form state (A01)
  const [docChecks, setDocChecks] = useState<Record<string, DocumentCheckInput>>({});
  const [fieldNotes, setFieldNotes] = useState<FieldNoteInput[]>([]);
  const [recommendation, setRecommendation] =
    useState<VerificationRecommendation>('APPROVE');
  const [verifierPublicNote, setVerifierPublicNote] = useState('');
  const [verifierInternalNote, setVerifierInternalNote] = useState('');
  const [submittingRec, setSubmittingRec] = useState(false);

  // Admin decision form state (A02)
  const [decisionPublicNote, setDecisionPublicNote] = useState('');
  const [decisionInternalNote, setDecisionInternalNote] = useState('');
  const [verificationScope, setVerificationScope] = useState(
    DEFAULT_VERIFICATION_SCOPE,
  );
  const [appealChannel, setAppealChannel] = useState(DEFAULT_APPEAL_CHANNEL);
  const [submittingDecision, setSubmittingDecision] = useState(false);

  // Cloudinary public photo manager state
  const [mediaProvider, setMediaProvider] = useState<'cloudinary' | 's3' | 'local'>('local');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [deletingPhotoUrl, setDeletingPhotoUrl] = useState<string | null>(null);

  useEffect(() => {
    adminApi
      .getHealth()
      .then((h) => {
        if (h.mediaStorageProvider) {
          setMediaProvider(h.mediaStorageProvider);
        }
      })
      .catch(() => undefined);
  }, []);

  const loadQueue = useCallback(async () => {
    setLoadingQueue(true);
    try {
      const res = await adminApi.listCampaignQueue({
        status: statusFilter || undefined,
        category: categoryFilter || undefined,
        minAgeHours: ageFilter ? Number.parseFloat(ageFilter) : undefined,
        unassigned: assigneeFilter === 'unassigned' ? true : undefined,
        assignedVerifierId: assigneeFilter === 'mine' ? me.id : undefined,
        q: globalSearchQuery || undefined,
        limit: 50,
      });
      setQueue(res.items);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        onSessionExpired();
        return;
      }
      setFeedback({
        type: 'danger',
        text:
          err instanceof AdminApiError
            ? err.message
            : 'Gagal memuat antrean verifikasi.',
      });
    } finally {
      setLoadingQueue(false);
    }
  }, [
    ageFilter,
    assigneeFilter,
    categoryFilter,
    globalSearchQuery,
    me.id,
    onSessionExpired,
    statusFilter,
  ]);

  useEffect(() => {
    void loadQueue();
  }, [loadQueue]);

  const hydrateDetailForms = useCallback((data: AdminCampaignDetailDto) => {
    setDetail(data);
    const currentVer =
      data.versions.find((v) => v.version === data.version) || data.versions[0];
    const prevVer = data.versions.find((v) => v.version === data.version - 1);
    setCompareVersionNum(prevVer ? prevVer.version : null);

    // Pre-populate Verifier check rows from existing log or blank defaults
    const latestRecLog = data.verificationLogs.find(
      (l) =>
        l.version === data.version && l.action === 'VERIFIER_RECOMMENDATION',
    );
    const checkInit: Record<string, DocumentCheckInput> = {};
    if (currentVer) {
      for (const doc of currentVer.documents) {
        if (!doc.docType) continue;
        const existing = latestRecLog?.checks.find(
          (c) => c.documentId === doc.id,
        );
        checkInit[doc.id] = {
          documentId: doc.id,
          docType: doc.docType,
          status: existing?.status || 'VALID',
          issuerConfirmationSource: existing?.issuerConfirmationSource || '',
          note: existing?.note || '',
        };
      }
    }
    setDocChecks(checkInit);
    setFieldNotes(latestRecLog?.fieldNotes || []);
    setRecommendation(latestRecLog?.recommendation || 'APPROVE');
    setVerifierPublicNote(latestRecLog?.publicNote || '');
    setVerifierInternalNote(latestRecLog?.internalNote || '');
    setDecisionPublicNote(latestRecLog?.publicNote || '');
    setDecisionInternalNote('');
  }, []);

  const openCampaign = useCallback(
    async (id: string) => {
      setSelectedId(id);
      setLoadingDetail(true);
      setFeedback(null);
      try {
        const data = await adminApi.getCampaignDetail(id);
        hydrateDetailForms(data);
      } catch (err) {
        if (err instanceof AdminApiError && err.status === 401) {
          onSessionExpired();
          return;
        }
        setFeedback({
          type: 'danger',
          text:
            err instanceof AdminApiError
              ? err.message
              : 'Gagal memuat detail kampanye.',
        });
      } finally {
        setLoadingDetail(false);
      }
    },
    [hydrateDetailForms, onSessionExpired],
  );

  const handleClaimTask = async () => {
    if (!detail) return;
    setFeedback(null);
    try {
      const updated = await adminApi.claimCampaignTask(detail.id);
      hydrateDetailForms(updated);
      setFeedback({
        type: 'success',
        text: 'Tugas verifikasi berhasil diambil. Anda kini dapat membuka pratinjau dokumen privat.',
      });
      await loadQueue();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text: err instanceof AdminApiError ? err.message : 'Gagal mengambil tugas.',
      });
    }
  };

  const handleSubmitRecommendation = async () => {
    if (!detail) return;
    setSubmittingRec(true);
    setFeedback(null);
    try {
      const checksArray = Object.values(docChecks);
      const updated = await adminApi.submitVerifierRecommendation(detail.id, {
        version: detail.version,
        recommendation,
        checks: checksArray,
        fieldNotes,
        publicNote: verifierPublicNote || null,
        internalNote: verifierInternalNote || null,
      });
      hydrateDetailForms(updated);
      setFeedback({
        type: 'success',
        text: `Rekomendasi Verifikator (${recommendation}) untuk versi v${detail.version} berhasil dicatat.`,
      });
      await loadQueue();
    } catch (err) {
      setFeedback({
        type: 'danger',
        text:
          err instanceof AdminApiError
            ? err.message
            : 'Rekomendasi ditolak — periksa cek wajib.',
      });
    } finally {
      setSubmittingRec(false);
    }
  };

  const handleAdminDecision = async (action: CampaignDecisionAction) => {
    if (!detail) return;
    setSubmittingDecision(true);
    setFeedback(null);
    try {
      const updated = await adminApi.decideCampaign(detail.id, {
        version: detail.version,
        action,
        publicNote: decisionPublicNote || null,
        internalNote: decisionInternalNote || null,
        fieldNotes: fieldNotes.length > 0 ? fieldNotes : undefined,
        verificationScope: action === 'APPROVE' ? verificationScope : undefined,
        appealChannel: action === 'REJECT' ? appealChannel : undefined,
      });
      hydrateDetailForms(updated);
      setFeedback({
        type: 'success',
        text: `Keputusan Admin (${action}) untuk versi v${detail.version} tersimpan. Notifikasi pemohon telah dikirim.`,
      });
      await loadQueue();
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 409) {
        setFeedback({
          type: 'warning',
          text: `KONFLIK 409: ${err.message}. Silakan klik "Muat Ulang Kasus" untuk melihat status terkini.`,
        });
      } else {
        setFeedback({
          type: 'danger',
          text:
            err instanceof AdminApiError
              ? err.message
              : 'Gagal menyimpan keputusan publikasi.',
        });
      }
    } finally {
      setSubmittingDecision(false);
    }
  };

  const currentVersion = useMemo(() => {
    if (!detail) return null;
    return (
      detail.versions.find((v) => v.version === detail.version) ||
      detail.versions[0] ||
      null
    );
  }, [detail]);

  const comparedVersion = useMemo(() => {
    if (!detail || !compareVersionNum) return null;
    return detail.versions.find((v) => v.version === compareVersionNum) || null;
  }, [detail, compareVersionNum]);

  const handleUploadPublicPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !detail) return;
    setUploadingPhoto(true);
    setFeedback(null);
    try {
      const res = await adminApi.uploadCampaignPhoto(detail.id, file);
      hydrateDetailForms(res.campaign);
      setMediaProvider(res.storageDriver);
      setFeedback({
        type: 'success',
        text:
          res.storageDriver === 'cloudinary'
            ? `Foto kampanye berhasil diunggah ke Cloudinary CDN (${res.url}).`
            : `Foto kampanye berhasil diunggah ke penyimpanan lokal. Isi CLOUDINARY_* di .env untuk otomatis hosting di Cloudinary.`,
      });
    } catch (err) {
      setFeedback({
        type: 'danger',
        text:
          err instanceof AdminApiError
            ? err.message
            : 'Gagal mengunggah foto publik kampanye.',
      });
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleDeletePublicPhoto = async (photoUrl: string) => {
    if (!detail) return;
    setDeletingPhotoUrl(photoUrl);
    setFeedback(null);
    try {
      const updated = await adminApi.deleteCampaignPhoto(detail.id, photoUrl);
      hydrateDetailForms(updated);
      setFeedback({
        type: 'success',
        text: 'Foto publik kampanye berhasil dihapus.',
      });
    } catch (err) {
      setFeedback({
        type: 'danger',
        text:
          err instanceof AdminApiError
            ? err.message
            : 'Gagal menghapus foto kampanye.',
      });
    } finally {
      setDeletingPhotoUrl(null);
    }
  };

  const toggleFieldRevision = (field: CampaignRevisionField) => {
    setFieldNotes((prev) => {
      const exists = prev.find((f) => f.field === field);
      if (exists) {
        return prev.filter((f) => f.field !== field);
      }
      return [
        ...prev,
        { field, status: 'NEEDS_REVISION', note: 'Mohon perbaiki kolom ini' },
      ];
    });
  };

  return (
    <div style={{ display: 'grid', gap: 18 }}>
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

      {/* ANTREAN VERIFIKASI (A01) */}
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
            A01 / A02 · Antrean Verifikasi &amp; Keputusan Publikasi
          </h1>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void loadQueue()}
          >
            Segarkan Antrean
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            gap: 8,
            flexWrap: 'wrap',
            marginBottom: 14,
          }}
        >
          {(
            [
              ['PENDING_VERIFICATION', 'Menunggu Verifikasi'],
              ['ACTIVE', 'Kampanye Aktif (Kelola Foto)'],
              ['NEEDS_REVISION', 'Perlu Revisi'],
              ['', 'Semua Status'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val || 'ALL'}
              type="button"
              className={`btn ${statusFilter === val ? 'btn-primary' : 'btn-secondary'}`}
              style={{ padding: '7px 14px', fontSize: '0.84rem' }}
              onClick={() => setStatusFilter(val)}
            >
              {label}
            </button>
          ))}
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
            gap: 10,
            marginBottom: 16,
          }}
        >
          <select
            aria-label="Filter status kampanye"
            className="input"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">Semua status (non-draf)</option>
            {CAMPAIGN_STATUSES.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter kategori"
            className="input"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="">Semua kategori</option>
            {CAMPAIGN_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter umur pengajuan"
            className="input"
            value={ageFilter}
            onChange={(e) => setAgeFilter(e.target.value)}
          >
            <option value="">Semua umur pengajuan</option>
            <option value="12">≥ 12 jam</option>
            <option value="24">≥ 24 jam</option>
            <option value="48">≥ 48 jam (mendekati SLA 2 hari)</option>
          </select>

          <select
            aria-label="Filter penugasan petugas"
            className="input"
            value={assigneeFilter}
            onChange={(e) =>
              setAssigneeFilter(e.target.value as 'all' | 'unassigned' | 'mine')
            }
          >
            <option value="all">Semua petugas</option>
            <option value="unassigned">Belum diambil</option>
            <option value="mine">Tugas saya ({me.displayName})</option>
          </select>
        </div>

        {loadingQueue ? (
          <p role="status">Memuat antrean kampanye...</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Nomor &amp; Judul</th>
                <th>Status &amp; Versi</th>
                <th>Umur &amp; Petugas</th>
                <th>Rekomendasi</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {queue.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    Tidak ada pengajuan kampanye yang cocok dengan filter antrean.
                  </td>
                </tr>
              ) : (
                queue.map((item) => (
                  <tr
                    key={item.id}
                    style={{
                      background:
                        selectedId === item.id ? '#ecfdf5' : undefined,
                    }}
                  >
                    <td>
                      <strong>{item.title}</strong>
                      <div className="mono">
                        {item.submissionNumber || '-'} • {item.id}
                      </div>
                      <div style={{ fontSize: '0.84rem', color: '#475569' }}>
                        {item.category} • {formatIdrDisplay(item.targetIdr)} •{' '}
                        {item.ownerDisplayName}
                      </div>
                    </td>
                    <td>
                      <span
                        className={`badge ${
                          item.status === 'ACTIVE'
                            ? 'badge-success'
                            : item.status === 'REJECTED'
                              ? 'badge-danger'
                              : 'badge-warning'
                        }`}
                      >
                        {item.status}
                      </span>
                      <div className="mono">v{item.version}</div>
                    </td>
                    <td>
                      <div>{item.ageHours} jam</div>
                      <div style={{ fontSize: '0.84rem', color: '#475569' }}>
                        {item.assignedVerifierName || 'Belum diambil'}
                      </div>
                    </td>
                    <td>
                      {item.latestRecommendation &&
                      item.latestRecommendationVersion === item.version ? (
                        <span className="badge badge-success">
                          {item.latestRecommendation} (v
                          {item.latestRecommendationVersion})
                        </span>
                      ) : (
                        <span style={{ color: '#64748b', fontSize: '0.85rem' }}>
                          Belum ada
                        </span>
                      )}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void openCampaign(item.id)}
                      >
                        Tinjau
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </section>

      {/* DETAIL KASUS, PEMBANDING VERSI, VERIFIKASI (A01) & KEPUTUSAN (A02) */}
      {loadingDetail && (
        <section className="card" role="status">
          Memuat detail versi, dokumen, dan riwayat pemeriksaan...
        </section>
      )}

      {detail && currentVersion && !loadingDetail && (
        <section className="card">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              gap: 12,
              flexWrap: 'wrap',
              marginBottom: 14,
            }}
          >
            <div>
              <h2 style={{ margin: 0, fontSize: '1.25rem' }}>
                {detail.title} (Versi Terkini: v{detail.version})
              </h2>
              <div className="mono">
                ID: {detail.id} • No: {detail.submissionNumber || '-'} • Penggalang:{' '}
                {detail.ownerDisplayName} ({detail.ownerEmail})
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void openCampaign(detail.id)}
              >
                Muat Ulang Kasus
              </button>
              {hasPerm('queue:claim') &&
                detail.status === 'PENDING_VERIFICATION' &&
                detail.assignedVerifierId !== me.id && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleClaimTask}
                  >
                    Ambil Tugas Verifikasi
                  </button>
                )}
            </div>
          </div>

          {/* PEMBANDING VERSI */}
          <div
            style={{
              border: '1px solid var(--border)',
              borderRadius: 10,
              padding: 14,
              marginBottom: 18,
              background: '#f8fafc',
            }}
          >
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
              <strong>Pembanding Versi (Saat ini: v{currentVersion.version})</strong>
              {detail.versions.length > 1 && (
                <select
                  aria-label="Bandingkan dengan versi sebelumnya"
                  className="input"
                  style={{ width: 240 }}
                  value={compareVersionNum ?? ''}
                  onChange={(e) =>
                    setCompareVersionNum(
                      e.target.value ? Number.parseInt(e.target.value, 10) : null,
                    )
                  }
                >
                  <option value="">Tidak dibandingkan</option>
                  {detail.versions
                    .filter((v) => v.version !== currentVersion.version)
                    .map((v) => (
                      <option key={v.id} value={v.version}>
                        Bandingkan dengan v{v.version}
                      </option>
                    ))}
                </select>
              )}
            </div>

            <table className="table">
              <thead>
                <tr>
                  <th>Kolom</th>
                  <th>Versi Terkini (v{currentVersion.version})</th>
                  {comparedVersion && (
                    <th>Versi Pembanding (v{comparedVersion.version})</th>
                  )}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Judul</td>
                  <td>{currentVersion.title}</td>
                  {comparedVersion && <td>{comparedVersion.title}</td>}
                </tr>
                <tr>
                  <td>Target &amp; Tenggat</td>
                  <td>
                    {formatIdrDisplay(currentVersion.targetIdr)} •{' '}
                    {currentVersion.endsAt
                      ? new Date(currentVersion.endsAt).toLocaleDateString('id-ID')
                      : '-'}
                  </td>
                  {comparedVersion && (
                    <td>
                      {formatIdrDisplay(comparedVersion.targetIdr)} •{' '}
                      {comparedVersion.endsAt
                        ? new Date(comparedVersion.endsAt).toLocaleDateString('id-ID')
                        : '-'}
                    </td>
                  )}
                </tr>
                <tr>
                  <td>Penerima &amp; Lokasi</td>
                  <td>
                    {currentVersion.maskedBeneficiaryLabel} ({currentVersion.beneficiaryRelation}) —{' '}
                    {currentVersion.generalLocation}
                  </td>
                  {comparedVersion && (
                    <td>
                      {comparedVersion.maskedBeneficiaryLabel} ({comparedVersion.beneficiaryRelation}) —{' '}
                      {comparedVersion.generalLocation}
                    </td>
                  )}
                </tr>
                <tr>
                  <td>Tujuan &amp; Cerita</td>
                  <td>
                    <strong>{currentVersion.purpose}</strong>
                    <div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>
                      {currentVersion.story}
                    </div>
                  </td>
                  {comparedVersion && (
                    <td>
                      <strong>{comparedVersion.purpose}</strong>
                      <div style={{ whiteSpace: 'pre-wrap', marginTop: 4 }}>
                        {comparedVersion.story}
                      </div>
                    </td>
                  )}
                </tr>
                <tr>
                  <td>Rincian Anggaran</td>
                  <td>
                    <ul style={{ margin: 0, paddingLeft: 18 }}>
                      {currentVersion.budgetItems.map((b, i) => (
                        <li key={i}>
                          {b.label}: {formatIdrDisplay(b.amountIdr)}
                        </li>
                      ))}
                    </ul>
                  </td>
                  {comparedVersion && (
                    <td>
                      <ul style={{ margin: 0, paddingLeft: 18 }}>
                        {comparedVersion.budgetItems.map((b, i) => (
                          <li key={i}>
                            {b.label}: {formatIdrDisplay(b.amountIdr)}
                          </li>
                        ))}
                      </ul>
                    </td>
                  )}
                </tr>
              </tbody>
            </table>
          </div>

          {/* GALERI FOTO PUBLIK KAMPANYE (CLOUDINARY) */}
          <div
            style={{
              border: '1px solid var(--border)',
              borderRadius: 12,
              padding: 16,
              marginBottom: 20,
              background: '#ffffff',
            }}
          >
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
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: '1.05rem' }}>
                  Foto Publik Kampanye ({currentVersion.publicPhotos.length}/
                  {CAMPAIGN_UPLOAD_LIMITS.MAX_PUBLIC_PHOTOS_PER_VERSION})
                </h3>
                <p style={{ margin: 0, fontSize: '0.84rem', color: '#475569' }}>
                  Foto ini tampil pada kartu kampanye dan halaman detail publik.
                  Metadata lokasi (EXIF/GPS) otomatis dibersihkan sebelum diunggah.
                </p>
              </div>
              <span
                className={`badge ${
                  mediaProvider === 'cloudinary' ? 'badge-success' : 'badge-warning'
                }`}
              >
                {mediaProvider === 'cloudinary'
                  ? 'Cloudinary CDN Aktif'
                  : 'Mode Lokal (Isi CLOUDINARY_* di .env)'}
              </span>
            </div>

            {hasPerm('campaigns:decide') && (
              <div style={{ marginBottom: 14 }}>
                <label
                  className="btn btn-primary"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 8,
                    cursor: uploadingPhoto ? 'not-allowed' : 'pointer',
                    opacity: uploadingPhoto ? 0.65 : 1,
                  }}
                >
                  <span>
                    {uploadingPhoto
                      ? 'Mengunggah ke Cloudinary...'
                      : '+ Unggah Foto Kampanye (JPEG/PNG maks. 5 MB)'}
                  </span>
                  <input
                    type="file"
                    accept=".jpg,.jpeg,.png,image/jpeg,image/png"
                    disabled={
                      uploadingPhoto ||
                      currentVersion.publicPhotos.length >=
                        CAMPAIGN_UPLOAD_LIMITS.MAX_PUBLIC_PHOTOS_PER_VERSION
                    }
                    onChange={(e) => void handleUploadPublicPhoto(e)}
                    style={{ display: 'none' }}
                  />
                </label>
              </div>
            )}

            {currentVersion.publicPhotos.length === 0 ? (
              <p style={{ margin: 0, fontSize: '0.88rem', color: '#64748b' }}>
                Belum ada foto publik untuk kampanye ini. Unggah minimal satu foto sampul agar tampilan katalog &amp; detail kampanye lebih menarik.
              </p>
            ) : (
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))',
                  gap: 12,
                }}
              >
                {currentVersion.publicPhotos.map((ph, idx) => {
                  const fullUrl = resolveAdminAssetUrl(ph.publicUrl);
                  const isCloud = fullUrl.includes('res.cloudinary.com');
                  return (
                    <div
                      key={`${ph.documentId}-${idx}`}
                      style={{
                        border: '1px solid var(--border)',
                        borderRadius: 10,
                        overflow: 'hidden',
                        background: '#f8fafc',
                        display: 'flex',
                        flexDirection: 'column',
                      }}
                    >
                      {fullUrl ? (
                        <a href={fullUrl} target="_blank" rel="noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={fullUrl}
                            alt={`Foto kampanye ${idx + 1}`}
                            style={{
                              width: '100%',
                              height: 124,
                              objectFit: 'cover',
                              display: 'block',
                            }}
                          />
                        </a>
                      ) : (
                        <div
                          style={{
                            height: 124,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            fontSize: '0.8rem',
                            color: '#64748b',
                            padding: 8,
                            textAlign: 'center',
                          }}
                        >
                          Menunggu persetujuan publikasi
                        </div>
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
                          className={`badge ${isCloud ? 'badge-success' : 'badge-info'}`}
                          style={{ fontSize: '0.7rem' }}
                        >
                          {isCloud ? 'Cloudinary' : 'Lokal'}
                        </span>
                        {hasPerm('campaigns:decide') && ph.publicUrl && (
                          <button
                            type="button"
                            className="btn btn-danger"
                            style={{ padding: '4px 8px', fontSize: '0.75rem' }}
                            disabled={deletingPhotoUrl === ph.publicUrl}
                            onClick={() => void handleDeletePublicPhoto(ph.publicUrl)}
                          >
                            {deletingPhotoUrl === ph.publicUrl ? '...' : 'Hapus'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* DAFTAR BERKAS PRIVAT & PRATINJAU BER-WATERMARK (<= 60 DETIK) */}
          <h3 style={{ marginTop: 0 }}>
            Berkas Verifikasi Privat (v{currentVersion.version})
          </h3>
          <table className="table" style={{ marginBottom: 20 }}>
            <thead>
              <tr>
                <th>Jenis Berkas</th>
                <th>Nama &amp; Checksum</th>
                <th>Status Scan</th>
                <th>Pratinjau Aman (≤60 dtk)</th>
              </tr>
            </thead>
            <tbody>
              {currentVersion.documents.map((doc) => (
                <tr key={doc.id}>
                  <td>
                    <strong>
                      {doc.docType ? DOCUMENT_TYPE_LABELS[doc.docType] : 'Privat'}
                    </strong>
                  </td>
                  <td>
                    <div>{doc.originalFileName}</div>
                    <div className="mono">
                      SHA256: {doc.checksumSha256?.slice(0, 16) || '-'}...
                    </div>
                  </td>
                  <td>
                    <span
                      className={`badge ${
                        doc.scanStatus === 'CLEAN'
                          ? 'badge-success'
                          : 'badge-danger'
                      }`}
                    >
                      {doc.scanStatus}
                    </span>
                  </td>
                  <td>
                    {hasPerm('documents:preview') ? (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={doc.scanStatus !== 'CLEAN'}
                        onClick={() => setPreviewDoc(doc)}
                      >
                        Buka Pratinjau Ber-Watermark
                      </button>
                    ) : (
                      <span style={{ color: '#64748b' }}>Tanpa izin pratinjau</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* FORMULIR PEMERIKSAAN & REKOMENDASI VERIFIKATOR (A01) */}
          {hasPerm('verification:recommend') &&
            detail.status === 'PENDING_VERIFICATION' && (
              <div
                style={{
                  border: '1px solid #0d9488',
                  borderRadius: 10,
                  padding: 16,
                  marginBottom: 20,
                }}
              >
                <h3 style={{ marginTop: 0 }}>
                  A01 · Hasil Pemeriksaan &amp; Rekomendasi Verifikator (v{detail.version})
                </h3>
                {detail.assignedVerifierId !== me.id && (
                  <div className="alert alert-warning">
                    Anda perlu menekan <strong>Ambil Tugas Verifikasi</strong> terlebih dahulu sebelum membuka berkas privat dan mengirim rekomendasi.
                  </div>
                )}

                <div style={{ display: 'grid', gap: 12, marginBottom: 14 }}>
                  {currentVersion.documents.map((doc) => {
                    const chk = docChecks[doc.id];
                    if (!chk || !doc.docType) return null;
                    return (
                      <div
                        key={doc.id}
                        style={{
                          border: '1px solid var(--border)',
                          borderRadius: 8,
                          padding: 12,
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 8 }}>
                          <strong>
                            {DOCUMENT_TYPE_LABELS[doc.docType]} — {doc.originalFileName}
                          </strong>
                          <select
                            aria-label={`Hasil pemeriksaan ${doc.originalFileName}`}
                            className="input"
                            style={{ width: 180 }}
                            value={chk.status}
                            onChange={(e) =>
                              setDocChecks((prev) => ({
                                ...prev,
                                [doc.id]: {
                                  ...prev[doc.id],
                                  status: e.target.value as DocumentCheckStatus,
                                },
                              }))
                            }
                          >
                            {DOCUMENT_CHECK_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </div>

                        {doc.docType === 'OFFICIAL_LETTER' && (
                          <input
                            className="input"
                            style={{ marginBottom: 8 }}
                            placeholder="Sumber konfirmasi penerbit independen (WAJIB bila VALID, mis. Telepon resmi Kelurahan...)"
                            value={chk.issuerConfirmationSource || ''}
                            onChange={(e) =>
                              setDocChecks((prev) => ({
                                ...prev,
                                [doc.id]: {
                                  ...prev[doc.id],
                                  issuerConfirmationSource: e.target.value,
                                },
                              }))
                            }
                          />
                        )}

                        <input
                          className="input"
                          placeholder="Catatan per berkas (wajib jika NEEDS_REVISION / REJECTED)"
                          value={chk.note || ''}
                          onChange={(e) =>
                            setDocChecks((prev) => ({
                              ...prev,
                              [doc.id]: {
                                ...prev[doc.id],
                                note: e.target.value,
                              },
                            }))
                          }
                        />
                      </div>
                    );
                  })}
                </div>

                <div style={{ marginBottom: 12 }}>
                  <strong style={{ display: 'block', marginBottom: 6 }}>
                    Tandai Kolom Formulir yang Perlu Revisi (opsional):
                  </strong>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {CAMPAIGN_REVISION_FIELDS.map((f) => {
                      const active = fieldNotes.some((item) => item.field === f);
                      return (
                        <button
                          key={f}
                          type="button"
                          className={`btn ${active ? 'btn-danger' : 'btn-secondary'}`}
                          style={{ padding: '5px 10px', fontSize: '0.8rem' }}
                          onClick={() => toggleFieldRevision(f)}
                        >
                          {CAMPAIGN_REVISION_FIELD_LABELS[f]}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: 'grid', gap: 10, maxWidth: 640 }}>
                  <select
                    aria-label="Rekomendasi Verifikator"
                    className="input"
                    value={recommendation}
                    onChange={(e) =>
                      setRecommendation(
                        e.target.value as VerificationRecommendation,
                      )
                    }
                  >
                    <option value="APPROVE">Rekomendasi: APPROVE (Layak Terbit)</option>
                    <option value="NEEDS_REVISION">
                      Rekomendasi: NEEDS_REVISION (Perlu Revisi)
                    </option>
                    <option value="REJECT">Rekomendasi: REJECT (Tolak)</option>
                  </select>
                  <textarea
                    className="input"
                    rows={2}
                    placeholder="Saran catatan publik untuk pemohon (opsional)"
                    value={verifierPublicNote}
                    onChange={(e) => setVerifierPublicNote(e.target.value)}
                  />
                  <textarea
                    className="input"
                    rows={2}
                    placeholder="Catatan internal untuk Admin (TIDAK pernah dikirim ke penggalang)"
                    value={verifierInternalNote}
                    onChange={(e) => setVerifierInternalNote(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={
                      submittingRec || detail.assignedVerifierId !== me.id
                    }
                    onClick={handleSubmitRecommendation}
                  >
                    {submittingRec
                      ? 'Menyimpan Rekomendasi...'
                      : 'Kirim Rekomendasi Verifikator'}
                  </button>
                </div>
              </div>
            )}

          {/* PANEL KEPUTUSAN PUBLIKASI ADMIN (A02) */}
          {hasPerm('campaigns:decide') &&
            detail.status === 'PENDING_VERIFICATION' && (
              <div
                style={{
                  border: '1px solid #1e293b',
                  borderRadius: 10,
                  padding: 16,
                  marginBottom: 20,
                }}
              >
                <h3 style={{ marginTop: 0 }}>
                  A02 · Keputusan Publikasi Admin (Kunci Optimistik: v{detail.version})
                </h3>
                <p style={{ marginTop: 0, fontSize: '0.9rem', color: '#475569' }}>
                  Rekomendasi Verifikator pada versi terkini:{' '}
                  <strong>
                    {detail.latestRecommendation &&
                    detail.latestRecommendationVersion === detail.version
                      ? detail.latestRecommendation
                      : 'Belum tersedia (wajib sebelum menyetujui)'}
                  </strong>
                </p>

                <div style={{ display: 'grid', gap: 10, maxWidth: 680 }}>
                  <div>
                    <label style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>
                      Catatan Publik untuk Penggalang (WAJIB min. 10 karakter untuk Revisi/Tolak)
                    </label>
                    <textarea
                      className="input"
                      rows={3}
                      value={decisionPublicNote}
                      onChange={(e) => setDecisionPublicNote(e.target.value)}
                      placeholder="Jelaskan hasil keputusan atau rincian revisi yang dapat dilihat pemohon..."
                    />
                  </div>
                  <div>
                    <label style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>
                      Catatan Internal Staf (TERPISAH — tidak pernah tampil ke penggalang/publik)
                    </label>
                    <textarea
                      className="input"
                      rows={2}
                      value={decisionInternalNote}
                      onChange={(e) => setDecisionInternalNote(e.target.value)}
                      placeholder="Catatan analisis internal atau referensi konfirmasi untuk audit staf..."
                    />
                  </div>
                  <div>
                    <label style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>
                      Ruang Lingkup Verifikasi Publik (saat Disetujui)
                    </label>
                    <input
                      className="input"
                      value={verificationScope}
                      onChange={(e) => setVerificationScope(e.target.value)}
                    />
                  </div>
                  <div>
                    <label style={{ fontWeight: 600, display: 'block', marginBottom: 4 }}>
                      Kanal Keberatan (saat Ditolak)
                    </label>
                    <input
                      className="input"
                      value={appealChannel}
                      onChange={(e) => setAppealChannel(e.target.value)}
                    />
                  </div>

                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={submittingDecision}
                      onClick={() => void handleAdminDecision('APPROVE')}
                    >
                      Setujui &amp; Aktifkan (v{detail.version})
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={submittingDecision}
                      onClick={() => void handleAdminDecision('NEEDS_REVISION')}
                    >
                      Minta Revisi
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={submittingDecision}
                      onClick={() => void handleAdminDecision('REJECT')}
                    >
                      Tolak Pengajuan
                    </button>
                  </div>
                </div>
              </div>
            )}

          {/* LOG VERIFIKASI & CATATAN INTERNAL/PUBLIK */}
          <h3>Riwayat Verification Logs (Publik &amp; Internal)</h3>
          <table className="table">
            <thead>
              <tr>
                <th>Waktu &amp; Versi</th>
                <th>Aktor &amp; Aksi</th>
                <th>Catatan Publik</th>
                <th>Catatan Internal (Staf Saja)</th>
              </tr>
            </thead>
            <tbody>
              {detail.verificationLogs.map((log) => (
                <tr key={log.id}>
                  <td>
                    <div>{new Date(log.createdAt).toLocaleString('id-ID')}</div>
                    <div className="mono">
                      v{log.version} • {log.requestId.slice(0, 8)}
                    </div>
                  </td>
                  <td>
                    <strong>{log.action}</strong>
                    <div>
                      {log.actorDisplayName || log.actorId} ({log.role})
                    </div>
                    <div style={{ fontSize: '0.82rem', color: '#475569' }}>
                      {log.fromStatus} → {log.toStatus}
                    </div>
                  </td>
                  <td>
                    <div>{log.publicNote || '-'}</div>
                    {log.checks.length > 0 && (
                      <ul style={{ margin: '6px 0 0', paddingLeft: 16, fontSize: '0.82rem' }}>
                        {log.checks.map((c) => (
                          <li key={c.documentId}>
                            {c.docType}: <strong>{c.status}</strong>
                            {c.issuerConfirmationSource &&
                              ` [Konfirmasi: ${c.issuerConfirmationSource}]`}
                            {c.note && ` — ${c.note}`}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td>{log.internalNote || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {previewDoc && (
        <DocumentPreviewModal
          document={previewDoc}
          onClose={() => setPreviewDoc(null)}
          onSessionExpired={onSessionExpired}
        />
      )}
    </div>
  );
}
