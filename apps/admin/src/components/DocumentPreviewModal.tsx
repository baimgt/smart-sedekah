'use client';

import { useEffect, useState } from 'react';
import {
  DOCUMENT_TYPE_LABELS,
  type DocumentAssetDto,
} from '@smart-sedekah/shared';
import { adminApi, AdminApiError } from '@/lib/admin-api';

interface DocumentPreviewModalProps {
  document: DocumentAssetDto;
  onClose: () => void;
  onSessionExpired: () => void;
}

export function DocumentPreviewModal({
  document: doc,
  onClose,
  onSessionExpired,
}: DocumentPreviewModalProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [contentType, setContentType] = useState('');
  const [watermarkText, setWatermarkText] = useState('');
  const [remainingSeconds, setRemainingSeconds] = useState(60);

  useEffect(() => {
    let active = true;
    let createdBlobUrl: string | null = null;

    async function loadPreview() {
      setLoading(true);
      setError(null);
      try {
        const ticket = await adminApi.issueDocumentPreviewToken(doc.id);
        const expiresMs = new Date(ticket.expiresAt).getTime();
        if (!active) return;

        const fetched = await adminApi.fetchWatermarkedPreviewBlob(
          ticket.previewUrl,
        );
        if (!active) {
          URL.revokeObjectURL(fetched.blobUrl);
          return;
        }
        createdBlobUrl = fetched.blobUrl;
        setBlobUrl(fetched.blobUrl);
        setContentType(fetched.contentType);
        setWatermarkText(fetched.watermarkText || ticket.watermarkText);
        setRemainingSeconds(
          Math.max(1, Math.floor((expiresMs - Date.now()) / 1000)),
        );
      } catch (err) {
        if (!active) return;
        if (err instanceof AdminApiError && err.status === 401) {
          onSessionExpired();
          return;
        }
        setError(
          err instanceof AdminApiError
            ? err.message
            : 'Gagal membuka pratinjau dokumen privat.',
        );
      } finally {
        if (active) setLoading(false);
      }
    }

    void loadPreview();

    return () => {
      active = false;
      if (createdBlobUrl) {
        URL.revokeObjectURL(createdBlobUrl);
      }
    };
  }, [doc.id, onSessionExpired]);

  useEffect(() => {
    if (!blobUrl) return;
    const timer = window.setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          URL.revokeObjectURL(blobUrl);
          setBlobUrl(null);
          setError(
            'Pratinjau berumur maksimal 60 detik telah berakhir demi keamanan KTP/surat resmi. Tutup dan buka ulang jika masih diperlukan.',
          );
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [blobUrl]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Pratinjau Privat ${doc.originalFileName}`}
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.78)',
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        className="card"
        style={{
          width: 'min(960px, 100%)',
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          margin: 0,
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <strong>
              {doc.docType ? DOCUMENT_TYPE_LABELS[doc.docType] : 'Dokumen Privat'}
            </strong>
            <div className="mono">
              {doc.originalFileName} • Versi v{doc.version}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            {blobUrl && (
              <span className="badge badge-warning" role="timer">
                Kedaluwarsa dalam {remainingSeconds} dtk
              </span>
            )}
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              Tutup Pratinjau
            </button>
          </div>
        </div>

        <div className="alert alert-warning" style={{ marginBottom: 0 }}>
          Akses dokumen ini tercatat di <code>audit_logs</code> dengan tanda air identitas staf
          (<code>Cache-Control: private, no-store</code>). Unduhan massal dinonaktifkan.
        </div>

        {loading && (
          <div style={{ padding: 40, textAlign: 'center' }} role="status">
            Mendekripsi berkas privat dan menerapkan tanda air server...
          </div>
        )}

        {error && (
          <div className="alert alert-danger" role="alert">
            {error}
          </div>
        )}

        {blobUrl && !error && (
          <div
            style={{
              position: 'relative',
              flex: 1,
              minHeight: 420,
              maxHeight: '64vh',
              overflow: 'auto',
              background: '#0f172a',
              borderRadius: 8,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {contentType.includes('pdf') ? (
              <iframe
                src={`${blobUrl}#toolbar=0&navpanes=0`}
                title={`Pratinjau PDF ${doc.originalFileName}`}
                style={{ width: '100%', height: '62vh', border: 'none' }}
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={blobUrl}
                alt={`Pratinjau ber-watermark ${doc.originalFileName}`}
                style={{
                  maxWidth: '100%',
                  maxHeight: '62vh',
                  objectFit: 'contain',
                  userSelect: 'none',
                  pointerEvents: 'none',
                }}
                draggable={false}
              />
            )}

            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
              }}
            >
              <span
                style={{
                  color: 'rgba(239, 68, 68, 0.35)',
                  fontWeight: 800,
                  fontSize: '1rem',
                  transform: 'rotate(-20deg)',
                  whiteSpace: 'nowrap',
                  textShadow: '0 1px 2px rgba(0,0,0,0.5)',
                }}
              >
                {watermarkText}
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
