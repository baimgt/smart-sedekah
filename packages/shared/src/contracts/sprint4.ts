import type {
  AbuseReportReason,
  CampaignCategory,
  CampaignStatus,
  PayoutStatus,
  ReconciliationStatus,
  ReportStatus,
  SupportedBank,
} from '../enums';

// ---------- A04 Pencairan Manual Dual-Control ----------

export interface CampaignBalanceBreakdownDto {
  campaignId: string;
  campaignTitle: string;
  campaignStatus: CampaignStatus;
  collectedPrincipalIdr: string;
  reconciledPrincipalIdr: string;
  unreconciledPrincipalIdr: string;
  refundsIdr: string;
  actualFeesIdr: string;
  completedPayoutsIdr: string;
  reservedHoldsIdr: string;
  availableBalanceIdr: string;
  approvedUsageIdr: string;
  payoutFrozen: boolean;
  payoutFreezeReason: string | null;
  pausedReason: string | null;
}

export interface PayoutDto {
  id: string;
  campaignId: string;
  campaignTitle: string;
  amountIdr: string;
  bankName: SupportedBank;
  maskedDestination: string;
  recipientLabelMasked: string;
  mandateNote: string;
  destinationVerifiedAt: string | null;
  destinationVerifiedByStaffId: string | null;
  destinationVerificationSource: string | null;
  createdByStaffId: string;
  createdByStaffName?: string;
  approvedByStaffId: string | null;
  approvedByStaffName?: string | null;
  approvedAt: string | null;
  status: PayoutStatus;
  bankReference: string | null;
  proofDocumentId: string | null;
  proofFileName: string | null;
  transferredAt: string | null;
  reconciledAt: string | null;
  rejectionReason: string | null;
  bankCheckNote: string | null;
  createdAt: string;
  updatedAt: string;
}

// ---------- U08 Transparansi & Laporan Penggunaan ----------

export interface UsageReportMediaDto {
  documentId: string;
  fileName: string;
  visibility: 'PRIVATE' | 'PUBLIC_PHOTO';
  scanStatus: 'PENDING' | 'CLEAN' | 'INFECTED' | 'FAILED';
  publicUrl: string | null;
}

export interface UsageReportOwnerDto {
  id: string;
  campaignId: string;
  campaignTitle?: string;
  spentAt: string;
  amountIdr: string;
  summary: string;
  publicSummary: string | null;
  status: ReportStatus;
  publicApproved: boolean;
  reviewNote: string | null;
  reviewedAt: string | null;
  proofs: UsageReportMediaDto[];
  createdAt: string;
  updatedAt: string;
}

export interface UsageReportAdminDto extends UsageReportOwnerDto {
  ownerId: string;
  ownerDisplayName: string;
  ownerEmail: string;
  campaignPaidOutIdr: string;
  campaignApprovedUsageIdr: string;
  remainingReportableIdr: string;
  reviewedByStaffId: string | null;
}

export interface PublicDisbursementItemDto {
  id: string;
  disbursedAt: string;
  amountIdr: string;
  recipientLabelMasked: string;
}

export interface PublicUsageReportItemDto {
  id: string;
  spentAt: string;
  amountIdr: string;
  publicSummary: string;
  publicMediaUrls: string[];
  approvedAt: string;
}

/**
 * Kontrak publik transparansi (PRD U08 & 6.3):
 * Tidak pernah memuat nomor rekening, referensi bank, KTP, atau bukti privat.
 */
export interface CampaignTransparencyDto {
  campaignId: string;
  slug: string;
  title: string;
  raisedIdr: string;
  paidOutIdr: string;
  approvedUsageIdr: string;
  disbursements: PublicDisbursementItemDto[];
  usageReports: PublicUsageReportItemDto[];
}

// ---------- A02a Laporan Dugaan Penyalahgunaan ----------

export interface AbuseReportSubmitResponseDto {
  caseId: string;
  campaignId: string;
  status: ReportStatus;
  message: string;
  createdAt: string;
}

export interface AbuseReportAdminDto {
  id: string;
  caseId: string;
  campaignId: string;
  campaignTitle: string;
  campaignStatus: CampaignStatus;
  reasonCategory: AbuseReportReason;
  summary: string;
  reporterId: string | null;
  reporterContactMasked: string | null;
  status: ReportStatus;
  assignedStaffId: string | null;
  followUpNote: string | null;
  createdAt: string;
  updatedAt: string;
}

// ---------- A06 Laporan, Grafik Harian & Rekonsiliasi Harian ----------

export interface DailyReportPointDto {
  date: string;
  donationsIdr: string;
  feesIdr: string;
  refundsIdr: string;
  disbursedIdr: string;
  transactionCount: number;
}

export interface ReportsSummaryDto {
  from: string;
  to: string;
  category: CampaignCategory | null;
  cards: {
    totalDonationsIdr: string;
    donationCount: number;
    activeCampaignCount: number;
    totalFeesIdr: string;
    totalRefundsIdr: string;
    totalDisbursedIdr: string;
    totalReservedHoldsIdr: string;
  };
  dailySeries: DailyReportPointDto[];
  lastSyncedAt: string;
  syncStatus: 'OK' | 'WARNING';
  syncWarning: string | null;
}

export interface ReportBreakdownItemDto {
  id: string;
  type: 'donations' | 'refunds' | 'fees' | 'payouts';
  date: string;
  campaignId: string;
  campaignTitle: string;
  category: CampaignCategory;
  reference: string;
  amountIdr: string;
  detail: string;
}

export interface ReportBreakdownResponseDto {
  from: string;
  to: string;
  category: CampaignCategory | null;
  type: 'donations' | 'refunds' | 'fees' | 'payouts';
  totalIdr: string;
  items: ReportBreakdownItemDto[];
}

export interface ReconciliationItemDto {
  source: 'DONATION' | 'PAYOUT';
  referenceId: string;
  campaignId: string;
  expectedIdr: string;
  actualIdr: string | null;
  feeIdr: string;
  status: ReconciliationStatus;
  reason: string;
  overdueOneBusinessDay: boolean;
}

export interface ReconciliationRunDto {
  id: string;
  periodDate: string;
  runByStaffId: string;
  matchedDonationsCount: number;
  matchedPayoutsCount: number;
  timingDifferencesCount: number;
  valueDiscrepanciesCount: number;
  overdueDiscrepanciesCount: number;
  totalMatchedDonationsIdr: string;
  totalFeesRecordedIdr: string;
  totalMatchedPayoutsIdr: string;
  items: ReconciliationItemDto[];
  note: string | null;
  createdAt: string;
}
