import { z } from 'zod';
import {
  CAMPAIGN_CATEGORIES,
  CAMPAIGN_DECISION_ACTIONS,
  CAMPAIGN_REVISION_FIELDS,
  CAMPAIGN_UPLOAD_LIMITS,
  DOCUMENT_CHECK_STATUSES,
  DOCUMENT_TYPES,
  DOCUMENT_VISIBILITIES,
  ORGANIZER_TYPES,
  VERIFICATION_RECOMMENDATIONS,
} from '../enums';
import { parseIdrDecimalString } from '../money';
import { idrAmountStringSchema } from './auth';

export const budgetItemSchema = z.object({
  label: z
    .string()
    .trim()
    .min(2, 'Nama pos anggaran minimal 2 karakter')
    .max(120, 'Nama pos anggaran maksimal 120 karakter'),
  amountIdr: idrAmountStringSchema.refine((val) => {
    try {
      return parseIdrDecimalString(val) > 0n;
    } catch {
      return false;
    }
  }, 'Nominal pos anggaran harus lebih dari Rp0'),
});

export function sumBudgetItemsIdr(
  items: ReadonlyArray<{ amountIdr: string }>,
): bigint {
  return items.reduce(
    (acc, item) => acc + parseIdrDecimalString(item.amountIdr),
    0n,
  );
}

export function validateBudgetMatchesTarget(
  targetIdr: string,
  items: ReadonlyArray<{ amountIdr: string }>,
): {
  valid: boolean;
  totalBudgetIdr: bigint;
  targetBigInt: bigint;
  diffIdr: bigint;
} {
  const targetBigInt = parseIdrDecimalString(targetIdr);
  const totalBudgetIdr = sumBudgetItemsIdr(items);
  const diffIdr = targetBigInt - totalBudgetIdr;
  return {
    valid: targetBigInt > 0n && items.length > 0 && diffIdr === 0n,
    totalBudgetIdr,
    targetBigInt,
    diffIdr,
  };
}

export const createCampaignDraftSchema = z.object({
  title: z.string().trim().max(160).optional(),
  category: z.enum(CAMPAIGN_CATEGORIES).optional(),
  organizerType: z.enum(ORGANIZER_TYPES).optional(),
  privacyNoticeAcknowledged: z.boolean().optional(),
});

export const updateCampaignDraftSchema = z.object({
  title: z.string().trim().max(160).optional(),
  category: z.enum(CAMPAIGN_CATEGORIES).optional(),
  organizerType: z.enum(ORGANIZER_TYPES).optional(),
  purpose: z.string().trim().max(500).optional(),
  generalLocation: z.string().trim().max(120).optional(),
  beneficiaryRelation: z.string().trim().max(120).optional(),
  maskedBeneficiaryLabel: z.string().trim().max(120).optional(),
  story: z.string().trim().max(10000).optional(),
  targetIdr: idrAmountStringSchema.optional(),
  endsAt: z
    .string()
    .datetime({ message: 'Format tanggal berakhir harus ISO-8601 yang valid' })
    .nullable()
    .optional(),
  budgetItems: z.array(budgetItemSchema).max(30).optional(),
  privacyNoticeAcknowledged: z.boolean().optional(),
  truthDeclarationAccepted: z.boolean().optional(),
});

export const submitCampaignSchema = z.object({
  truthDeclarationAccepted: z.literal(true, {
    errorMap: () => ({
      message:
        'Anda wajib menyetujui pernyataan kebenaran data sebelum mengirim pengajuan',
    }),
  }),
});

export const startCampaignRevisionSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

const MIME_TO_EXTENSIONS: Record<string, readonly string[]> = {
  'application/pdf': ['.pdf'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
};

export const requestDocumentUploadUrlSchema = z
  .object({
    campaignId: z.string().trim().min(1, 'ID kampanye wajib diisi'),
    visibility: z.enum(DOCUMENT_VISIBILITIES).default('PRIVATE'),
    docType: z.enum(DOCUMENT_TYPES).optional(),
    fileName: z
      .string()
      .trim()
      .min(3, 'Nama berkas tidak valid')
      .max(200, 'Nama berkas terlalu panjang'),
    mimeType: z.enum(CAMPAIGN_UPLOAD_LIMITS.ALLOWED_MIME_TYPES),
    sizeBytes: z
      .number()
      .int('Ukuran berkas harus bilangan bulat')
      .min(1, 'Berkas tidak boleh kosong')
      .max(
        CAMPAIGN_UPLOAD_LIMITS.MAX_FILE_SIZE_BYTES,
        'Ukuran berkas maksimal 5 MB',
      ),
  })
  .superRefine((data, ctx) => {
    const lowerName = data.fileName.toLowerCase();
    const expectedExts = MIME_TO_EXTENSIONS[data.mimeType] || [];
    const extMatches = expectedExts.some((ext) => lowerName.endsWith(ext));
    if (!extMatches) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fileName'],
        message: `Ekstensi berkas harus sesuai dengan tipe ${data.mimeType} (${expectedExts.join(', ')})`,
      });
    }

    if (data.visibility === 'PRIVATE' && !data.docType) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['docType'],
        message: 'Jenis berkas wajib dipilih untuk dokumen verifikasi privat',
      });
    }

    if (
      data.visibility === 'PUBLIC_PHOTO' &&
      data.mimeType === 'application/pdf'
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['mimeType'],
        message: 'Foto publik hanya menerima format JPEG atau PNG',
      });
    }
  });

