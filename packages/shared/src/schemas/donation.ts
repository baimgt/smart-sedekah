import { z } from 'zod';
import { DONATION_LIMITS, PAYMENT_METHODS } from '../enums';
import { parseIdrDecimalString } from '../money';
import { idrAmountStringSchema } from './auth';

export const createDonationSchema = z.object({
  campaignId: z.string().trim().min(1, 'ID kampanye wajib diisi'),
  amountIdr: z.string().superRefine((val, ctx) => {
    let parsed: bigint;
    try {
      parsed = parseIdrDecimalString(val);
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Nominal harus berupa string angka bulat tanpa pemisah ribuan atau pecahan',
      });
      return;
    }
    if (parsed < DONATION_LIMITS.MIN_AMOUNT_IDR) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Nominal donasi harus minimal Rp1',
      });
    } else if (parsed > DONATION_LIMITS.MAX_AMOUNT_IDR) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Nominal donasi melampaui batas maksimal kanal (Rp500.000.000)',
      });
    }
  }),
  anonymous: z.boolean().default(false),
  message: z
    .string()
    .trim()
    .max(
      DONATION_LIMITS.MAX_MESSAGE_LENGTH,
      'Doa atau pesan maksimal 250 karakter',
    )
    .optional(),
});

export const midtransWebhookSchema = z
  .object({
    order_id: z.string().min(1),
    status_code: z.string().min(1),
    gross_amount: z.string().min(1),
    signature_key: z.string().min(1),
    transaction_status: z.string().min(1),
    transaction_id: z.string().optional(),
    payment_type: z.string().optional(),
    fraud_status: z.string().optional(),
    currency: z.string().optional(),
    settlement_time: z.string().optional(),
    refund_amount: z.string().optional(),
    refunds: z
      .array(
        z
          .object({
            refund_key: z.string().optional(),
            refund_chargeback_id: z.union([z.string(), z.number()]).optional(),
            refund_amount: z.string(),
            reason: z.string().optional(),
            created_at: z.string().optional(),
          })
          .passthrough(),
      )
      .optional(),
  })
  .passthrough();

export const resolveDiscrepancySchema = z.object({
  action: z.enum(['MARK_RESOLVED_NO_CREDIT', 'KEEP_UNDER_REVIEW']),
  resolutionNote: z
    .string()
    .trim()
    .min(10, 'Catatan tindak lanjut selisih minimal 10 karakter')
    .max(1000),
});

export const simulateMockPaymentSchema = z.object({
  method: z.enum(PAYMENT_METHODS).default('qris'),
  outcome: z.enum([
    'settlement',
    'pending',
    'expire',
    'cancel',
    'deny',
    'failure',
    'refund',
    'partial_refund',
    'amount_mismatch',
  ]),
  refundAmountIdr: idrAmountStringSchema.optional(),
});

export const confirmManualQrisSchema = z.object({
  merchantTransactionId: z
    .string()
    .trim()
    .min(4, 'Nomor referensi/transaksi merchant wajib minimal 4 karakter')
    .max(120),
  issuer: z.string().trim().max(60).optional(),
  note: z
    .string()
    .trim()
    .min(10, 'Catatan verifikasi mutasi wajib minimal 10 karakter')
    .max(500),
});

export type CreateDonationInput = z.infer<typeof createDonationSchema>;
export type MidtransWebhookInput = z.infer<typeof midtransWebhookSchema>;
export type ResolveDiscrepancyInput = z.infer<typeof resolveDiscrepancySchema>;
export type SimulateMockPaymentInput = z.infer<
  typeof simulateMockPaymentSchema
>;
export type ConfirmManualQrisInput = z.infer<typeof confirmManualQrisSchema>;
