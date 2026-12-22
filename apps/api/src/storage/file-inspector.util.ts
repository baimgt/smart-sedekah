import * as crypto from 'node:crypto';
import * as path from 'node:path';
import { CAMPAIGN_UPLOAD_LIMITS } from '@smart-sedekah/shared';

export interface FileInspectionResult {
  detectedMimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  cleanedBuffer: Buffer;
  checksumSha256: string;
  metadataStripped: boolean;
}

export class FileInspectionError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'FileInspectionError';
  }
}

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);

const EXT_TO_MIME: Record<string, 'application/pdf' | 'image/jpeg' | 'image/png'> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

function detectMagicMimeType(
  buffer: Buffer,
): 'application/pdf' | 'image/jpeg' | 'image/png' | null {
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(PNG_SIGNATURE)
  ) {
    return 'image/png';
  }
  return null;
}

function validatePdfBuffer(buffer: Buffer): void {
  if (buffer.length < 32) {
    throw new FileInspectionError(
      'FILE_CORRUPTED',
      'Berkas PDF tampak rusak atau tidak lengkap. Harap buat ulang berkas PDF lalu unggah kembali.',
    );
  }

  const tailWindow = buffer
    .subarray(Math.max(0, buffer.length - 4096))
    .toString('latin1');
  if (!tailWindow.includes('%%EOF')) {
    throw new FileInspectionError(
      'FILE_CORRUPTED',
      'Berkas PDF terpotong atau rusak (penanda akhir %%EOF tidak ditemukan). Harap unggah berkas PDF yang utuh.',
    );
  }

  const latinContent = buffer.toString('latin1');
  // Deteksi PDF terkunci/terenkripsi (kamus /Encrypt pada trailer atau referensi objek)
  if (/\/Encrypt\s*(\d+\s+\d+\s+R|<<)/.test(latinContent)) {
    throw new FileInspectionError(
      'FILE_LOCKED_OR_ENCRYPTED',
      'Berkas PDF terkunci atau dilindungi kata sandi. Harap buka kunci PDF terlebih dahulu lalu unggah ulang.',
    );
  }
}

/**
 * Validasi struktur JPEG & hapus segmen metadata EXIF/GPS/XMP/COM (APP1..APP15, COM)
 * untuk foto publik sesuai PRD Bagian 7 ("Hapus metadata lokasi foto publik").
 */
export function stripJpegMetadata(buffer: Buffer): {
  buffer: Buffer;
  stripped: boolean;
} {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    throw new FileInspectionError(
      'FILE_CORRUPTED',
      'Berkas JPEG rusak. Harap simpan ulang gambar sebagai JPEG standar lalu unggah kembali.',
    );
  }

  const chunks: Buffer[] = [buffer.subarray(0, 2)]; // SOI
  let offset = 2;
  let stripped = false;
  let sawSos = false;
  let sawEoi = false;

  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) {
      throw new FileInspectionError(
        'FILE_CORRUPTED',
        'Struktur penanda JPEG tidak valid atau berkas rusak. Harap unggah ulang gambar.',
      );
    }

    // Lewati padding 0xFF
    while (offset < buffer.length && buffer[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= buffer.length) break;

    const marker = buffer[offset];
    offset += 1;

    // EOI
    if (marker === 0xd9) {
      chunks.push(Buffer.from([0xff, 0xd9]));
      sawEoi = true;
      break;
    }

    // Standalone markers (RST0..RST7, TEM)
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      chunks.push(Buffer.from([0xff, marker]));
      continue;
    }

    // SOS (Start of Scan): sisa data sampai EOI adalah entropy-coded image data
    if (marker === 0xda) {
      if (offset + 2 > buffer.length) {
        throw new FileInspectionError(
          'FILE_CORRUPTED',
          'Header scan JPEG terpotong. Harap unggah gambar yang utuh.',
        );
      }
      sawSos = true;
      const tail = buffer.subarray(offset - 2);
      // Pastikan EOI (FF D9) ada pada bagian akhir scan
      const eoiIdx = tail.lastIndexOf(Buffer.from([0xff, 0xd9]));
      if (eoiIdx === -1) {
        throw new FileInspectionError(
          'FILE_CORRUPTED',
          'Berkas JPEG terpotong (penanda akhir EOI tidak ditemukan). Harap unggah ulang gambar.',
        );
      }
      chunks.push(tail.subarray(0, eoiIdx + 2));
      sawEoi = true;
      break;
    }

    if (offset + 2 > buffer.length) {
      throw new FileInspectionError(
        'FILE_CORRUPTED',
        'Panjang segmen JPEG tidak lengkap. Harap unggah gambar yang utuh.',
      );
    }

    const segmentLen = buffer.readUInt16BE(offset);
    if (segmentLen < 2 || offset + segmentLen > buffer.length) {
      throw new FileInspectionError(
        'FILE_CORRUPTED',
        'Segmen JPEG rusak atau terpotong. Harap simpan ulang gambar lalu unggah kembali.',
      );
    }

    const segStart = offset - 2;
    const segEnd = offset + segmentLen;

    // APP1..APP15 (0xE1..0xEF: EXIF/GPS/XMP/IPTC) dan COM (0xFE) dihapus
    if ((marker >= 0xe1 && marker <= 0xef) || marker === 0xfe) {
      stripped = true;
    } else {
      chunks.push(buffer.subarray(segStart, segEnd));
    }

    offset = segEnd;
  }

  if (!sawEoi || (!sawSos && chunks.length <= 2)) {
    throw new FileInspectionError(
      'FILE_CORRUPTED',
      'Berkas JPEG tidak lengkap atau rusak. Harap unggah gambar JPEG yang valid.',
    );
  }

  return {
    buffer: stripped ? Buffer.concat(chunks) : buffer,
    stripped,
  };
}

