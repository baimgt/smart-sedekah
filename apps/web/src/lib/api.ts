import type {
  AbuseReportSubmitResponseDto,
  ApiErrorResponse,
  AuthProvidersDto,
  CampaignerDonationMessageDto,
  CampaignOwnerDetailDto,
  CampaignPublicDto,
  CampaignSummaryDto,
  CampaignTransparencyDto,
  CreateAbuseReportInput,
  CreateCampaignDraftInput,
  CreateDonationInput,
  CreateUsageReportInput,
  DocumentAssetDto,
  DocumentType,
  DocumentUploadTicketDto,
  DocumentVisibility,
  DonationDetailDto,
  DonationIntent,
  DonationReceiptDto,
  GoogleAuthInput,
  NotificationListResponseDto,
  PaginatedResponseDto,
  PublicCampaignListResponseDto,
  PublicSystemStatusDto,
  RecordClientAnalyticsInput,
  RegisterResponseDto,
  UpdateCampaignDraftInput,
  UsageReportMediaDto,
  UsageReportOwnerDto,
  UserAuthResponseDto,
  UserProfileDto,
  VerifyEmailResponseDto,
} from '@smart-sedekah/shared';

function getApiBase(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (configured) {
    return configured.replace(/\/$/, '');
  }
  if (
    typeof window !== 'undefined' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1'
  ) {
    return '/v1';
  }
  return 'http://localhost:4000/v1';
}

const API_BASE = getApiBase();
const API_ORIGIN = API_BASE === '/v1' ? '' : API_BASE.replace(/\/v1\/?$/, '');

const INTENT_STORAGE_KEY = 'smart_sedekah_donation_intent';

let cachedCsrfToken: string | null = null;
let serverClockOffsetMs = 0;

function syncServerClock(res: Response): void {
  const headerVal =
    res.headers.get('x-server-time') || res.headers.get('date');
  if (!headerVal) return;
  const serverMs = Date.parse(headerVal);
  if (Number.isFinite(serverMs)) {
    serverClockOffsetMs = serverMs - Date.now();
  }
}

export function getServerAdjustedNowMs(): number {
  return Date.now() + serverClockOffsetMs;
}

export function resolveApiAssetUrl(relativePath: string): string {
  if (!relativePath) return '';
  if (relativePath.startsWith('http://') || relativePath.startsWith('https://')) {
    return relativePath;
  }
  return `${API_ORIGIN}${relativePath.startsWith('/') ? '' : '/'}${relativePath}`;
}

async function ensureCsrfToken(): Promise<string> {
  if (cachedCsrfToken) return cachedCsrfToken;
  const res = await fetch(`${API_BASE}/auth/csrf-token`, {
    credentials: 'include',
  });
  const data = (await res.json()) as { csrfToken: string };
  cachedCsrfToken = data.csrfToken;
  return data.csrfToken;
}

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly payload: ApiErrorResponse,
  ) {
    super(payload.message);
  }
}

async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };

  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = await ensureCsrfToken();
    headers['X-CSRF-Token'] = csrf;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    method,
    headers,
    credentials: 'include',
  });
  syncServerClock(res);

  const data = (await res.json().catch(() => ({}))) as T | ApiErrorResponse;
  if (!res.ok) {
    throw new ApiClientError(res.status, data as ApiErrorResponse);
  }
  return data as T;
}

export const userApi = {
  getProviders: () => apiRequest<AuthProvidersDto>('/auth/providers'),
  register: (body: { email: string; password: string; displayName: string }) =>
    apiRequest<RegisterResponseDto>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  googleAuth: (body: GoogleAuthInput) =>
    apiRequest<UserAuthResponseDto>('/auth/google', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  verifyEmail: (
    payload: { email: string; otp: string } | { token: string } | string,
  ) =>
    apiRequest<VerifyEmailResponseDto>('/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify(
        typeof payload === 'string' ? { token: payload } : payload,
      ),
    }),
  resendVerification: (email: string) =>
    apiRequest<{ message: string }>('/auth/resend-verification', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  login: (body: { email: string; password: string }) =>
    apiRequest<UserAuthResponseDto>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  logout: () =>
    apiRequest<{ message: string }>('/auth/logout', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  forgotPassword: (email: string) =>
    apiRequest<{ message: string }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),
  resetPassword: (token: string, newPassword: string) =>
    apiRequest<{ message: string }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword }),
    }),
  me: () => apiRequest<UserProfileDto>('/auth/me'),
};

