import * as crypto from 'node:crypto';

/**
 * Menghitung signature_key sesuai dokumentasi resmi Midtrans HTTP(S) Notification:
 * SHA512(order_id + status_code + gross_amount + ServerKey)
 * Memakai representasi string asli (PRD 6.3).
 */
export function computeMidtransSignatureKey(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  serverKey: string;
}): string {
  const payload = `${params.orderId}${params.statusCode}${params.grossAmount}${params.serverKey}`;
  return crypto.createHash('sha512').update(payload, 'utf8').digest('hex');
}

export function verifyMidtransSignatureKey(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  signatureKey: string;
  serverKey: string;
}): boolean {
  const expected = computeMidtransSignatureKey(params).toLowerCase();
  const received = (params.signatureKey || '').trim().toLowerCase();
  if (expected.length !== received.length) {
    return false;
  }
  return crypto.timingSafeEqual(
    Buffer.from(expected, 'utf8'),
    Buffer.from(received, 'utf8'),
  );
}

/**
 * Mengurai string nominal Midtrans ("25000" atau "25000.00") ke rupiah bulat Int64.
 * Menolak pecahan non-nol seperti "25000.50" atau string tidak valid.
 */
export function parseMidtransAmountToIdr(raw: string | undefined): bigint | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = /^(0|[1-9][0-9]*)(?:\.00)?$/.exec(trimmed);
  if (!match) return null;
  try {
    return BigInt(match[1]);
  } catch {
    return null;
  }
}

export function toBigIntSafe(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return BigInt(Math.trunc(value));
  if (typeof value === 'string' && /^-?[0-9]+$/.test(value)) {
    return BigInt(value);
  }
  if (value && typeof value === 'object') {
    const str = String(value);
    if (/^-?[0-9]+$/.test(str)) return BigInt(str);
  }
  return 0n;
}
