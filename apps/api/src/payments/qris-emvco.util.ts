import QRCode from 'qrcode';

/**
 * Menghitung checksum CRC-16/CCITT-FALSE (polynomial 0x1021, initial 0xFFFF)
 * sesuai spesifikasi publik EMVCo Merchant-Presented QR Code / QRIS BI.
 */
export function computeEmvCrc16Ccitt(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i += 1) {
    crc ^= input.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

interface TlvEntry {
  tag: string;
  value: string;
}

function parseTopLevelEmvTlv(payload: string): TlvEntry[] {
  const entries: TlvEntry[] = [];
  let cursor = 0;
  while (cursor < payload.length) {
    if (cursor + 4 > payload.length) {
      throw new Error('Struktur TLV QRIS tidak lengkap');
    }
    const tag = payload.slice(cursor, cursor + 2);
    const lenStr = payload.slice(cursor + 2, cursor + 4);
    if (!/^[0-9]{2}$/.test(tag) || !/^[0-9]{2}$/.test(lenStr)) {
      throw new Error(`Tag/panjang TLV QRIS tidak valid pada posisi ${cursor}`);
    }
    const len = Number.parseInt(lenStr, 10);
    const valueStart = cursor + 4;
    const valueEnd = valueStart + len;
    if (valueEnd > payload.length) {
      throw new Error(`Panjang nilai TLV melampaui payload pada tag ${tag}`);
    }
    entries.push({ tag, value: payload.slice(valueStart, valueEnd) });
    cursor = valueEnd;
  }
  return entries;
}

function encodeTlv(tag: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${tag}${len}${value}`;
}

/**
 * Menyuntikkan nominal rupiah bulat (Tag 54) ke QRIS statis menjadi QRIS dinamis
 * (Tag 01 = '12') dan menghitung ulang CRC16-CCITT pada Tag 63.
 */
export function buildDynamicQrisPayload(
  staticQris: string,
  amountIdr: bigint,
): string {
  const trimmed = staticQris.trim();
  if (!trimmed.startsWith('000201')) {
    throw new Error('Format QRIS_STATIC tidak valid (harus diawali 000201)');
  }
  if (amountIdr <= 0n) {
    throw new Error('Nominal QRIS dinamis harus lebih besar dari Rp0');
  }

  const entries = parseTopLevelEmvTlv(trimmed);
  const filtered: TlvEntry[] = [];
  let insertedAmount = false;
  const amountStr = amountIdr.toString(10);

  for (const entry of entries) {
    if (entry.tag === '63' || entry.tag === '54') {
      continue;
    }
    if (entry.tag === '01') {
      // 11 = statis -> ubah ke 12 = dinamis
      filtered.push({ tag: '01', value: '12' });
      continue;
    }
    // Letakkan Tag 54 tepat setelah Tag 53 (Currency 360 = IDR) sesuai konvensi EMVCo
    filtered.push(entry);
    if (entry.tag === '53') {
      filtered.push({ tag: '54', value: amountStr });
      insertedAmount = true;
    }
  }

  if (!insertedAmount) {
    filtered.push({ tag: '54', value: amountStr });
  }

  const bodyWithoutCrc =
    filtered.map((e) => encodeTlv(e.tag, e.value)).join('') + '6304';
  const crc = computeEmvCrc16Ccitt(bodyWithoutCrc);
  return `${bodyWithoutCrc}${crc}`;
}

export function verifyQrisCrc(payload: string): boolean {
  const trimmed = payload.trim();
  if (trimmed.length < 12) return false;
  const body = trimmed.slice(0, -4);
  const crc = trimmed.slice(-4).toUpperCase();
  if (!body.endsWith('6304')) return false;
  return computeEmvCrc16Ccitt(body) === crc;
}

export async function renderQrisSvg(qrisPayload: string): Promise<string> {
  return QRCode.toString(qrisPayload, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 320,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}

export async function renderQrisPngDataUrl(
  qrisPayload: string,
): Promise<string> {
  return QRCode.toDataURL(qrisPayload, {
    type: 'image/png',
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 360,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}