export const campaignApi = {
  listPublic: (params: { q?: string; category?: string; cursor?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.category) qs.set('category', params.category);
    if (params.cursor) qs.set('cursor', params.cursor);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<PublicCampaignListResponseDto>(`/campaigns${suffix}`);
  },
  getPublic: (idOrSlug: string) =>
    apiRequest<CampaignPublicDto>(`/campaigns/${encodeURIComponent(idOrSlug)}`),
  listMine: () => apiRequest<CampaignSummaryDto[]>('/campaigns/mine'),
  createDraft: (body: CreateCampaignDraftInput = {}) =>
    apiRequest<CampaignOwnerDetailDto>('/campaigns', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getMine: (id: string) =>
    apiRequest<CampaignOwnerDetailDto>(`/campaigns/mine/${encodeURIComponent(id)}`),
  getMinePreview: (id: string) =>
    apiRequest<CampaignPublicDto>(
      `/campaigns/mine/${encodeURIComponent(id)}/preview`,
    ),
  updateDraft: (id: string, body: UpdateCampaignDraftInput) =>
    apiRequest<CampaignOwnerDetailDto>(`/campaigns/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  submit: (id: string) =>
    apiRequest<CampaignOwnerDetailDto>(
      `/campaigns/${encodeURIComponent(id)}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ truthDeclarationAccepted: true }),
      },
    ),
  startRevision: (id: string, reason?: string) =>
    apiRequest<CampaignOwnerDetailDto>(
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
    file: File;
  }): Promise<DocumentAssetDto> => {
    const ticket = await apiRequest<DocumentUploadTicketDto>(
      '/documents/upload-url',
      {
        method: 'POST',
        body: JSON.stringify({
          campaignId: params.campaignId,
          visibility: params.visibility,
          docType: params.docType,
          fileName: params.file.name,
          mimeType: params.file.type || 'application/octet-stream',
          sizeBytes: params.file.size,
        }),
      },
    );

    const csrf = await ensureCsrfToken();
    const putRes = await fetch(resolveApiAssetUrl(ticket.uploadUrl), {
      method: 'PUT',
      headers: {
        'Content-Type': params.file.type || 'application/octet-stream',
        'X-CSRF-Token': csrf,
      },
      body: params.file,
      credentials: 'include',
    });

    const data = (await putRes.json().catch(() => ({}))) as
      | DocumentAssetDto
      | ApiErrorResponse;
    if (!putRes.ok) {
      throw new ApiClientError(putRes.status, data as ApiErrorResponse);
    }
    return data as DocumentAssetDto;
  },
  detachDocument: (documentId: string) =>
    apiRequest<{ message: string }>(
      `/documents/${encodeURIComponent(documentId)}`,
      {
        method: 'DELETE',
      },
    ),
};

