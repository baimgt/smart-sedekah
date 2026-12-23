import { z } from 'zod';
import { IDR_MIN_DONATION, parseIdrDecimalString } from '../money';
import { STAFF_ROLES } from '../roles';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export const emailSchema = z
  .string()
  .trim()
  .min(5, 'Email tidak valid')
  .max(254, 'Email terlalu panjang')
  .email('Format email tidak valid')
  .transform(normalizeEmail);

export const passwordSchema = z
  .string()
  .min(8, 'Kata sandi minimal 8 karakter')
  .max(128, 'Kata sandi maksimal 128 karakter')
  .refine(
    (val) => /[a-zA-Z]/.test(val) && /[0-9]/.test(val),
    'Kata sandi harus mengandung huruf dan angka',
  );

export const displayNameSchema = z
  .string()
  .trim()
  .min(2, 'Nama minimal 2 karakter')
  .max(80, 'Nama maksimal 80 karakter');

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: displayNameSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Kata sandi wajib diisi').max(128),
});

export const otpCodeSchema = z
  .string()
  .trim()
  .regex(/^[0-9]{6}$/, 'Kode OTP harus terdiri dari 6 digit angka');

export const verifyEmailOtpSchema = z.object({
  email: emailSchema,
  otp: otpCodeSchema,
});

export const verifyEmailTokenSchema = z.object({
  token: z.string().trim().min(16, 'Token verifikasi tidak valid').max(256),
});

export const verifyEmailSchema = z.union([
  verifyEmailOtpSchema,
  verifyEmailTokenSchema,
]);

export const googleAuthSchema = z
  .object({
    idToken: z
      .string()
      .trim()
      .min(20, 'Token ID Google tidak valid')
      .max(4096)
      .optional(),
    devMockProfile: z
      .object({
        email: emailSchema,
        displayName: displayNameSchema,
        googleSub: z.string().trim().min(4).max(120),
        avatarUrl: z.string().url().max(500).optional(),
      })
      .optional(),
  })
  .refine(
    (data) => Boolean(data.idToken) || Boolean(data.devMockProfile),
    'Token autentikasi Google wajib disediakan',
  );

export const resendVerificationSchema = z.object({
  email: emailSchema,
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(16, 'Token atur ulang tidak valid').max(256),
  newPassword: passwordSchema,
});

export const staffLoginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Kata sandi wajib diisi').max(128),
});

export const staffMfaVerifySchema = z.object({
  challengeToken: z.string().min(16, 'Challenge token tidak valid'),
  code: z
    .string()
    .trim()
    .regex(/^[0-9]{6}$/, 'Kode MFA harus 6 digit angka'),
});

export const suspendUserSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(10, 'Alasan penangguhan wajib diisi minimal 10 karakter')
    .max(500, 'Alasan maksimal 500 karakter'),
});

export const restoreUserSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(5, 'Alasan pemulihan wajib diisi minimal 5 karakter')
    .max(500, 'Alasan maksimal 500 karakter'),
});

export const createRoleChangeRequestSchema = z.object({
  requestedRoles: z
    .array(z.enum(STAFF_ROLES))
    .min(1, 'Minimal pilih satu peran staf')
    .refine(
      (roles) => new Set(roles).size === roles.length,
      'Peran tidak boleh duplikat',
    ),
  reason: z
    .string()
    .trim()
    .min(10, 'Alasan perubahan peran wajib diisi minimal 10 karakter')
    .max(500),
});

export const decideRoleChangeRequestSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  note: z.string().trim().max(500).optional(),
});

export const idrAmountStringSchema = z
  .string()
  .refine(
    (val) => {
      try {
        parseIdrDecimalString(val);
        return true;
      } catch {
        return false;
      }
    },
    'Nominal harus berupa string angka bulat tanpa pemisah ribuan',
  );

export const updateProfileSchema = z
  .object({
    displayName: displayNameSchema.optional(),
    avatarUrl: z
      .union([
        z
          .string()
          .trim()
          .url('URL foto profil tidak valid')
          .max(500, 'URL foto profil terlalu panjang')
          .refine(
            (val) => val.startsWith('https://') || val.startsWith('http://'),
            'URL foto profil harus diawali http:// atau https://',
          ),
        z.null(),
      ])
      .optional(),
  })
  .refine(
    (data) => data.displayName !== undefined || data.avatarUrl !== undefined,
    'Minimal satu kolom profil harus diisi untuk diperbarui',
  );

export const donationIntentSchema = z.object({
  campaignId: z.string().trim().min(1),
  campaignTitle: z.string().trim().min(1).max(160).optional(),
  amountIdr: idrAmountStringSchema.refine((val) => {
    try {
      return parseIdrDecimalString(val) >= IDR_MIN_DONATION;
    } catch {
      return false;
    }
  }, 'Nominal donasi harus minimal Rp1'),
  anonymous: z.boolean().default(false),
  message: z.string().trim().max(250, 'Pesan maksimal 250 karakter').optional(),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type VerifyEmailOtpInput = z.infer<typeof verifyEmailOtpSchema>;
export type GoogleAuthInput = z.infer<typeof googleAuthSchema>;
export type ResendVerificationInput = z.infer<typeof resendVerificationSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type StaffLoginInput = z.infer<typeof staffLoginSchema>;
export type StaffMfaVerifyInput = z.infer<typeof staffMfaVerifySchema>;
export type SuspendUserInput = z.infer<typeof suspendUserSchema>;
export type RestoreUserInput = z.infer<typeof restoreUserSchema>;
export type CreateRoleChangeRequestInput = z.infer<
  typeof createRoleChangeRequestSchema
>;
export type DecideRoleChangeRequestInput = z.infer<
  typeof decideRoleChangeRequestSchema
>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type DonationIntent = z.infer<typeof donationIntentSchema>;
