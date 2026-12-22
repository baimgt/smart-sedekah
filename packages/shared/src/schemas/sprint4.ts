import { z } from 'zod';
import {
  ABUSE_REPORT_REASONS,
  CAMPAIGN_CATEGORIES,
  PAYOUT_CONFIRM_OUTCOMES,
  SUPPORTED_BANKS,
} from '../enums';
import { parseIdrDecimalString } from '../money';
import { idrAmountStringSchema } from './auth';

const positiveIdrSchema = idrAmountStringSchema.refine((val) => {
  try {
    return parseIdrDecimalString(val) > 0n;
  } catch {
    return false;
  }
}, 'Nominal rupiah harus lebih dari Rp0');

const nonNegativeIdrSchema = idrAmountStringSchema.refine((val) => {
  try {
    return parseIdrDecimalString(val) >= 0n;
  } catch {
    return false;
  }
}, 'Nominal rupiah harus bilangan bulat non-negatif');

// ---------- A04 Pencairan Manual Dual-Control ----------

export const createPayoutSchema = z.object({
  campaignId: z.string().trim().min(1, 'ID kampanye wajib diisi'),
  amountIdr: positiveIdrSchema,
  bankName: z.enum(SUPPORTED_BANKS),
  accountNumber: z
    .string()
    .trim()
    .regex(/^[0-9]{6,25}$/, 'Nomor rekening harus 6–25 digit angka'),
  accountHolderName: z
    .string()
    .trim()
    .min(3, 'Nama pemilik rekening minimal 3 karakter')
    .max(120),
  recipientLabelMasked: z
    .string()
    .trim()
    .min(3, 'Label penerima tersamarkan untuk publik minimal 3 karakter')
    .max(120),
  mandateNote: z
    .string()
    .trim()
    .min(5, 'Catatan mandat/dasar pencairan minimal 5 karakter')
    .max(500),
});

export const verifyPayoutDestinationSchema = z.object({
  verificationSource: z
    .string()
    .trim()
    .min(8, 'Sumber verifikasi rekening & mandat penerima minimal 8 karakter')
    .max(500),
  note: z.string().trim().max(500).optional(),
});

export const updatePayoutDestinationSchema = z.object({
  bankName: z.enum(SUPPORTED_BANKS),
  accountNumber: z
    .string()
    .trim()
    .regex(/^[0-9]{6,25}$/, 'Nomor rekening harus 6–25 digit angka'),
  accountHolderName: z
    .string()
    .trim()
    .min(3, 'Nama pemilik rekening minimal 3 karakter')
    .max(120),
  recipientLabelMasked: z
    .string()
    .trim()
    .min(3, 'Label penerima tersamarkan minimal 3 karakter')
    .max(120),
  reason: z
    .string()
    .trim()
    .min(10, 'Alasan perubahan rekening tujuan wajib diisi minimal 10 karakter')
    .max(500),
});

export const approvePayoutSchema = z.object({
  note: z.string().trim().max(500).optional(),
});

export const rejectPayoutSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(10, 'Alasan penolakan pencairan wajib diisi minimal 10 karakter')
    .max(500),
});

export const recordPayoutTransferSchema = z.object({
  bankReference: z
    .string()
    .trim()
    .min(6, 'Referensi unik bank minimal 6 karakter')
    .max(100)
    .regex(
      /^[a-zA-Z0-9\-_/.]+$/,
      'Referensi bank hanya boleh berisi huruf, angka, -, _, /, atau titik',
    ),
  proofDocumentId: z
    .string()
    .trim()
    .min(1, 'Bukti transfer terverifikasi wajib dilampirkan'),
  transferredAt: z
    .string()
    .datetime({ message: 'Format tanggal transfer harus ISO-8601 yang valid' })
    .optional(),
  note: z.string().trim().max(500).optional(),
});

export const confirmPayoutBankSchema = z.object({
  outcome: z.enum(PAYOUT_CONFIRM_OUTCOMES),
  note: z
    .string()
    .trim()
    .min(5, 'Catatan hasil pemeriksaan mutasi bank minimal 5 karakter')
    .max(500),
  bankReference: z
    .string()
    .trim()
    .min(6)
    .max(100)
    .regex(/^[a-zA-Z0-9\-_/.]+$/)
    .optional(),
});

// ---------- U08 Laporan Penggunaan Dana ----------

