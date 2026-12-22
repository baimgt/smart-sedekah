export const ACCOUNT_STATUSES = ['ACTIVE', 'SUSPENDED'] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const CAMPAIGN_CATEGORIES = [
  'KESEHATAN',
  'PENDIDIKAN',
  'BENCANA',
  'SOSIAL',
  'INFRASTRUKTUR',
  'LAINNYA',
] as const;
export type CampaignCategory = (typeof CAMPAIGN_CATEGORIES)[number];

export const CAMPAIGN_STATUSES = [
  'DRAFT',
  'PENDING_VERIFICATION',
  'NEEDS_REVISION',
  'REJECTED',
  'ACTIVE',
  'PAUSED',
  'CLOSED',
] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const ORGANIZER_TYPES = [
  'INDIVIDUAL',
  'COMMUNITY',
  'ORGANIZATION',
] as const;
export type OrganizerType = (typeof ORGANIZER_TYPES)[number];

export const DOCUMENT_TYPES = [
  'KTP',
  'OFFICIAL_LETTER',
  'PROPOSAL',
  'DOCUMENTATION',
] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_VISIBILITIES = ['PRIVATE', 'PUBLIC_PHOTO'] as const;
export type DocumentVisibility = (typeof DOCUMENT_VISIBILITIES)[number];

export const DOCUMENT_UPLOAD_STATUSES = [
  'PRESIGNED',
  'UPLOADED',
  'FAILED',
] as const;
export type DocumentUploadStatus = (typeof DOCUMENT_UPLOAD_STATUSES)[number];

export const DOCUMENT_SCAN_STATUSES = [
  'PENDING',
  'CLEAN',
  'INFECTED',
  'FAILED',
] as const;
export type DocumentScanStatus = (typeof DOCUMENT_SCAN_STATUSES)[number];

export const DOCUMENT_CHECK_STATUSES = [
  'VALID',
  'NEEDS_REVISION',
  'REJECTED',
] as const;
export type DocumentCheckStatus = (typeof DOCUMENT_CHECK_STATUSES)[number];

export const VERIFICATION_RECOMMENDATIONS = [
  'APPROVE',
  'NEEDS_REVISION',
  'REJECT',
] as const;
export type VerificationRecommendation =
  (typeof VERIFICATION_RECOMMENDATIONS)[number];

export const CAMPAIGN_DECISION_ACTIONS = [
  'APPROVE',
  'NEEDS_REVISION',
  'REJECT',
] as const;
export type CampaignDecisionAction = (typeof CAMPAIGN_DECISION_ACTIONS)[number];

export const CAMPAIGN_REVISION_FIELDS = [
  'title',
  'category',
  'organizerType',
  'purpose',
  'generalLocation',
  'beneficiaryRelation',
  'maskedBeneficiaryLabel',
  'story',
  'targetIdr',
  'endsAt',
  'budgetItems',
  'publicPhotos',
] as const;
export type CampaignRevisionField = (typeof CAMPAIGN_REVISION_FIELDS)[number];

export const NOTIFICATION_TYPES = [
  'CAMPAIGN_SUBMITTED',
  'CAMPAIGN_NEEDS_REVISION',
  'CAMPAIGN_REJECTED',
  'CAMPAIGN_APPROVED',
  'CAMPAIGN_PAUSED_REVERIFY',
  'CAMPAIGN_PAUSED_REPORT',
  'CAMPAIGN_RESUMED',
  'DONATION_SETTLED',
  'DONATION_REFUNDED',
  'DONATION_UNDER_REVIEW',
  'PAYOUT_PAID',
  'USAGE_REPORT_APPROVED',
  'USAGE_REPORT_REJECTED',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const REPORT_STATUSES = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'APPROVED',
  'REJECTED',
  'RESOLVED',
] as const;
export type ReportStatus = (typeof REPORT_STATUSES)[number];

export const ABUSE_REPORT_REASONS = [
  'PENYALAHGUNAAN_DANA',
  'DATA_PALSU',
  'PENGGALANG_TIDAK_BERWENANG',
  'PELANGGARAN_PRIVASI',
  'LAINNYA',
] as const;
export type AbuseReportReason = (typeof ABUSE_REPORT_REASONS)[number];

export const SUPPORTED_BANKS = [
  'BCA',
  'BRI',
  'BNI',
  'MANDIRI',
  'BSI',
  'PERMATA',
  'CIMB',
  'LAINNYA',
] as const;
export type SupportedBank = (typeof SUPPORTED_BANKS)[number];

export const PAYOUT_CONFIRM_OUTCOMES = [
  'PAID',
  'FAILED',
  'UNCERTAIN',
] as const;
export type PayoutConfirmOutcome = (typeof PAYOUT_CONFIRM_OUTCOMES)[number];

export const RECONCILIATION_STATUSES = [
  'MATCHED',
  'TIMING_DIFFERENCE',
  'VALUE_DISCREPANCY',
] as const;
export type ReconciliationStatus = (typeof RECONCILIATION_STATUSES)[number];

