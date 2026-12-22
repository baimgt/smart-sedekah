export const IDR_MIN_DONATION = 1n;
export const IDR_QUICK_AMOUNTS = [1_000n, 5_000n, 10_000n, 25_000n, 50_000n] as const;
export const IDR_MAX_SAFE_INT64 = 9_223_372_036_854_775_807n;

const DECIMAL_NON_NEGATIVE_REGEX = /^(0|[1-9][0-9]*)$/;

/**
 * Mem-parse string desimal rupiah bulat tanpa pemisah ribuan (kontrak API PRD 6.2).
 * Menolak pecahan, tanda pemisah ribuan (titik/koma), spasi, dan nilai negatif.
 */
export function parseIdrDecimalString(raw: string): bigint {
  if (typeof raw !== 'string' || !DECIMAL_NON_NEGATIVE_REGEX.test(raw)) {
    throw new Error(
      'Nominal rupiah harus berupa string angka bulat non-negatif tanpa pemisah ribuan atau pecahan',
    );
  }
  const value = BigInt(raw);
  if (value > IDR_MAX_SAFE_INT64) {
    throw new Error('Nominal rupiah melampaui batas Int64');
  }
  return value;
}

export function formatIdrDecimalString(amount: bigint | number): string {
  if (typeof amount === 'number') {
    if (!Number.isSafeInteger(amount) || amount < 0) {
      throw new Error('Nominal rupiah harus bilangan bulat aman non-negatif');
    }
    return BigInt(amount).toString(10);
  }
  if (amount < 0n || amount > IDR_MAX_SAFE_INT64) {
    throw new Error('Nominal rupiah di luar rentang Int64 non-negatif');
  }
  return amount.toString(10);
}

export function formatIdrDisplay(amount: bigint | number | string): string {
  const value =
    typeof amount === 'string'
      ? parseIdrDecimalString(amount)
      : typeof amount === 'number'
        ? BigInt(Math.trunc(amount))
        : amount;

  const isNegative = value < 0n;
  const digits = (isNegative ? -value : value).toString(10);
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${isNegative ? '-' : ''}Rp${grouped}`;
}

export interface AvailableBalanceInput {
  reconciledPrincipalIdr: bigint;
  refundsIdr: bigint;
  actualFeesIdr: bigint;
  completedPayoutsIdr: bigint;
  reservedHoldsIdr: bigint;
}

/**
 * Rumus saldo tersedia (PRD 4.2 & 6.3):
 * Pokok cocok laporan penerimaan - pengembalian - biaya aktual - transfer selesai - dana ditahan.
 */
export function computeAvailableBalanceIdr(
  input: AvailableBalanceInput,
): bigint {
  return (
    input.reconciledPrincipalIdr -
    input.refundsIdr -
    input.actualFeesIdr -
    input.completedPayoutsIdr -
    input.reservedHoldsIdr
  );
}

export function computeCampaignProgress(
  raisedIdr: bigint,
  targetIdr: bigint,
): { rawPercent: number; barPercent: number } {
  if (targetIdr <= 0n) {
    return { rawPercent: 0, barPercent: 0 };
  }
  const scaled = Number((raisedIdr * 10_000n) / targetIdr) / 100;
  const rawPercent = Math.max(0, Number(scaled.toFixed(2)));
  const barPercent = Math.min(100, rawPercent);
  return { rawPercent, barPercent };
}
