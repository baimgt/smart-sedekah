import * as crypto from 'node:crypto';

// Parameter Argon2id seimbang (sesuai PRD Bagian 7: kata sandi di-hash dengan Argon2id)
const ARGON2_MEMORY_KIB = process.env.NODE_ENV === 'test' ? 8192 : 19456;
const ARGON2_PASSES = 2;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LEN = 32;

type CryptoWithArgon2 = typeof crypto & {
  argon2Sync: (
    algorithm: 'argon2d' | 'argon2i' | 'argon2id',
    parameters: {
      message: string | Buffer;
      nonce: Buffer;
      parallelism: number;
      tagLength: number;
      memory: number;
      passes: number;
    },
  ) => Buffer;
};

const cryptoArgon = crypto as CryptoWithArgon2;

export function hashPasswordArgon2id(plainPassword: string): string {
  const salt = crypto.randomBytes(16);
  const derived = cryptoArgon.argon2Sync('argon2id', {
    message: plainPassword,
    nonce: salt,
    parallelism: ARGON2_PARALLELISM,
    tagLength: ARGON2_TAG_LEN,
    memory: ARGON2_MEMORY_KIB,
    passes: ARGON2_PASSES,
  });
  return `$argon2id$m=${ARGON2_MEMORY_KIB},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export function verifyPasswordArgon2id(
  plainPassword: string,
  encodedHash: string,
): boolean {
  const parts = encodedHash.split('$');
  if (parts.length !== 5 || parts[1] !== 'argon2id') {
    return false;
  }
  const paramsRaw = parts[2];
  const salt = Buffer.from(parts[3], 'base64');
  const expected = Buffer.from(parts[4], 'base64');

  const paramMap = new Map<string, number>();
  for (const segment of paramsRaw.split(',')) {
    const [k, v] = segment.split('=');
    const num = Number.parseInt(v, 10);
    if (k && Number.isFinite(num)) {
      paramMap.set(k, num);
    }
  }

  const memory = paramMap.get('m');
  const passes = paramMap.get('t');
  const parallelism = paramMap.get('p');
  if (!memory || !passes || !parallelism || salt.length < 8 || expected.length === 0) {
    return false;
  }

  const derived = cryptoArgon.argon2Sync('argon2id', {
    message: plainPassword,
    nonce: salt,
    parallelism,
    tagLength: expected.length,
    memory,
    passes,
  });

  return (
    derived.length === expected.length &&
    crypto.timingSafeEqual(derived, expected)
  );
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}