export const PAYMENT_METHODS = [
  'qris',
  'gopay',
  'shopeepay',
  'bca_va',
  'bni_va',
  'bri_va',
  'permata_va',
  'echannel',
  'other',
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const DONATION_LIMITS = {
  MIN_AMOUNT_IDR: 1n,
  MAX_AMOUNT_IDR: 500_000_000n,
  DONOR_FEE_IDR: 0n,
  SESSION_TTL_SECONDS: 24 * 60 * 60,
  MAX_MESSAGE_LENGTH: 250,
} as const;

export const CAMPAIGN_UPLOAD_LIMITS = {
  MAX_FILE_SIZE_BYTES: 5 * 1024 * 1024,
  MAX_FILES_PER_VERSION: 10,
  MAX_PUBLIC_PHOTOS_PER_VERSION: 5,
  UPLOAD_URL_TTL_SECONDS: 300,
  PREVIEW_TOKEN_TTL_SECONDS: 60,
  ALLOWED_MIME_TYPES: [
    'application/pdf',
    'image/jpeg',
    'image/png',
  ] as const,
  ALLOWED_PUBLIC_PHOTO_MIME_TYPES: ['image/jpeg', 'image/png'] as const,
  MANDATORY_DOC_TYPES: [
    'KTP',
    'OFFICIAL_LETTER',
    'PROPOSAL',
    'DOCUMENTATION',
  ] as const,
} as const;

export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  KTP: 'KTP Penggalang',
  OFFICIAL_LETTER: 'Surat Resmi (RT/RW, Kelurahan, atau Lembaga)',
  PROPOSAL: 'Proposal Singkat & Rincian Biaya',
  DOCUMENTATION: 'Dokumentasi Kebutuhan & Izin Publikasi Media',
};

export const CAMPAIGN_REVISION_FIELD_LABELS: Record<
  CampaignRevisionField,
  string
> = {
  title: 'Judul Kampanye',
  category: 'Kategori',
  organizerType: 'Jenis Penyelenggara',
  purpose: 'Tujuan Penggalangan',
  generalLocation: 'Lokasi Umum',
  beneficiaryRelation: 'Hubungan dengan Penerima',
  maskedBeneficiaryLabel: 'Label Penerima (Tersamarkan)',
  story: 'Cerita & Rencana Penggunaan',
  targetIdr: 'Target Dana (Rp)',
  endsAt: 'Tanggal Berakhir',
  budgetItems: 'Rincian Anggaran',
  publicPhotos: 'Foto Publik Kampanye',
};

export const PRIVACY_DISCLOSURE_COPY = {
  title: 'Pemberitahuan Privasi & Perlindungan Dokumen (UU PDP)',
  purpose:
    'Dokumen KTP, surat resmi, proposal, dan dokumentasi dikumpulkan khusus untuk memverifikasi identitas penggalang, keabsahan kebutuhan bantuan, dan kelayakan publikasi kampanye.',
  accessControl:
    'Berkas sensitif disimpan terenkripsi di penyimpanan privat dan hanya dapat dibuka oleh Verifikator yang ditugaskan serta Admin berizin melalui pratinjau ber-watermark berumur maksimal 60 detik yang tercatat dalam log audit. KTP dan surat resmi tidak pernah ditampilkan di halaman publik.',
  retention:
    'Dokumen disimpan selama masa aktif kampanye dan retensi audit operasional/hukum sesuai kebijakan Smart Sedekah, lalu dihapus secara terjadwal kecuali terdapat sengketa aktif.',
  helpChannel:
    'Untuk permintaan akses, koreksi, penghapusan data, atau keberatan keputusan, hubungi bantuan@smartsedekah.local atau kanal keberatan keberatan@smartsedekah.local.',
} as const;

export const DEFAULT_VERIFICATION_SCOPE =
  'Pemeriksaan identitas penggalang, surat resmi & konfirmasi penerbit, proposal anggaran, serta dokumentasi kebutuhan';

export const DEFAULT_APPEAL_CHANNEL =
  'keberatan@smartsedekah.local (sertakan nomor pengajuan & ID kampanye)';

export const DONATION_STATUSES = [
  'PENDING',
  'SETTLEMENT',
  'EXPIRE',
  'CANCEL',
  'DENY',
  'FAILURE',
  'REFUND',
  'PARTIAL_REFUND',
  'REVERSAL',
  'UNDER_REVIEW',
] as const;
export type DonationStatus = (typeof DONATION_STATUSES)[number];

export const LEDGER_ENTRY_TYPES = [
  'CREDIT_DONATION',
  'DEBIT_REFUND',
  'DEBIT_FEE',
  'HOLD_PAYOUT',
  'RELEASE_HOLD',
  'DEBIT_PAYOUT',
] as const;
export type LedgerEntryType = (typeof LEDGER_ENTRY_TYPES)[number];

export const LEDGER_DIRECTIONS = ['CREDIT', 'DEBIT'] as const;
export type LedgerDirection = (typeof LEDGER_DIRECTIONS)[number];

export const PAYOUT_STATUSES = [
  'PENDING_APPROVAL',
  'APPROVED',
  'PROCESSING',
  'PAID',
  'FAILED',
  'REJECTED',
] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export const REPORT_TYPES = ['USAGE_REPORT', 'ABUSE_REPORT'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const ROLE_CHANGE_REQUEST_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
] as const;
export type RoleChangeRequestStatus =
  (typeof ROLE_CHANGE_REQUEST_STATUSES)[number];

export const AUDIT_OUTCOMES = ['SUCCESS', 'DENIED', 'ERROR'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

export const AUTH_TOKEN_PURPOSES = [
  'EMAIL_VERIFY',
  'PASSWORD_RESET',
  'REFRESH',
] as const;
export type AuthTokenPurpose = (typeof AUTH_TOKEN_PURPOSES)[number];
