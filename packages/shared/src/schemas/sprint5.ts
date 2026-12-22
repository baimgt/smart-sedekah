import { z } from 'zod';

export const ANALYTICS_PLATFORMS = ['web', 'android', 'ios', 'api'] as const;
export type AnalyticsPlatform = (typeof ANALYTICS_PLATFORMS)[number];

/**
 * Peristiwa analitik PRD Bagian 8 — dipisahkan antara peristiwa klien vs server.
 * Peristiwa uang/keputusan wajib berasal dari server (tidak boleh dikirim dari klien).
 */
export const CLIENT_ANALYTICS_EVENTS = [
  'campaign_view',
  'donate_start',
  'checkout_open',
] as const;
export type ClientAnalyticsEventName = (typeof CLIENT_ANALYTICS_EVENTS)[number];

export const SERVER_ANALYTICS_EVENTS = [
  'order_created',
  'payment_settled',
  'submission_sent',
  'review_decided',
  'payout_confirmed',
  'update_published',
] as const;
export type ServerAnalyticsEventName = (typeof SERVER_ANALYTICS_EVENTS)[number];

export const ALL_ANALYTICS_EVENTS = [
  ...CLIENT_ANALYTICS_EVENTS,
  ...SERVER_ANALYTICS_EVENTS,
] as const;
export type AnalyticsEventName = (typeof ALL_ANALYTICS_EVENTS)[number];

export const KILL_SWITCH_KEYS = [
  'ordersPaused',
  'publicationsPaused',
  'payoutsPaused',
] as const;
export type KillSwitchKey = (typeof KILL_SWITCH_KEYS)[number];

export const READINESS_GATE_KEYS = [
  'LEGAL_PUB',
  'PRIVACY_PDP',
  'FINANCE_MERCHANT',
  'OPS_QA_DRILLS',
] as const;
export type ReadinessGateKey = (typeof READINESS_GATE_KEYS)[number];

export const READINESS_GATE_STATUSES = [
  'PENDING',
  'APPROVED',
  'BLOCKED',
] as const;
export type ReadinessGateStatus = (typeof READINESS_GATE_STATUSES)[number];

export const updateKillSwitchSchema = z.object({
  key: z.enum(KILL_SWITCH_KEYS),
  paused: z.boolean(),
  reason: z
    .string()
    .trim()
    .min(10, 'Alasan penghentian atau pemulihan layanan wajib diisi minimal 10 karakter')
    .max(500),
});

/**
 * Skema ketat analitik klien non-PII (PRD Bagian 8):
 * Menolak peristiwa uang/server serta tidak meneruskan pesan, isi surat, atau identitas pribadi.
 */
export const recordClientAnalyticsSchema = z.object({
  eventName: z.enum(CLIENT_ANALYTICS_EVENTS),
  platform: z.enum(ANALYTICS_PLATFORMS).default('web'),
  entityId: z.string().trim().min(1).max(120),
  sessionPseudoId: z.string().trim().min(4).max(120).optional(),
  status: z.string().trim().max(60).optional(),
});

export const updateReadinessGateSchema = z
  .object({
    status: z.enum(READINESS_GATE_STATUSES),
    ownerName: z
      .string()
      .trim()
      .min(2, 'Nama pemilik keputusan wajib diisi')
      .max(120),
    evidenceRef: z.string().trim().max(500).optional(),
    notes: z.string().trim().max(1000).optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.status === 'APPROVED' &&
      (!data.evidenceRef || data.evidenceRef.trim().length < 5)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['evidenceRef'],
        message:
          'Referensi bukti keputusan (nomor dokumen/tautan arsip) wajib diisi sebelum menandai APPROVED',
      });
    }
  });

export type UpdateKillSwitchInput = z.infer<typeof updateKillSwitchSchema>;
export type RecordClientAnalyticsInput = z.infer<
  typeof recordClientAnalyticsSchema
>;
export type UpdateReadinessGateInput = z.infer<
  typeof updateReadinessGateSchema
>;
