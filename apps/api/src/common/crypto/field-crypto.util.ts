import * as crypto from 'node:crypto';

const IV_LEN = 12;
const TAG_LEN = 16;

export function encryptSensitiveField(plain: string, keyHex: string): string {
  const key = Buffer.from(keyHex, 'hex');
  if (key.length !== 32) {
    throw new Error('Kunci enkripsi harus tepat 32 byte (64 hex)');
  }
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plain, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

export function decryptSensitiveField(cipherB64: string, keyHex: string): string {
  const key = Buffer.from(keyHex, 'hex');
  const raw = Buffer.from(cipherB64, 'base64');
  if (raw.length < IV_LEN + TAG_LEN) {
    throw new Error('Payload enkripsi tidak valid');
  }
  const iv = raw.subarray(0, IV_LEN);
  const tag = raw.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const encrypted = raw.subarray(IV_LEN + TAG_LEN);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString(
    'utf8',
  );
}

export function maskBankDestination(
  bankName: string,
  accountNumber: string,
  accountHolderName: string,
): string {
  const digits = accountNumber.replace(/\D/g, '');
  const tail = digits.slice(-4).padStart(4, '•');
  const words = accountHolderName.trim().split(/\s+/).filter(Boolean);
  const maskedName = words
    .map((w) => (w.length <= 2 ? `${w[0]}*` : `${w.slice(0, 2)}${'*'.repeat(Math.min(4, w.length - 2))}`))
    .join(' ');
  return `${bankName} ••••${tail} (a.n. ${maskedName || '***'})`;
}

export function maskContactString(contact: string): string {
  const trimmed = contact.trim();
  if (!trimmed) return '';
  if (trimmed.includes('@')) {
    const [local, domain] = trimmed.split('@');
    const safeLocal =
      local.length <= 2 ? `${local[0] || '*'}*` : `${local.slice(0, 2)}***`;
    return `${safeLocal}@${domain || '***'}`;
  }
  const tail = trimmed.slice(-3);
  return `***${tail}`;
}
