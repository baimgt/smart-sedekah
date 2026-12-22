import type {
  AbuseReportAdminDto,
  AdminCampaignDecisionInput,
  AdminCampaignDetailDto,
  AdminCampaignQueueItemDto,
  AdminTransactionItemDto,
  AnalyticsKpiReportDto,
  ApiErrorResponse,
  AuditLogDto,
  CampaignBalanceBreakdownDto,
  CampaignCategory,
  ConfirmManualQrisInput,
  ConfirmPayoutBankInput,
  CreatePayoutInput,
  DocumentPreviewTokenDto,
  LaunchReadinessSummaryDto,
  LedgerEntryDto,
  PaginatedResponseDto,
  PauseCampaignInput,
  PayoutDto,
  PendingOrderSyncResultDto,
  ReadinessGateKey,
  ReconciliationRunDto,
  RecordPayoutTransferInput,
  ReportBreakdownResponseDto,
  ReportsSummaryDto,
  ResolveDiscrepancyInput,
  ResumeCampaignInput,
  ReviewUsageReportInput,
  RoleChangeRequestDto,
  RunDailyReconciliationInput,
  StaffAuthResponseDto,
  StaffLoginChallengeDto,
  StaffProfileDto,
  StaffRole,
  SystemControlsDto,
  UpdateAbuseReportInput,
  UpdateKillSwitchInput,
  UpdatePayoutDestinationInput,
  UpdateReadinessGateInput,
  UsageReportAdminDto,
  UserProfileDto,
  VerifierRecommendationInput,
  VerifyPayoutDestinationInput,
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

export function resolveAdminAssetUrl(relativePath: string): string {
  if (!relativePath) return '';
  if (relativePath.startsWith('http://') || relativePath.startsWith('https://')) {
    return relativePath;
  }
  return `${API_ORIGIN}${relativePath.startsWith('/') ? '' : '/'}${relativePath}`;
}

let cachedCsrfToken: string | null = null;
const STAFF_TOKEN_STORAGE_KEY = 'smart_sedekah_admin_session_token';

async function ensureCsrfToken(): Promise<string> {
  if (cachedCsrfToken) return cachedCsrfToken;
  const res = await fetch(`${API_BASE}/auth/csrf-token`, {
    credentials: 'include',
  });
  const data = (await res.json()) as { csrfToken: string };
  cachedCsrfToken = data.csrfToken;
  return data.csrfToken;
}

export class AdminApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly payload: ApiErrorResponse,
  ) {
    super(payload.message);
  }
}

function getBearerHeader(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  const token = window.sessionStorage.getItem(STAFF_TOKEN_STORAGE_KEY);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function storeStaffSessionToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) {
    window.sessionStorage.setItem(STAFF_TOKEN_STORAGE_KEY, token);
  } else {
    window.sessionStorage.removeItem(STAFF_TOKEN_STORAGE_KEY);
  }
}

async function adminRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...getBearerHeader(),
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

  const data = (await res.json().catch(() => ({}))) as T | ApiErrorResponse;
  if (!res.ok) {
    if (res.status === 401) {
      storeStaffSessionToken(null);
    }
    throw new AdminApiError(res.status, data as ApiErrorResponse);
  }
  return data as T;
}

