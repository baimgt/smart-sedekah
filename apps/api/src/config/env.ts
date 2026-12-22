import * as dotenv from 'dotenv';
import * as path from 'node:path';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  apiPort: number;
  webOrigin: string;
  adminOrigin: string;
  extraAllowedOrigins: string[];
  bootstrapAdminEmail: string;
  bootstrapAdminPassword: string;
  bootstrapAdminName: string;
  bootstrapAdminMfaSecret: string;
  useMemoryMongo: boolean;
  mongoUri: string;
  jwtUserSecret: string;
  jwtStaffSecret: string;
  jwtMfaChallengeSecret: string;
  csrfSecret: string;
  mfaEncryptionKeyHex: string;
  userAccessTtlSeconds: number;
  userRefreshTtlSeconds: number;
  staffAccessTtlSeconds: number;
  staffIdleTimeoutSeconds: number;
  passwordResetTtlSeconds: number;
  emailVerifyTtlSeconds: number;
  emailVerifyOtpTtlSeconds: number;
  cookieSecure: boolean;
  mailDriver: 'console' | 'memory' | 'resend';
  resendApiKey: string;
  mailFrom: string;
  googleClientId: string;
  googleAuthDriver: 'google' | 'mock';
  seedDevStaff: boolean;
  storageDriver: 'local' | 's3';
  storageLocalDir: string;
  storageEncryptionKeyHex: string;
  documentRetentionDays: number;
  s3Endpoint: string;
  s3Region: string;
  s3AccessKeyId: string;
  s3SecretAccessKey: string;
  s3PrivateBucket: string;
  s3PublicBucket: string;
  cloudinaryCloudName: string;
  cloudinaryApiKey: string;
  cloudinaryApiSecret: string;
  cloudinaryFolder: string;
  scannerDriver: 'builtin' | 'clamav';
  clamavHost: string;
  clamavPort: number;
  midtransDriver: 'mock' | 'sandbox';
  midtransServerKey: string;
  midtransClientKey: string;
  midtransMerchantId: string;
  midtransIsProduction: boolean;
  paymentProvider: 'midtrans' | 'shopeepay_gateway';
  shopeepayGatewayUrl: string;
  shopeepayGatewayApiKey: string;
  shopeepayToken: string;
  qrisStaticString: string;
  qrisSessionTtlSeconds: number;
  qrisUniqueCodeEnabled: boolean;
}

function readInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseCloudinaryUrl(rawUrl: string | undefined): {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
} {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { cloudName: '', apiKey: '', apiSecret: '' };
  }
  const match = trimmed.match(/^cloudinary:\/\/([^:@]+):([^@]+)@([^/\s]+)$/i);
  if (!match) {
    return { cloudName: '', apiKey: '', apiSecret: '' };
  }
  return {
    apiKey: decodeURIComponent(match[1]),
    apiSecret: decodeURIComponent(match[2]),
    cloudName: decodeURIComponent(match[3]),
  };
}