export const documentCheckInputSchema = z.object({
  documentId: z.string().trim().min(1, 'ID berkas wajib diisi'),
  docType: z.enum(DOCUMENT_TYPES),
  status: z.enum(DOCUMENT_CHECK_STATUSES),
  issuerConfirmationSource: z.string().trim().max(300).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

export const fieldNoteInputSchema = z.object({
  field: z.enum(CAMPAIGN_REVISION_FIELDS),
  status: z.enum(['VALID', 'NEEDS_REVISION']),
  note: z.string().trim().max(500).nullable().optional(),
});

export const verifierRecommendationSchema = z
  .object({
    version: z.number().int().min(1),
    recommendation: z.enum(VERIFICATION_RECOMMENDATIONS),
    checks: z
      .array(documentCheckInputSchema)
      .min(1, 'Hasil pemeriksaan per berkas wajib diisi'),
    fieldNotes: z.array(fieldNoteInputSchema).optional().default([]),
    publicNote: z.string().trim().max(1500).nullable().optional(),
    internalNote: z.string().trim().max(2000).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    for (let i = 0; i < data.checks.length; i += 1) {
      const check = data.checks[i];
      if (
        (check.status === 'NEEDS_REVISION' || check.status === 'REJECTED') &&
        (!check.note || check.note.trim().length < 5)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['checks', i, 'note'],
          message:
            'Catatan berkas wajib diisi (minimal 5 karakter) bila status Perlu Revisi atau Ditolak',
        });
      }
      if (
        check.docType === 'OFFICIAL_LETTER' &&
        check.status === 'VALID' &&
        (!check.issuerConfirmationSource ||
          check.issuerConfirmationSource.trim().length < 5)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['checks', i, 'issuerConfirmationSource'],
          message:
            'Sumber konfirmasi penerbit surat resmi wajib dicatat (minimal 5 karakter) sebelum menandai Valid',
        });
      }
    }
  });

export const adminCampaignDecisionSchema = z
  .object({
    version: z.number().int().min(1),
    action: z.enum(CAMPAIGN_DECISION_ACTIONS),
    publicNote: z.string().trim().max(1500).nullable().optional(),
    internalNote: z.string().trim().max(2000).nullable().optional(),
    checks: z.array(documentCheckInputSchema).optional(),
    fieldNotes: z.array(fieldNoteInputSchema).optional(),
    verificationScope: z.string().trim().max(300).optional(),
    appealChannel: z.string().trim().max(200).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      (data.action === 'NEEDS_REVISION' || data.action === 'REJECT') &&
      (!data.publicNote || data.publicNote.trim().length < 10)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['publicNote'],
        message:
          'Alasan publik wajib diisi (minimal 10 karakter) untuk permintaan revisi atau penolakan',
      });
    }
  });

export type BudgetItemInput = z.infer<typeof budgetItemSchema>;
export type CreateCampaignDraftInput = z.infer<typeof createCampaignDraftSchema>;
export type UpdateCampaignDraftInput = z.infer<typeof updateCampaignDraftSchema>;
export type SubmitCampaignInput = z.infer<typeof submitCampaignSchema>;
export type StartCampaignRevisionInput = z.infer<
  typeof startCampaignRevisionSchema
>;
export type RequestDocumentUploadUrlInput = z.infer<
  typeof requestDocumentUploadUrlSchema
>;
export type DocumentCheckInput = z.infer<typeof documentCheckInputSchema>;
export type FieldNoteInput = z.infer<typeof fieldNoteInputSchema>;
export type VerifierRecommendationInput = z.infer<
  typeof verifierRecommendationSchema
>;
export type AdminCampaignDecisionInput = z.infer<
  typeof adminCampaignDecisionSchema
>;