export const adminApi = {
  loginStepOne: (email: string, password: string) =>
    adminRequest<StaffLoginChallengeDto>('/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  verifyMfa: async (challengeToken: string, code: string) => {
    const res = await adminRequest<StaffAuthResponseDto>(
      '/admin/auth/mfa/verify',
      {
        method: 'POST',
        body: JSON.stringify({ challengeToken, code }),
      },
    );
    if (res.accessToken) {
      storeStaffSessionToken(res.accessToken);
    }
    return res;
  },
  logout: async () => {
    await adminRequest<{ message: string }>('/admin/auth/logout', {
      method: 'POST',
      body: JSON.stringify({}),
    }).catch(() => undefined);
    storeStaffSessionToken(null);
  },
  me: () => adminRequest<StaffProfileDto>('/admin/auth/me'),
  searchUsers: (q = '', status = '') => {
    const params = new URLSearchParams();
    if (q.trim()) params.set('q', q.trim());
    if (status) params.set('status', status);
    return adminRequest<PaginatedResponseDto<UserProfileDto>>(
      `/admin/users?${params.toString()}`,
    );
  },
  suspendUser: (id: string, reason: string) =>
    adminRequest<UserProfileDto>(`/admin/users/${id}/suspend`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  restoreUser: (id: string, reason: string) =>
    adminRequest<UserProfileDto>(`/admin/users/${id}/restore`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  revokeUserSessions: (id: string) =>
    adminRequest<{ message: string }>(`/admin/users/${id}/revoke-sessions`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Pencabutan sesi via dasbor Admin' }),
    }),
  listStaff: () => adminRequest<StaffProfileDto[]>('/admin/staff'),
  listRoleRequests: () =>
    adminRequest<RoleChangeRequestDto[]>('/admin/staff/role-requests'),
  createRoleRequest: (
    targetStaffId: string,
    requestedRoles: StaffRole[],
    reason: string,
  ) =>
    adminRequest<RoleChangeRequestDto>(
      `/admin/staff/${targetStaffId}/role-requests`,
      {
        method: 'POST',
        body: JSON.stringify({ requestedRoles, reason }),
      },
    ),
  decideRoleRequest: (
    requestId: string,
    action: 'APPROVE' | 'REJECT',
    note?: string,
  ) =>
    adminRequest<RoleChangeRequestDto>(
      `/admin/staff/role-requests/${requestId}/decide`,
      {
        method: 'POST',
        body: JSON.stringify({ action, note }),
      },
    ),
  revokeStaffSessions: (targetStaffId: string) =>
    adminRequest<{ message: string }>(
      `/admin/staff/${targetStaffId}/revoke-sessions`,
      {
        method: 'POST',
        body: JSON.stringify({ reason: 'Pencabutan sesi staf via dasbor Admin' }),
      },
    ),
  queryAuditLogs: (params: { outcome?: string; action?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.outcome) qs.set('outcome', params.outcome);
    if (params.action) qs.set('action', params.action);
    qs.set('limit', '50');
    return adminRequest<PaginatedResponseDto<AuditLogDto>>(
      `/admin/audit-logs?${qs.toString()}`,
    );
  },

  // Sprint 2 — A01 & A02
  listCampaignQueue: (params: {
    status?: string;
    category?: string;
    assignedVerifierId?: string;
    unassigned?: boolean;
    minAgeHours?: number;
    q?: string;
    page?: number;
    limit?: number;
  } = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.category) qs.set('category', params.category);
    if (params.assignedVerifierId) {
      qs.set('assignedVerifierId', params.assignedVerifierId);
    }
    if (params.unassigned) qs.set('unassigned', 'true');
    if (params.minAgeHours !== undefined) {
      qs.set('minAgeHours', String(params.minAgeHours));
    }
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    return adminRequest<PaginatedResponseDto<AdminCampaignQueueItemDto>>(
      `/admin/campaigns/queue?${qs.toString()}`,
    );
  },
  getCampaignDetail: (id: string) =>
    adminRequest<AdminCampaignDetailDto>(
      `/admin/campaigns/${encodeURIComponent(id)}`,
    ),
  claimCampaignTask: (id: string) =>
    adminRequest<AdminCampaignDetailDto>(
      `/admin/campaigns/${encodeURIComponent(id)}/claim`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    ),
  issueDocumentPreviewToken: (documentId: string) =>
    adminRequest<DocumentPreviewTokenDto>(
      `/admin/documents/${encodeURIComponent(documentId)}/preview-token`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    ),
  fetchWatermarkedPreviewBlob: async (previewUrl: string) => {
    const fullUrl = previewUrl.startsWith('http')
      ? previewUrl
      : `${API_ORIGIN}${previewUrl.startsWith('/') ? '' : '/'}${previewUrl}`;

    const res = await fetch(fullUrl, {
      method: 'GET',
      headers: {
        ...getBearerHeader(),
      },
      credentials: 'include',
      cache: 'no-store',
    });

    if (!res.ok) {
      const payload = (await res.json().catch(() => ({
        code: 'PREVIEW_FAILED',
        message: 'Gagal memuat pratinjau dokumen ber-watermark',
        requestId: 'unknown',
      }))) as ApiErrorResponse;
      if (res.status === 401) {
        storeStaffSessionToken(null);
      }
      throw new AdminApiError(res.status, payload);
    }

    const contentType = res.headers.get('content-type') || 'application/octet-stream';
    const watermarkText = res.headers.get('x-watermark-text') || 'RAHASIA';
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    return { blobUrl, contentType, watermarkText };
  },
  submitVerifierRecommendation: (
    campaignId: string,
    body: VerifierRecommendationInput,
  ) =>
    adminRequest<AdminCampaignDetailDto>(
      `/admin/campaigns/${encodeURIComponent(campaignId)}/recommendation`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  decideCampaign: (campaignId: string, body: AdminCampaignDecisionInput) =>
    adminRequest<AdminCampaignDetailDto>(
      `/admin/campaigns/${encodeURIComponent(campaignId)}/decision`,
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
    ),
  getHealth: () =>
    adminRequest<{
      status: string;
      mediaStorageProvider?: 'cloudinary' | 's3' | 'local';
      paymentProvider?: string;
    }>('/health'),
  uploadCampaignPhoto: async (campaignId: string, file: File) => {
    const csrf = await ensureCsrfToken();
    const qs = new URLSearchParams({ fileName: file.name });
    const res = await fetch(
      `${API_BASE}/admin/campaigns/${encodeURIComponent(campaignId)}/photos?${qs.toString()}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'image/jpeg',
          'X-CSRF-Token': csrf,
          ...getBearerHeader(),
        },
        body: file,
        credentials: 'include',
      },
    );
    const data = (await res.json().catch(() => ({}))) as
      | {
          url: string;
          storageDriver: 'cloudinary' | 's3' | 'local';
          campaign: AdminCampaignDetailDto;
        }
      | ApiErrorResponse;
    if (!res.ok) {
      throw new AdminApiError(res.status, data as ApiErrorResponse);
    }
    return data as {
      url: string;
      storageDriver: 'cloudinary' | 's3' | 'local';
      campaign: AdminCampaignDetailDto;
    };
  },
  deleteCampaignPhoto: (campaignId: string, url: string) =>
    adminRequest<AdminCampaignDetailDto>(
      `/admin/campaigns/${encodeURIComponent(campaignId)}/photos`,
      {
        method: 'DELETE',
        body: JSON.stringify({ url }),
      },
    ),

  // Sprint 3 — A03 Transaksi & Buku Transaksi
  listTransactions: (params: {
    q?: string;
    status?: string;
    method?: string;
    discrepancyOnly?: boolean;
    page?: number;
    limit?: number;
  } = {}) => {
    const qs = new URLSearchParams();
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.status) qs.set('status', params.status);
    if (params.method) qs.set('method', params.method);
    if (params.discrepancyOnly) qs.set('discrepancyOnly', 'true');
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    return adminRequest<PaginatedResponseDto<AdminTransactionItemDto>>(
      `/admin/transactions?${qs.toString()}`,
    );
  },
  getTransactionStreamUrl: () => `${API_BASE}/admin/transactions/stream`,
  recheckTransaction: (id: string) =>
    adminRequest<AdminTransactionItemDto>(
      `/admin/transactions/${encodeURIComponent(id)}/recheck`,
      { method: 'POST', body: JSON.stringify({}) },
    ),
  resolveDiscrepancy: (id: string, body: ResolveDiscrepancyInput) =>
    adminRequest<AdminTransactionItemDto>(
      `/admin/transactions/${encodeURIComponent(id)}/resolve-discrepancy`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  confirmManualQris: (id: string, body: ConfirmManualQrisInput) =>
    adminRequest<AdminTransactionItemDto>(
      `/admin/transactions/${encodeURIComponent(id)}/confirm-qris`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  listLedgerEntries: (params: { q?: string; campaignId?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.campaignId) qs.set('campaignId', params.campaignId);
    if (params.limit) qs.set('limit', String(params.limit));
    return adminRequest<PaginatedResponseDto<LedgerEntryDto>>(
      `/admin/transactions/ledger?${qs.toString()}`,
    );
  },

  // Sprint 4 — A04 Pencairan Manual Dual-Control & Rekonsiliasi Harian
  listPayoutBalances: () =>
    adminRequest<CampaignBalanceBreakdownDto[]>('/admin/payouts/balances'),
  listPayouts: (params: { status?: string; q?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.q?.trim()) qs.set('q', params.q.trim());
    return adminRequest<PaginatedResponseDto<PayoutDto>>(
      `/admin/payouts?${qs.toString()}`,
    );
  },
  createPayout: (body: CreatePayoutInput) =>
    adminRequest<PayoutDto>('/admin/payouts', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  verifyPayoutDestination: (id: string, body: VerifyPayoutDestinationInput) =>
    adminRequest<PayoutDto>(
      `/admin/payouts/${encodeURIComponent(id)}/verify-destination`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  updatePayoutDestination: (id: string, body: UpdatePayoutDestinationInput) =>
    adminRequest<PayoutDto>(
      `/admin/payouts/${encodeURIComponent(id)}/destination`,
      { method: 'PATCH', body: JSON.stringify(body) },
    ),
  approvePayout: (id: string, note?: string) =>
    adminRequest<PayoutDto>(`/admin/payouts/${encodeURIComponent(id)}/approve`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    }),
  rejectPayout: (id: string, reason: string) =>
    adminRequest<PayoutDto>(`/admin/payouts/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  uploadPayoutProof: async (payoutId: string, file: File) => {
    const csrf = await ensureCsrfToken();
    const qs = new URLSearchParams({ fileName: file.name });
    const res = await fetch(
      `${API_BASE}/admin/payouts/${encodeURIComponent(payoutId)}/proof?${qs.toString()}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-CSRF-Token': csrf,
          ...getBearerHeader(),
        },
        body: file,
        credentials: 'include',
      },
    );
    const data = (await res.json().catch(() => ({}))) as
      | { proofDocumentId: string; fileName: string; scanStatus: string }
      | ApiErrorResponse;
    if (!res.ok) {
      throw new AdminApiError(res.status, data as ApiErrorResponse);
    }
    return data as { proofDocumentId: string; fileName: string; scanStatus: string };
  },
  recordPayoutTransfer: (id: string, body: RecordPayoutTransferInput) =>
    adminRequest<PayoutDto>(
      `/admin/payouts/${encodeURIComponent(id)}/record-transfer`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  confirmPayoutBank: (id: string, body: ConfirmPayoutBankInput) =>
    adminRequest<PayoutDto>(`/admin/payouts/${encodeURIComponent(id)}/confirm`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  listReconciliations: () =>
    adminRequest<ReconciliationRunDto[]>('/admin/reconciliation'),
  runDailyReconciliation: (body: RunDailyReconciliationInput) =>
    adminRequest<ReconciliationRunDto>('/admin/reconciliation/run', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  // Sprint 4 — A02a Kasus Penyalahgunaan & Jeda Kampanye
  listAbuseReports: (params: { status?: string; q?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.q?.trim()) qs.set('q', params.q.trim());
    return adminRequest<AbuseReportAdminDto[]>(
      `/admin/abuse-reports?${qs.toString()}`,
    );
  },
  updateAbuseReport: (id: string, body: UpdateAbuseReportInput) =>
    adminRequest<AbuseReportAdminDto>(
      `/admin/abuse-reports/${encodeURIComponent(id)}/update`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  pauseCampaign: (id: string, body: PauseCampaignInput) =>
    adminRequest<{ id: string; status: string; pausedReason: string; pausedAt: string }>(
      `/admin/campaigns/${encodeURIComponent(id)}/pause`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  resumeCampaign: (id: string, body: ResumeCampaignInput) =>
    adminRequest<{ id: string; status: string; resumedAt: string }>(
      `/admin/campaigns/${encodeURIComponent(id)}/resume`,
      { method: 'POST', body: JSON.stringify(body) },
    ),

  // Sprint 4 — A06 Laporan, Grafik Harian & Tinjauan Laporan Penggunaan (U08)
  listUsageReports: (params: { status?: string; campaignId?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.status) qs.set('status', params.status);
    if (params.campaignId) qs.set('campaignId', params.campaignId);
    return adminRequest<UsageReportAdminDto[]>(
      `/admin/usage-reports?${qs.toString()}`,
    );
  },
  reviewUsageReport: (id: string, body: ReviewUsageReportInput) =>
    adminRequest<UsageReportAdminDto>(
      `/admin/usage-reports/${encodeURIComponent(id)}/review`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  getReportsSummary: (params: {
    from?: string;
    to?: string;
    category?: CampaignCategory | '';
  } = {}) => {
    const qs = new URLSearchParams();
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.category) qs.set('category', params.category);
    return adminRequest<ReportsSummaryDto>(
      `/admin/reports/summary?${qs.toString()}`,
    );
  },
  getReportsBreakdown: (params: {
    from?: string;
    to?: string;
    category?: CampaignCategory | '';
    type: 'donations' | 'refunds' | 'fees' | 'payouts';
  }) => {
    const qs = new URLSearchParams({ type: params.type });
    if (params.from) qs.set('from', params.from);
    if (params.to) qs.set('to', params.to);
    if (params.category) qs.set('category', params.category);
    return adminRequest<ReportBreakdownResponseDto>(
      `/admin/reports/breakdown?${qs.toString()}`,
    );
  },

  // Sprint 5 — Kill Switch, Kesiapan Pilot PRD 7.1, KPI & Pending Order Sync
  getSystemControls: () =>
    adminRequest<SystemControlsDto>('/admin/system/controls'),
  updateKillSwitch: (body: UpdateKillSwitchInput) =>
    adminRequest<SystemControlsDto>('/admin/system/controls', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  getLaunchReadiness: () =>
    adminRequest<LaunchReadinessSummaryDto>('/admin/system/readiness'),
  updateReadinessGate: (
    key: ReadinessGateKey,
    body: UpdateReadinessGateInput,
  ) =>
    adminRequest<LaunchReadinessSummaryDto>(
      `/admin/system/readiness/${encodeURIComponent(key)}`,
      { method: 'PUT', body: JSON.stringify(body) },
    ),
  getAnalyticsKpis: () =>
    adminRequest<AnalyticsKpiReportDto>('/admin/analytics/kpis'),
  syncPendingOrders: () =>
    adminRequest<PendingOrderSyncResultDto>(
      '/admin/system/sync-pending-orders',
      { method: 'POST', body: JSON.stringify({}) },
    ),
};