export function loadAppConfig(): AppConfig {
  const nodeEnv =
    process.env.NODE_ENV === 'production'
      ? 'production'
      : process.env.NODE_ENV === 'test'
        ? 'test'
        : 'development';

  const jwtUserSecret =
    process.env.JWT_USER_SECRET ||
    'dev-only-user-jwt-secret-change-me-min-32-chars-001';
  const jwtStaffSecret =
    process.env.JWT_STAFF_SECRET ||
    'dev-only-staff-jwt-secret-change-me-min-32-chars-002';
  const jwtMfaChallengeSecret =
    process.env.JWT_MFA_CHALLENGE_SECRET ||
    'dev-only-mfa-challenge-secret-change-me-min-32-chars-003';
  const csrfSecret =
    process.env.CSRF_SECRET ||
    'dev-only-csrf-secret-change-me-min-32-chars-004';
  const mfaEncryptionKeyHex =
    process.env.MFA_ENCRYPTION_KEY ||
    '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  const storageEncryptionKeyHex =
    process.env.STORAGE_ENCRYPTION_KEY ||
    'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';

  if (nodeEnv === 'production') {
    const secrets = [
      ['JWT_USER_SECRET', jwtUserSecret],
      ['JWT_STAFF_SECRET', jwtStaffSecret],
      ['JWT_MFA_CHALLENGE_SECRET', jwtMfaChallengeSecret],
      ['CSRF_SECRET', csrfSecret],
    ] as const;
    for (const [key, val] of secrets) {
      if (val.length < 32 || val.startsWith('dev-only-')) {
        throw new Error(`${key} wajib diisi rahasia produksi minimal 32 karakter`);
      }
    }
    if (jwtUserSecret === jwtStaffSecret) {
      throw new Error('JWT_USER_SECRET dan JWT_STAFF_SECRET harus berbeda');
    }
    if (!/^[0-9a-fA-F]{64}$/.test(mfaEncryptionKeyHex)) {
      throw new Error('MFA_ENCRYPTION_KEY harus 64 karakter hex (32 byte)');
    }
    if (!/^[0-9a-fA-F]{64}$/.test(storageEncryptionKeyHex)) {
      throw new Error('STORAGE_ENCRYPTION_KEY harus 64 karakter hex (32 byte)');
    }
  }

  const defaultLocalStorage =
    nodeEnv === 'test'
      ? path.resolve(process.cwd(), '../../.storage-test')
      : path.resolve(process.cwd(), '../../.storage');

  const parsedCloudinary = parseCloudinaryUrl(process.env.CLOUDINARY_URL);
  const cloudinaryCloudName =
    nodeEnv === 'test'
      ? ''
      : (process.env.CLOUDINARY_CLOUD_NAME || parsedCloudinary.cloudName).trim();
  const cloudinaryApiKey =
    nodeEnv === 'test'
      ? ''
      : (process.env.CLOUDINARY_API_KEY || parsedCloudinary.apiKey).trim();
  const cloudinaryApiSecret =
    nodeEnv === 'test'
      ? ''
      : (process.env.CLOUDINARY_API_SECRET || parsedCloudinary.apiSecret).trim();
  const cloudinaryFolder =
    (process.env.CLOUDINARY_FOLDER || 'smart-sedekah').trim() || 'smart-sedekah';

  const renderExternalUrl = (process.env.RENDER_EXTERNAL_URL || '')
    .trim()
    .replace(/\/$/, '');
  const webOrigin = (
    process.env.WEB_ORIGIN ||
    renderExternalUrl ||
    'http://localhost:3000'
  )
    .trim()
    .replace(/\/$/, '');
  const adminOrigin = (
    process.env.ADMIN_ORIGIN ||
    renderExternalUrl ||
    'http://localhost:3001'
  )
    .trim()
    .replace(/\/$/, '');
  const extraAllowedOrigins = [
    ...(process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().replace(/\/$/, ''))
      .filter(Boolean),
    ...(renderExternalUrl ? [renderExternalUrl] : []),
  ];

  return {
    nodeEnv,
    apiPort: readInt('PORT', readInt('API_PORT', 4000)),
    webOrigin,
    adminOrigin,
    extraAllowedOrigins,
    bootstrapAdminEmail: (process.env.BOOTSTRAP_ADMIN_EMAIL || '')
      .trim()
      .toLowerCase(),
    bootstrapAdminPassword: (process.env.BOOTSTRAP_ADMIN_PASSWORD || '').trim(),
    bootstrapAdminName:
      (process.env.BOOTSTRAP_ADMIN_NAME || '').trim() || 'Admin Utama',
    bootstrapAdminMfaSecret: (process.env.BOOTSTRAP_ADMIN_MFA_SECRET || '')
      .trim()
      .toUpperCase(),
    useMemoryMongo:
      process.env.USE_MEMORY_MONGO !== undefined
        ? process.env.USE_MEMORY_MONGO === 'true'
        : nodeEnv !== 'production',
    mongoUri:
      process.env.MONGODB_URI ||
      'mongodb://localhost:27017/smart_sedekah?replicaSet=rs0',
    jwtUserSecret,
    jwtStaffSecret,
    jwtMfaChallengeSecret,
    csrfSecret,
    mfaEncryptionKeyHex,
    userAccessTtlSeconds: readInt('USER_ACCESS_TTL_SECONDS', 900),
    userRefreshTtlSeconds: readInt('USER_REFRESH_TTL_SECONDS', 604800),
    staffAccessTtlSeconds: readInt('STAFF_ACCESS_TTL_SECONDS', 900),
    staffIdleTimeoutSeconds: readInt('STAFF_IDLE_TIMEOUT_SECONDS', 900),
    passwordResetTtlSeconds: readInt('PASSWORD_RESET_TTL_SECONDS', 900),
    emailVerifyTtlSeconds: readInt('EMAIL_VERIFY_TTL_SECONDS', 86400),
    emailVerifyOtpTtlSeconds: readInt('EMAIL_VERIFY_OTP_TTL_SECONDS', 600),
    cookieSecure:
      process.env.COOKIE_SECURE === 'true' || nodeEnv === 'production',
    mailDriver:
      nodeEnv === 'test'
        ? 'memory'
        : process.env.MAIL_DRIVER === 'resend' ||
            (Boolean(process.env.RESEND_API_KEY?.trim()) &&
              process.env.MAIL_DRIVER !== 'console')
          ? 'resend'
          : 'console',
    resendApiKey: (process.env.RESEND_API_KEY || '').trim(),
    mailFrom:
      (process.env.MAIL_FROM || '').trim() ||
      'Smart Sedekah <onboarding@resend.dev>',
    googleClientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
    googleAuthDriver:
      nodeEnv === 'production'
        ? 'google'
        : nodeEnv === 'test' ||
            process.env.GOOGLE_AUTH_DRIVER === 'mock' ||
            !(process.env.GOOGLE_CLIENT_ID || '').trim()
          ? 'mock'
          : 'google',
    seedDevStaff:
      nodeEnv !== 'production' && process.env.SEED_DEV_STAFF !== 'false',
    storageDriver: process.env.STORAGE_DRIVER === 's3' ? 's3' : 'local',
    storageLocalDir: process.env.STORAGE_LOCAL_DIR
      ? path.resolve(process.cwd(), '../../', process.env.STORAGE_LOCAL_DIR)
      : defaultLocalStorage,
    storageEncryptionKeyHex,
    documentRetentionDays: readInt('DOCUMENT_RETENTION_DAYS', 365),
    s3Endpoint: process.env.S3_ENDPOINT || 'http://localhost:9000',
    s3Region: process.env.S3_REGION || 'ap-southeast-3',
    s3AccessKeyId: process.env.S3_ACCESS_KEY_ID || 'smartsedekah',
    s3SecretAccessKey:
      process.env.S3_SECRET_ACCESS_KEY || 'smartsedekah-dev-password',
    s3PrivateBucket: process.env.S3_PRIVATE_BUCKET || 'smart-sedekah-private',
    s3PublicBucket: process.env.S3_PUBLIC_BUCKET || 'smart-sedekah-public',
    cloudinaryCloudName,
    cloudinaryApiKey,
    cloudinaryApiSecret,
    cloudinaryFolder,
    scannerDriver: process.env.SCANNER_DRIVER === 'clamav' ? 'clamav' : 'builtin',
    clamavHost: process.env.CLAMAV_HOST || 'localhost',
    clamavPort: readInt('CLAMAV_PORT', 3310),
    midtransDriver: process.env.MIDTRANS_DRIVER === 'sandbox' ? 'sandbox' : 'mock',
    midtransServerKey:
      process.env.MIDTRANS_SERVER_KEY ||
      'SB-Mid-server-dev-mock-key-change-me-001',
    midtransClientKey:
      process.env.MIDTRANS_CLIENT_KEY || 'SB-Mid-client-dev-mock-key-001',
    midtransMerchantId:
      process.env.MIDTRANS_MERCHANT_ID || 'G000000001-MOCK',
    midtransIsProduction: process.env.MIDTRANS_IS_PRODUCTION === 'true',
    paymentProvider:
      nodeEnv === 'test' && process.env.PAYMENT_PROVIDER === 'midtrans'
        ? 'midtrans'
        : 'shopeepay_gateway',
    shopeepayGatewayUrl: (process.env.SHOPEEPAY_GATEWAY_URL || '')
      .trim()
      .replace(/\/$/, ''),
    shopeepayGatewayApiKey: (process.env.SHOPEEPAY_GATEWAY_API_KEY || '').trim(),
    shopeepayToken: (process.env.SHOPEEPAY_TOKEN || '').trim(),
    qrisStaticString: (process.env.QRIS_STATIC || '').trim(),
    qrisSessionTtlSeconds: readInt('QRIS_SESSION_TTL_SECONDS', 900),
    qrisUniqueCodeEnabled: process.env.QRIS_UNIQUE_CODE_ENABLED !== 'false',
  };
}
