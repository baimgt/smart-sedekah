import type {
  CampaignCategory,
  CampaignRevisionField,
  CampaignStatus,
  DocumentCheckStatus,
  DocumentScanStatus,
  DocumentType,
  DocumentUploadStatus,
  DocumentVisibility,
  NotificationType,
  OrganizerType,
  VerificationRecommendation,
} from '../enums';
import type { StaffRole } from '../roles';

export interface BudgetItemDto {
  label: string;
  amountIdr: string;
}

export interface DocumentAssetDto {
  id: string;
  campaignId: string;
  version: number;
  visibility: DocumentVisibility;
  docType: DocumentType | null;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  checksumSha256: string | null;
  uploadStatus: DocumentUploadStatus;
  scanStatus: DocumentScanStatus;
  scanError: string | null;
  uploadedAt: string | null;
  scannedAt: string | null;
  retentionUntil: string;
  publicUrl?: string | null;
}

export interface DocumentUploadTicketDto {
  documentId: string;
  uploadUrl: string;
  method: 'PUT';
  expiresAt: string;
  maxBytes: number;
  mimeType: string;
}

export interface DocumentCheckResultDto {
  documentId: string;
  docType: DocumentType;
  status: DocumentCheckStatus;
  issuerConfirmationSource: string | null;
  note: string | null;
}

export interface FieldNoteResultDto {
  field: CampaignRevisionField;
  status: 'VALID' | 'NEEDS_REVISION';
  note: string | null;
}

export interface VerificationLogPublicDto {
  id: string;
  version: number;
  action: string;
  fromStatus: CampaignStatus;
  toStatus: CampaignStatus;
  checks: Array<{
    documentId: string;
    docType: DocumentType;
    status: DocumentCheckStatus;
    note: string | null;
  }>;
  fieldNotes: FieldNoteResultDto[];
  publicNote: string | null;
  createdAt: string;
}

export interface VerificationLogStaffDto extends VerificationLogPublicDto {
  actorId: string;
  actorDisplayName?: string;
  role: StaffRole | 'CAMPAIGNER';
  recommendation: VerificationRecommendation | null;
  verificationScope: string | null;
  checks: DocumentCheckResultDto[];
  internalNote: string | null;
  requestId: string;
}

export interface CampaignVersionContentDto {
  id: string;
  version: number;
  title: string;
  category: CampaignCategory;
  organizerType: OrganizerType;
  purpose: string;
  generalLocation: string;
  beneficiaryRelation: string;
  maskedBeneficiaryLabel: string;
  story: string;
  targetIdr: string;
  endsAt: string | null;
  budgetItems: BudgetItemDto[];
  documents: DocumentAssetDto[];
  publicPhotos: Array<{
    documentId: string;
    fileName: string;
    publicUrl: string;
    scanStatus: DocumentScanStatus;
  }>;
  privacyNoticeAcknowledgedAt: string | null;
  truthDeclarationAccepted: boolean;
  lockedAt: string | null;
  submittedAt: string | null;
  verifiedAt: string | null;
  verificationScope: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignSummaryDto {
  id: string;
  slug: string;
  submissionNumber: string | null;
  title: string;
  category: CampaignCategory;
  targetIdr: string;
  raisedIdr: string;
  paidOutIdr: string;
  endsAt: string | null;
  status: CampaignStatus;
  version: number;
  submittedAt: string | null;
  approvedAt: string | null;
  lastDecisionAt: string | null;
  lastPublicNote: string | null;
  updatedAt: string;
}

export interface CampaignOwnerDetailDto extends CampaignSummaryDto {
  appealChannel: string | null;
  verificationScope: string | null;
  currentVersion: CampaignVersionContentDto;
  versionHistory: Array<{
    id: string;
    version: number;
    title: string;
    targetIdr: string;
    submittedAt: string | null;
    lockedAt: string | null;
    documentCount: number;
  }>;
  verificationLogs: VerificationLogPublicDto[];
}

/**
 * Kontrak publik kampanye — STRICT WHITELIST (PRD 4.1, 6.2, 7):
 * Tidak pernah memuat KTP, surat resmi, documentIds, objectKey, email penggalang, atau internalNote.
 */
export interface CampaignPublicDto {
  id: string;
  slug: string;
  title: string;
  category: CampaignCategory;
  organizerType: OrganizerType;
  organizerDisplayName: string;
  purpose: string;
  generalLocation: string;
  beneficiaryRelation: string;
  maskedBeneficiaryLabel: string;
  story: string;
  targetIdr: string;
  raisedIdr: string;
  paidOutIdr: string;
  progressPercent: number;
  progressBarPercent: number;
  endsAt: string;
  budgetItems: BudgetItemDto[];
  publicPhotos: Array<{
    url: string;
  }>;
  verifiedAt: string | null;
  verificationScope: string | null;
  version: number;
}

export interface PublicCampaignListResponseDto {
  items: CampaignPublicDto[];
  nextCursor: string | null;
  total: number;
}

export interface AdminCampaignQueueItemDto {
  id: string;
  slug: string;
  submissionNumber: string | null;
  title: string;
  category: CampaignCategory;
  targetIdr: string;
  endsAt: string | null;
  status: CampaignStatus;
  version: number;
  ownerId: string;
  ownerDisplayName: string;
  ownerEmail: string;
  assignedVerifierId: string | null;
  assignedVerifierName: string | null;
  assignedAt: string | null;
  submittedAt: string | null;
  ageHours: number;
  latestRecommendation: VerificationRecommendation | null;
  latestRecommendationVersion: number | null;
  lastDecisionAt: string | null;
  updatedAt: string;
}

export interface AdminCampaignDetailDto extends AdminCampaignQueueItemDto {
  verificationScope: string | null;
  appealChannel: string | null;
  publicVersionId: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  versions: CampaignVersionContentDto[];
  verificationLogs: VerificationLogStaffDto[];
}

export interface DocumentPreviewTokenDto {
  documentId: string;
  previewUrl: string;
  expiresAt: string;
  ttlSeconds: number;
  mimeType: string;
  watermarkText: string;
}

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  campaignId: string | null;
  donationId?: string | null;
  campaignVersion: number | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationListResponseDto {
  items: NotificationDto[];
  unreadCount: number;
}