export const notificationsApi = {
  list: () => apiRequest<NotificationListResponseDto>('/notifications'),
  markRead: (id: string) =>
    apiRequest<{ message: string }>(
      `/notifications/${encodeURIComponent(id)}/read`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    ),
  markAllRead: () =>
    apiRequest<{ message: string }>('/notifications/read-all', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
};

export const donationApi = {
  create: (body: CreateDonationInput, idempotencyKey: string) =>
    apiRequest<DonationDetailDto>('/donations', {
      method: 'POST',
      headers: {
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify(body),
    }),
  listMine: (params: { status?: string; page?: number; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return apiRequest<PaginatedResponseDto<DonationDetailDto>>(
      `/donations/mine${suffix}`,
    );
  },
  getOne: (id: string) =>
    apiRequest<DonationDetailDto>(`/donations/${encodeURIComponent(id)}`),
  checkStatus: (id: string) =>
    apiRequest<DonationDetailDto>(
      `/donations/${encodeURIComponent(id)}/check-status`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    ),
  getReceipt: (id: string) =>
    apiRequest<DonationReceiptDto>(
      `/donations/${encodeURIComponent(id)}/receipt`,
    ),
  getReceiptPdfUrl: (id: string) =>
    `${API_BASE}/donations/${encodeURIComponent(id)}/receipt.pdf`,
  getQrisSvgUrl: (id: string) =>
    `${API_BASE}/donations/${encodeURIComponent(id)}/qris.svg`,
  listCampaignMessages: (campaignId: string) =>
    apiRequest<CampaignerDonationMessageDto[]>(
      `/donations/campaign/${encodeURIComponent(campaignId)}/messages`,
    ),
};

export const transparencyApi = {
  getPublic: (idOrSlug: string) =>
    apiRequest<CampaignTransparencyDto>(
      `/campaigns/${encodeURIComponent(idOrSlug)}/transparency`,
    ),
  submitAbuseReport: (idOrSlug: string, body: CreateAbuseReportInput) =>
    apiRequest<AbuseReportSubmitResponseDto>(
      `/campaigns/${encodeURIComponent(idOrSlug)}/abuse-reports`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  createUsageReport: (campaignId: string, body: CreateUsageReportInput) =>
    apiRequest<UsageReportOwnerDto>(
      `/campaigns/${encodeURIComponent(campaignId)}/usage-reports`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  listOwnerUsageReports: (campaignId: string) =>
    apiRequest<UsageReportOwnerDto[]>(
      `/campaigns/mine/${encodeURIComponent(campaignId)}/usage-reports`,
    ),
  uploadUsageMedia: async (params: {
    reportId: string;
    visibility: 'PRIVATE' | 'PUBLIC_PHOTO';
    file: File;
  }): Promise<UsageReportMediaDto> => {
    const csrf = await ensureCsrfToken();
    const qs = new URLSearchParams({
      visibility: params.visibility,
      fileName: params.file.name,
    });
    const res = await fetch(
      `${API_BASE}/usage-reports/${encodeURIComponent(params.reportId)}/proof?${qs.toString()}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': params.file.type || 'application/octet-stream',
          'X-CSRF-Token': csrf,
        },
        body: params.file,
        credentials: 'include',
      },
    );
    const data = (await res.json().catch(() => ({}))) as
      | UsageReportMediaDto
      | ApiErrorResponse;
    if (!res.ok) {
      throw new ApiClientError(res.status, data as ApiErrorResponse);
    }
    return data as UsageReportMediaDto;
  },
  submitUsageReport: (reportId: string) =>
    apiRequest<UsageReportOwnerDto>(
      `/usage-reports/${encodeURIComponent(reportId)}/submit`,
      { method: 'POST', body: JSON.stringify({}) },
    ),
};

export const systemApi = {
  getHealth: () => apiRequest<PublicSystemStatusDto>('/health'),
  trackEvent: (body: RecordClientAnalyticsInput) =>
    apiRequest<{ recorded: true }>('/analytics/events', {
      method: 'POST',
      body: JSON.stringify(body),
    }).catch(() => ({ recorded: true as const })),
};

export function saveDonationIntent(intent: DonationIntent): void {
  if (typeof window !== 'undefined') {
    window.sessionStorage.setItem(INTENT_STORAGE_KEY, JSON.stringify(intent));
  }
}

export function loadDonationIntent(): DonationIntent | null {
  if (typeof window === 'undefined') return null;
  const raw = window.sessionStorage.getItem(INTENT_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as DonationIntent;
  } catch {
    return null;
  }
}

export function clearDonationIntent(): void {
  if (typeof window !== 'undefined') {
    window.sessionStorage.removeItem(INTENT_STORAGE_KEY);
  }
}