export const createUsageReportSchema = z.object({
  spentAt: z
    .string()
    .datetime({ message: 'Tanggal penggunaan dana harus format ISO-8601' }),
  amountIdr: positiveIdrSchema,
  summary: z
    .string()
    .trim()
    .min(15, 'Uraian penggunaan dana minimal 15 karakter')
    .max(2000),
  publicSummary: z.string().trim().max(1500).optional(),
});

export const reviewUsageReportSchema = z
  .object({
    action: z.enum(['APPROVE', 'REJECT']),
    publicSummary: z.string().trim().max(1500).optional(),
    reviewNote: z.string().trim().max(1000).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.action === 'APPROVE' &&
      (!data.publicSummary || data.publicSummary.trim().length < 10)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['publicSummary'],
        message:
          'Ringkasan publik (tersamarkan) minimal 10 karakter wajib diisi sebelum menerbitkan laporan penggunaan',
      });
    }
    if (
      data.action === 'REJECT' &&
      (!data.reviewNote || data.reviewNote.trim().length < 10)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reviewNote'],
        message:
          'Alasan penolakan laporan penggunaan wajib diisi minimal 10 karakter',
      });
    }
  });

// ---------- A02a Laporan Dugaan Penyalahgunaan & Jeda Kampanye ----------

export const createAbuseReportSchema = z.object({
  reasonCategory: z.enum(ABUSE_REPORT_REASONS),
  summary: z
    .string()
    .trim()
    .min(20, 'Uraian dugaan penyalahgunaan minimal 20 karakter')
    .max(2000),
  reporterContact: z.string().trim().max(160).optional(),
});

export const updateAbuseReportSchema = z.object({
  status: z.enum(['UNDER_REVIEW', 'RESOLVED', 'REJECTED']),
  followUpNote: z
    .string()
    .trim()
    .min(10, 'Catatan tindak lanjut kasus minimal 10 karakter')
    .max(1000),
});

export const pauseCampaignSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(10, 'Alasan penjedaan kampanye wajib diisi minimal 10 karakter')
    .max(1000),
  caseId: z.string().trim().max(60).optional(),
  followUpNote: z.string().trim().max(1000).optional(),
});

export const resumeCampaignSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(10, 'Alasan pemulihan kampanye wajib diisi minimal 10 karakter')
    .max(1000),
});

// ---------- A06 Laporan & Rekonsiliasi Harian ----------

const dateOnlySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal harus YYYY-MM-DD');

export const reportsQuerySchema = z.object({
  from: dateOnlySchema.optional(),
  to: dateOnlySchema.optional(),
  category: z.enum(CAMPAIGN_CATEGORIES).optional(),
});

export const runDailyReconciliationSchema = z.object({
  periodDate: dateOnlySchema,
  providerSettlements: z
    .array(
      z.object({
        orderId: z.string().trim().min(1),
        settledAmountIdr: nonNegativeIdrSchema,
        feeIdr: nonNegativeIdrSchema.default('0'),
      }),
    )
    .optional(),
  bankPayoutConfirmations: z
    .array(
      z.object({
        bankReference: z.string().trim().min(1),
        amountIdr: positiveIdrSchema,
      }),
    )
    .optional(),
  note: z.string().trim().max(500).optional(),
});

export type CreatePayoutInput = z.infer<typeof createPayoutSchema>;
export type VerifyPayoutDestinationInput = z.infer<
  typeof verifyPayoutDestinationSchema
>;
export type UpdatePayoutDestinationInput = z.infer<
  typeof updatePayoutDestinationSchema
>;
export type ApprovePayoutInput = z.infer<typeof approvePayoutSchema>;
export type RejectPayoutInput = z.infer<typeof rejectPayoutSchema>;
export type RecordPayoutTransferInput = z.infer<
  typeof recordPayoutTransferSchema
>;
export type ConfirmPayoutBankInput = z.infer<typeof confirmPayoutBankSchema>;
export type CreateUsageReportInput = z.infer<typeof createUsageReportSchema>;
export type ReviewUsageReportInput = z.infer<typeof reviewUsageReportSchema>;
export type CreateAbuseReportInput = z.infer<typeof createAbuseReportSchema>;
export type UpdateAbuseReportInput = z.infer<typeof updateAbuseReportSchema>;
export type PauseCampaignInput = z.infer<typeof pauseCampaignSchema>;
export type ResumeCampaignInput = z.infer<typeof resumeCampaignSchema>;
export type ReportsQueryInput = z.infer<typeof reportsQuerySchema>;
export type RunDailyReconciliationInput = z.infer<
  typeof runDailyReconciliationSchema
>;
