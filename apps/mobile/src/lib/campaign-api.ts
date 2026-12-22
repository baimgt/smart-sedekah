import type {
  AbuseReportSubmitResponseDto,
  ApiErrorResponse,
  CampaignOwnerDetailDto,
  CampaignPublicDto,
  CampaignSummaryDto,
  CampaignTransparencyDto,
  CreateAbuseReportInput,
  CreateCampaignDraftInput,
  CreateDonationInput,
  DocumentAssetDto,
  DocumentType,
  DocumentUploadTicketDto,
  DocumentVisibility,
  DonationDetailDto,
  DonationReceiptDto,
  NotificationListResponseDto,
  PaginatedResponseDto,
  PublicCampaignListResponseDto,
  UpdateCampaignDraftInput,
} from '@smart-sedekah/shared';
import { getAccessToken } from './secure-session';
import { MOBILE_API_BASE, MOBILE_API_ORIGIN } from '../theme';

const API_BASE = MOBILE_API_BASE;
const API_ORIGIN = MOBILE_API_ORIGIN;

async function authedRequest<T>(
  path: string,
  options: RequestInit = {},
  requireAuth = true,
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Client-Platform': 'mobile',
    ...((options.headers as Record<string, string>) || {}),
  };

  if (requireAuth) {
    const token = await getAccessToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  const data = (await res.json().catch(() => ({}))) as T | ApiErrorResponse;
  if (!res.ok) {
    throw new Error((data as ApiErrorResponse).message || 'Permintaan gagal');
  }
  return data as T;
}

export const mobileCampaignApi = {
  listPublic: (params: { q?: string; category?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.category) qs.set('category', params.category);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return authedRequest<PublicCampaignListResponseDto>(
      `/campaigns${suffix}`,
      {},
      false,
    );
  },
  listMine: () => authedRequest<CampaignSummaryDto[]>('/campaigns/mine'),
  createDraft: (body: CreateCampaignDraftInput = {}) =>
    authedRequest<CampaignOwnerDetailDto>('/campaigns', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getMine: (id: string) =>
    authedRequest<CampaignOwnerDetailDto>(
      `/campaigns/mine/${encodeURIComponent(id)}`,
    ),
  getMinePreview: (id: string) =>
    authedRequest<CampaignPublicDto>(
      `/campaigns/mine/${encodeURIComponent(id)}/preview`,
    ),
  updateDraft: (id: string, body: UpdateCampaignDraftInput) =>
    authedRequest<CampaignOwnerDetailDto>(
      `/campaigns/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(body),
      },
    ),
  submit: (id: string) =>
    authedRequest<CampaignOwnerDetailDto>(
      `/campaigns/${encodeURIComponent(id)}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ truthDeclarationAccepted: true }),
      },
    ),
  startRevision: (id: string, reason?: string) =>
    authedRequest<CampaignOwnerDetailDto>(
      `/campaigns/${encodeURIComponent(id)}/revisions`,
      {
        method: 'POST',
        body: JSON.stringify(reason ? { reason } : {}),
      },
    ),
  uploadDocument: async (params: {
    campaignId: string;
    visibility: DocumentVisibility;
    docType?: DocumentType;
    uri: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
  }): Promise<DocumentAssetDto> => {
    const ticket = await authedRequest<DocumentUploadTicketDto>(
      '/documents/upload-url',
      {
        method: 'POST',
        body: JSON.stringify({
          campaignId: params.campaignId,
          visibility: params.visibility,
          docType: params.docType,
          fileName: params.fileName,
          mimeType: params.mimeType,
          sizeBytes: params.sizeBytes,
        }),
      },
    );

    const fileRes = await fetch(params.uri);
    const blob = await fileRes.blob();

    const token = await getAccessToken();
    const uploadTarget = ticket.uploadUrl.startsWith('http')
      ? ticket.uploadUrl
      : `${API_ORIGIN}${ticket.uploadUrl.startsWith('/') ? '' : '/'}${ticket.uploadUrl}`;

    const putRes = await fetch(uploadTarget, {
      method: 'PUT',
      headers: {
        'Content-Type': params.mimeType,
        'X-Client-Platform': 'mobile',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: blob,
    });

    const data = (await putRes.json().catch(() => ({}))) as
      | DocumentAssetDto
      | ApiErrorResponse;
    if (!putRes.ok) {
      throw new Error(
        (data as ApiErrorResponse).message ||
          'Unggahan berkas gagal. Ulangi berkas ini saja.',
      );
    }
    return data as DocumentAssetDto;
  },
  detachDocument: (documentId: string) =>
    authedRequest<{ message: string }>(
      `/documents/${encodeURIComponent(documentId)}`,
      { method: 'DELETE' },
    ),
  listNotifications: () =>
    authedRequest<NotificationListResponseDto>('/notifications'),
  markNotificationRead: (id: string) =>
    authedRequest<{ message: string }>(
      `/notifications/${encodeURIComponent(id)}/read`,
      { method: 'POST', body: JSON.stringify({}) },
    ),

  // Sprint 3 — U03, U04, U05 Donasi & Riwayat
  createDonation: (body: CreateDonationInput, idempotencyKey: string) =>
    authedRequest<DonationDetailDto>('/donations', {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(body),
    }),
  listMyDonations: (status?: string) => {
    const suffix = status ? `?status=${encodeURIComponent(status)}` : '';
    return authedRequest<PaginatedResponseDto<DonationDetailDto>>(
      `/donations/mine${suffix}`,
    );
  },
  getDonation: (id: string) =>
    authedRequest<DonationDetailDto>(`/donations/${encodeURIComponent(id)}`),
  checkDonationStatus: (id: string) =>
    authedRequest<DonationDetailDto>(
      `/donations/${encodeURIComponent(id)}/check-status`,
      { method: 'POST', body: JSON.stringify({}) },
    ),
  getDonationReceipt: (id: string) =>
    authedRequest<DonationReceiptDto>(
      `/donations/${encodeURIComponent(id)}/receipt`,
    ),

  // Sprint 4 — U08 Transparansi & A02a Laporan Dugaan Penyalahgunaan
  getTransparency: (idOrSlug: string) =>
    authedRequest<CampaignTransparencyDto>(
      `/campaigns/${encodeURIComponent(idOrSlug)}/transparency`,
      {},
      false,
    ),
  submitAbuseReport: (idOrSlug: string, body: CreateAbuseReportInput) =>
    authedRequest<AbuseReportSubmitResponseDto>(
      `/campaigns/${encodeURIComponent(idOrSlug)}/abuse-reports`,
      { method: 'POST', body: JSON.stringify(body) },
      false,
    ),
};
