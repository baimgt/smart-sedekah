import type {
  DonationStatus,
  LedgerDirection,
  LedgerEntryType,
} from '../enums';

export interface DonationCorrectionDto {
  type: 'REFUND' | 'PARTIAL_REFUND' | 'REVERSAL' | 'SETTLEMENT_DENIED';
  amountIdr: string;
  reason: string;
  refId: string | null;
  recordedAt: string;
}

export type DonationPaymentProvider = 'MIDTRANS' | 'SHOPEEPAY_GATEWAY';

export interface DonationDetailDto {
  id: string;
  orderId: string;
  transactionId: string | null;
  paymentProvider?: DonationPaymentProvider;
  campaignId: string;
  campaignSlug: string | null;
  campaignTitle: string;
  amountIdr: string;
  feeIdr: string;
  uniqueCodeIdr?: string;
  grossIdr: string;
  refundedIdr: string;
  netPrincipalIdr: string;
  anonymous: boolean;
  message: string | null;
  method: string | null;
  status: DonationStatus;
  checkoutUrl: string | null;
  snapToken: string | null;
  qrisPayload?: string | null;
  qrisDataUrl?: string | null;
  qrisImageUrl?: string | null;
  paymentExpiresAt: string | null;
  receiptNumber: string | null;
  receiptAvailable: boolean;
  settledAt: string | null;
  lastSyncedAt: string | null;
  discrepancyFlag: boolean;
  discrepancyReason: string | null;
  latePaymentFlag: boolean;
  corrections: DonationCorrectionDto[];
  createdAt: string;
  updatedAt: string;
}

export interface DonationReceiptDto {
  receiptNumber: string;
  donationId: string;
  orderId: string;
  transactionId: string | null;
  campaignId: string;
  campaignTitle: string;
  organizerDisplayName: string;
  donorDisplayName: string;
  anonymous: boolean;
  amountIdr: string;
  feeIdr: string;
  grossIdr: string;
  refundedIdr: string;
  netPrincipalIdr: string;
  method: string | null;
  status: DonationStatus;
  settledAt: string;
  issuedAt: string;
  corrections: DonationCorrectionDto[];
}

/**
 * Tampilan pesan/doa donasi untuk Penggalang (PRD 3.1 & U03):
 * Saat anonymous === true, nama dan kontak donatur disembunyikan termasuk di respons API.
 */
export interface CampaignerDonationMessageDto {
  id: string;
  orderId: string;
  donorDisplayName: string;
  anonymous: boolean;
  amountIdr: string;
  message: string | null;
  status: DonationStatus;
  settledAt: string | null;
  createdAt: string;
}

export interface AdminTransactionItemDto {
  id: string;
  orderId: string;
  transactionId: string | null;
  paymentProvider?: DonationPaymentProvider;
  campaignId: string;
  campaignTitle: string;
  donorId: string;
  donorDisplayName: string;
  donorEmail: string;
  anonymous: boolean;
  amountIdr: string;
  feeIdr: string;
  grossIdr: string;
  refundedIdr: string;
  method: string | null;
  status: DonationStatus;
  settledAt: string | null;
  lastSyncedAt: string | null;
  discrepancyFlag: boolean;
  discrepancyReason: string | null;
  discrepancyResolvedAt: string | null;
  discrepancyResolutionNote: string | null;
  payoutHoldFlag: boolean;
  latePaymentFlag: boolean;
  corrections: DonationCorrectionDto[];
  createdAt: string;
  updatedAt: string;
}

export interface LedgerEntryDto {
  id: string;
  campaignId: string;
  sourceKey: string;
  entryType: LedgerEntryType;
  direction: LedgerDirection;
  amountIdr: string;
  refId: string | null;
  createdAt: string;
}
