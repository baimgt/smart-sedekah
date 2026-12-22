import { Inject, Injectable, Logger } from '@nestjs/common';
import * as crypto from 'node:crypto';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';

export interface CloudinaryUploadResult {
  secureUrl: string;
  publicId: string;
  width?: number;
  height?: number;
  format?: string;
}

type MockUploaderFn = (params: {
  buffer: Buffer;
  mimeType: string;
  folder: string;
  publicId: string;
}) => Promise<CloudinaryUploadResult>;

/**
 * Menghitung tanda tangan SHA-1 resmi Cloudinary Signed Upload API.
 * Parameter non-kosong diurutkan secara alfabetis (tanpa file, api_key, resource_type, cloud_name)
 * lalu digabungkan dengan API Secret.
 */
export function computeCloudinarySignature(
  params: Record<string, string | number | boolean | undefined>,
  apiSecret: string,
): string {
  const pairs = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${String(value)}`);

  return crypto
    .createHash('sha1')
    .update(`${pairs.join('&')}${apiSecret}`)
    .digest('hex');
}

/**
 * Mengekstrak public_id dari URL Cloudinary standar:
 * https://res.cloudinary.com/<cloud>/image/upload/v123456/folder/name.jpg -> folder/name
 */
export function extractCloudinaryPublicIdFromUrl(
  url: string,
  expectedCloudName?: string,
): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== 'res.cloudinary.com') return null;
    const segments = parsed.pathname.split('/').filter(Boolean);
    // Format: [cloudName, 'image', 'upload', ('v12345'?), ...publicIdParts]
    if (segments.length < 4) return null;
    const [cloudName, resourceType, deliveryType, ...rest] = segments;
    if (expectedCloudName && cloudName !== expectedCloudName) return null;
    if (resourceType !== 'image' || deliveryType !== 'upload') return null;

    const afterVersion =
      rest.length > 0 && /^v\d+$/.test(rest[0]) ? rest.slice(1) : rest;
    if (afterVersion.length === 0) return null;

    const joined = decodeURIComponent(afterVersion.join('/'));
    return joined.replace(/\.[a-zA-Z0-9]+$/, '');
  } catch {
    return null;
  }
}

/**
 * Klien Signed Upload REST API untuk Cloudinary (khusus foto publik kampanye & transparansi).
 * KTP, surat resmi, proposal, dan dokumen privat TIDAK PERNAH diunggah ke Cloudinary.
 */
@Injectable()
export class CloudinaryService {
  private readonly logger = new Logger(CloudinaryService.name);
  private mockUploader: MockUploaderFn | null = null;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get isConfigured(): boolean {
    if (this.mockUploader) return true;
    return Boolean(
      this.config.cloudinaryCloudName &&
        this.config.cloudinaryApiKey &&
        this.config.cloudinaryApiSecret,
    );
  }

  get baseFolder(): string {
    return this.config.cloudinaryFolder || 'smart-sedekah';
  }

  setMockUploader(fn: MockUploaderFn | null): void {
    this.mockUploader = fn;
  }

  async uploadPublicImage(params: {
    buffer: Buffer;
    mimeType: string;
    folderSuffix: string;
    publicId: string;
  }): Promise<CloudinaryUploadResult> {
    const folder = `${this.baseFolder}/${params.folderSuffix}`.replace(
      /\/+/g,
      '/',
    );
    const cleanPublicId = params.publicId
      .replace(/^\/+|\/+$/g, '')
      .replace(/[^a-zA-Z0-9/_-]/g, '_');

    if (this.mockUploader) {
      return this.mockUploader({
        buffer: params.buffer,
        mimeType: params.mimeType,
        folder,
        publicId: cleanPublicId,
      });
    }

    if (!this.isConfigured) {
      throw new Error(
        'Cloudinary belum dikonfigurasi (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET).',
      );
    }

    const dataUri = `data:${params.mimeType};base64,${params.buffer.toString('base64')}`;
    const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(this.config.cloudinaryCloudName)}/image/upload`;

    const sendSignedUpload = async (timestampSec: number) => {
      const signature = computeCloudinarySignature(
        {
          folder,
          overwrite: 'true',
          public_id: cleanPublicId,
          timestamp: timestampSec,
        },
        this.config.cloudinaryApiSecret,
      );
      const form = new FormData();
      form.append('file', dataUri);
      form.append('api_key', this.config.cloudinaryApiKey);
      form.append('timestamp', String(timestampSec));
      form.append('folder', folder);
      form.append('public_id', cleanPublicId);
      form.append('overwrite', 'true');
      form.append('signature', signature);
      const res = await fetch(endpoint, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(25_000),
      });
      const body = (await res.json().catch(() => ({}))) as {
        secure_url?: string;
        public_id?: string;
        width?: number;
        height?: number;
        format?: string;
        error?: { message?: string };
      };
      return { res, body };
    };

    let { res, body } = await sendSignedUpload(Math.floor(Date.now() / 1000));

    // Jika jam OS lokal melenceng >1 jam dari UTC, Cloudinary menolak dengan "Stale request".
    // Coba ulang sekali menggunakan header Date UTC resmi dari respons Cloudinary.
    if (
      !res.ok &&
      typeof body.error?.message === 'string' &&
      body.error.message.toLowerCase().includes('stale request')
    ) {
      const serverDateHeader = res.headers.get('date');
      const serverMs = serverDateHeader ? Date.parse(serverDateHeader) : NaN;
      if (Number.isFinite(serverMs)) {
        this.logger.warn(
          'Jam OS lokal selisih >1 jam dari server Cloudinary; mengulang unggahan dengan timestamp UTC Cloudinary.',
        );
        ({ res, body } = await sendSignedUpload(Math.floor(serverMs / 1000)));
      }
    }

    if (!res.ok || !body.secure_url) {
      const msg =
        body.error?.message || `Cloudinary mengembalikan HTTP ${res.status}`;
      this.logger.error(`Unggah foto ke Cloudinary gagal: ${msg}`);
      throw new Error(`Gagal mengunggah gambar ke Cloudinary: ${msg}`);
    }

    this.logger.log(
      `Foto publik berhasil diunggah ke Cloudinary: ${body.public_id}`,
    );

    return {
      secureUrl: body.secure_url,
      publicId: body.public_id || `${folder}/${cleanPublicId}`,
      width: body.width,
      height: body.height,
      format: body.format,
    };
  }

  async destroyPublicImageByUrl(url: string): Promise<boolean> {
    if (this.mockUploader) {
      return true;
    }
    if (!this.isConfigured) {
      return false;
    }
    const publicId = extractCloudinaryPublicIdFromUrl(
      url,
      this.config.cloudinaryCloudName,
    );
    if (!publicId) {
      return false;
    }

    try {
      const timestamp = Math.floor(Date.now() / 1000);
      const signature = computeCloudinarySignature(
        { public_id: publicId, timestamp },
        this.config.cloudinaryApiSecret,
      );

      const form = new FormData();
      form.append('public_id', publicId);
      form.append('api_key', this.config.cloudinaryApiKey);
      form.append('timestamp', String(timestamp));
      form.append('signature', signature);

      const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(this.config.cloudinaryCloudName)}/image/destroy`;
      const res = await fetch(endpoint, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(15_000),
      });
      return res.ok;
    } catch (err) {
      this.logger.warn(
        `Gagal menghapus aset Cloudinary ${publicId}: ${err instanceof Error ? err.message : String(err)}`,
      );
      return false;
    }
  }
}
