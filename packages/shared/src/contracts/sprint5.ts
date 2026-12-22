import type {
  AnalyticsPlatform,
  ReadinessGateKey,
  ReadinessGateStatus,
} from '../schemas/sprint5';

export interface KillSwitchStateDto {
  paused: boolean;
  reason: string | null;
  updatedByStaffId: string | null;
  updatedAt: string | null;
}

export interface SystemControlsDto {
  ordersPaused: KillSwitchStateDto;
  publicationsPaused: KillSwitchStateDto;
  payoutsPaused: KillSwitchStateDto;
  webhooksAlwaysActive: true;
}

export interface PublicSystemStatusDto {
  status: 'ok' | 'degraded';
  database: 'connected' | 'disconnected';
  ordersPaused: boolean;
  ordersPausedReason: string | null;
  paymentProvider?: 'midtrans' | 'shopeepay_gateway';
  mediaStorageProvider?: 'cloudinary' | 's3' | 'local';
  timestamp: string;
}

export interface LaunchReadinessGateDto {
  key: ReadinessGateKey;
  title: string;
  description: string;
  status: ReadinessGateStatus;
  ownerName: string | null;
  evidenceRef: string | null;
  notes: string | null;
  decidedByStaffId: string | null;
  decidedAt: string | null;
}

export interface LaunchReadinessSummaryDto {
  readyForPublicFunds: boolean;
  approvedCount: number;
  totalCount: number;
  gates: LaunchReadinessGateDto[];
}

export interface KpiMetricDto {
  key: string;
  label: string;
  target: string;
  owner: string;
  value: number | null;
  unit: 'percent' | 'seconds' | 'cases';
  sampleSize: number;
  numerator: number;
  denominator: number;
  meetsTarget: boolean | null;
}

export interface AnalyticsKpiReportDto {
  generatedAt: string;
  byPlatform: Array<{
    platform: AnalyticsPlatform;
    eventCount: number;
  }>;
  kpis: KpiMetricDto[];
}

export interface PendingOrderSyncResultDto {
  checkedCount: number;
  settledCount: number;
  expiredCount: number;
  underReviewCount: number;
  syncedAt: string;
}
