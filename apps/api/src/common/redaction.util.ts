const SENSITIVE_KEY_PATTERNS = [
  /password/i,
  /secret/i,
  /token/i,
  /authorization/i,
  /cookie/i,
  /^nik$/i,
  /ktp/i,
  /alamat/i,
  /address/i,
  /rekening/i,
  /accountnumber/i,
  /bankaccount/i,
  /destinationencrypted/i,
];

// Pola 16 digit berurutan (NIK Indonesia) pada string bebas
const NIK_PATTERN = /\b[0-9]{16}\b/g;

function isSensitiveKey(key: string): boolean {
  const normalized = key.replace(/[_-]/g, '');
  return SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(normalized));
}

function scrubString(input: string): string {
  return input.replace(NIK_PATTERN, '[REDACTED_NIK]');
}

export function redactSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 8 || value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return scrubString(value);
  }
  if (typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveData(item, depth + 1));
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(key)) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = redactSensitiveData(val, depth + 1);
    }
  }
  return out;
}