/**
 * Validasi struktur chunk PNG & hapus chunk metadata (eXIf, tEXt, iTXt, zTXt, tIME)
 * untuk foto publik sesuai PRD Bagian 7.
 */
export function stripPngMetadata(buffer: Buffer): {
  buffer: Buffer;
  stripped: boolean;
} {
  if (buffer.length < 33 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new FileInspectionError(
      'FILE_CORRUPTED',
      'Berkas PNG rusak atau tanda tangan PNG tidak valid.',
    );
  }

  const keptChunks: Buffer[] = [PNG_SIGNATURE];
  let offset = 8;
  let sawIhdr = false;
  let sawIend = false;
  let stripped = false;

  const METADATA_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt', 'tIME']);

  while (offset < buffer.length) {
    if (offset + 12 > buffer.length) {
      throw new FileInspectionError(
        'FILE_CORRUPTED',
        'Chunk PNG terpotong. Harap simpan ulang gambar PNG lalu unggah kembali.',
      );
    }

    const dataLen = buffer.readUInt32BE(offset);
    const chunkType = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const chunkEnd = offset + 12 + dataLen;
    if (chunkEnd > buffer.length) {
      throw new FileInspectionError(
        'FILE_CORRUPTED',
        'Data chunk PNG tidak lengkap atau rusak.',
      );
    }

    if (!sawIhdr) {
      if (chunkType !== 'IHDR' || dataLen !== 13) {
        throw new FileInspectionError(
          'FILE_CORRUPTED',
          'Header IHDR PNG tidak valid.',
        );
      }
      sawIhdr = true;
    }

    if (METADATA_CHUNKS.has(chunkType)) {
      stripped = true;
    } else {
      keptChunks.push(buffer.subarray(offset, chunkEnd));
    }

    offset = chunkEnd;
    if (chunkType === 'IEND') {
      sawIend = true;
      break;
    }
  }

  if (!sawIhdr || !sawIend) {
    throw new FileInspectionError(
      'FILE_CORRUPTED',
      'Berkas PNG tidak lengkap (IHDR/IEND tidak ditemukan). Harap unggah ulang gambar.',
    );
  }

  return {
    buffer: stripped ? Buffer.concat(keptChunks) : buffer,
    stripped,
  };
}

export function inspectUploadedFile(params: {
  buffer: Buffer;
  fileName: string;
  declaredMimeType: string;
  isPublicPhoto: boolean;
}): FileInspectionResult {
  const { buffer, fileName, declaredMimeType, isPublicPhoto } = params;

  if (!buffer || buffer.length === 0) {
    throw new FileInspectionError('FILE_EMPTY', 'Berkas unggahan kosong.');
  }
  if (buffer.length > CAMPAIGN_UPLOAD_LIMITS.MAX_FILE_SIZE_BYTES) {
    throw new FileInspectionError(
      'FILE_TOO_LARGE',
      'Ukuran berkas melebihi batas maksimal 5 MB. Harap kompres berkas lalu unggah ulang.',
    );
  }

  const ext = path.extname(fileName.trim().toLowerCase());
  const expectedMimeFromExt = EXT_TO_MIME[ext];
  if (!expectedMimeFromExt || expectedMimeFromExt !== declaredMimeType) {
    throw new FileInspectionError(
      'FILE_MIME_EXTENSION_MISMATCH',
      `Ekstensi berkas (${ext || 'tanpa ekstensi'}) tidak cocok dengan tipe MIME ${declaredMimeType}.`,
    );
  }

  const detectedMimeType = detectMagicMimeType(buffer);
  if (!detectedMimeType || detectedMimeType !== declaredMimeType) {
    throw new FileInspectionError(
      'FILE_MAGIC_BYTES_MISMATCH',
      'Isi berkas tidak sesuai dengan format PDF, JPEG, atau PNG yang dipilih. Harap unggah berkas asli tanpa mengubah ekstensi.',
    );
  }

  if (isPublicPhoto && detectedMimeType === 'application/pdf') {
    throw new FileInspectionError(
      'PUBLIC_PHOTO_INVALID_FORMAT',
      'Foto publik kampanye hanya menerima format JPEG atau PNG.',
    );
  }

  let cleanedBuffer = buffer;
  let metadataStripped = false;

  if (detectedMimeType === 'application/pdf') {
    validatePdfBuffer(buffer);
  } else if (detectedMimeType === 'image/jpeg') {
    const res = stripJpegMetadata(buffer);
    if (isPublicPhoto) {
      cleanedBuffer = res.buffer;
      metadataStripped = res.stripped;
    }
  } else if (detectedMimeType === 'image/png') {
    const res = stripPngMetadata(buffer);
    if (isPublicPhoto) {
      cleanedBuffer = res.buffer;
      metadataStripped = res.stripped;
    }
  }

  const checksumSha256 = crypto
    .createHash('sha256')
    .update(cleanedBuffer)
    .digest('hex');

  return {
    detectedMimeType,
    cleanedBuffer,
    checksumSha256,
    metadataStripped,
  };
}
