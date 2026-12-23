import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import { CloudinaryService } from './cloudinary.service';

const AES_IV_LENGTH = 12;
const AES_TAG_LENGTH = 16;

export function resolvePublicMediaUrl(keyOrUrl: string): string {
  const trimmed = (keyOrUrl || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  return `/v1/public/media/${trimmed}`;
}

function assertSafeKey(key: string): string {
  const normalized = key.replace(/\\/g, '/').trim();
  if (
    !normalized ||
    normalized.startsWith('/') ||
    normalized.includes('..') ||
    !/^[a-zA-Z0-9/_\-.]+$/.test(normalized)
  ) {
    throw new Error(`Kunci objek penyimpanan tidak valid: ${key}`);
  }
  return normalized;
}

@Injectable()
export class ObjectStorageService {
  private readonly logger = new Logger(ObjectStorageService.name);
  private readonly s3Client: S3Client | null;
  private readonly encryptionKey: Buffer;
  private bucketsInitialized = false;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly cloudinaryService: CloudinaryService,
  ) {
    this.encryptionKey = Buffer.from(config.storageEncryptionKeyHex, 'hex');
    if (this.encryptionKey.length !== 32) {
      throw new Error('STORAGE_ENCRYPTION_KEY harus tepat 32 byte (64 hex)');
    }

    if (config.storageDriver === 's3') {
      this.s3Client = new S3Client({
        endpoint: config.s3Endpoint,
        region: config.s3Region,
        forcePathStyle: true,
        credentials: {
          accessKeyId: config.s3AccessKeyId,
          secretAccessKey: config.s3SecretAccessKey,
        },
      });
    } else {
      this.s3Client = null;
    }
  }

  private encryptBuffer(plain: Buffer): Buffer {
    const iv = crypto.randomBytes(AES_IV_LENGTH);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
    const tag = cipher.getAuthTag();
    return Buffer.concat([iv, tag, encrypted]);
  }

  private decryptBuffer(ciphertext: Buffer): Buffer {
    if (ciphertext.length < AES_IV_LENGTH + AES_TAG_LENGTH) {
      throw new Error('Payload penyimpanan terenkripsi rusak');
    }
    const iv = ciphertext.subarray(0, AES_IV_LENGTH);
    const tag = ciphertext.subarray(
      AES_IV_LENGTH,
      AES_IV_LENGTH + AES_TAG_LENGTH,
    );
    const encrypted = ciphertext.subarray(AES_IV_LENGTH + AES_TAG_LENGTH);
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      this.encryptionKey,
      iv,
    );
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]);
  }

  private async ensureS3Buckets(): Promise<void> {
    if (!this.s3Client || this.bucketsInitialized) return;
    for (const bucket of [
      this.config.s3PrivateBucket,
      this.config.s3PublicBucket,
    ]) {
      try {
        await this.s3Client.send(new HeadBucketCommand({ Bucket: bucket }));
      } catch {
        try {
          await this.s3Client.send(new CreateBucketCommand({ Bucket: bucket }));
        } catch (err) {
          this.logger.warn(
            `Bucket ${bucket} gagal dibuat otomatis: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    }
    this.bucketsInitialized = true;
  }

  private localPath(
    area: 'quarantine' | 'private' | 'public',
    key: string,
  ): string {
    const safeKey = assertSafeKey(key);
    const baseDir = path.resolve(this.config.storageLocalDir, area);
    const targetPath = path.resolve(baseDir, safeKey);
    if (!targetPath.startsWith(baseDir + path.sep) && targetPath !== baseDir) {
      throw new Error('Path traversal ditolak');
    }
    return targetPath;
  }

  async putQuarantine(key: string, rawBuffer: Buffer): Promise<void> {
    const safeKey = assertSafeKey(key);
    const encrypted = this.encryptBuffer(rawBuffer);

    if (this.s3Client) {
      await this.ensureS3Buckets();
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.config.s3PrivateBucket,
          Key: `quarantine/${safeKey}`,
          Body: encrypted,
          ContentType: 'application/octet-stream',
        }),
      );
      return;
    }

    const filePath = this.localPath('quarantine', safeKey);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, encrypted);
  }

  async deleteQuarantine(key: string): Promise<void> {
    const safeKey = assertSafeKey(key);
    if (this.s3Client) {
      await this.ensureS3Buckets();
      await this.s3Client
        .send(
          new DeleteObjectCommand({
            Bucket: this.config.s3PrivateBucket,
            Key: `quarantine/${safeKey}`,
          }),
        )
        .catch(() => undefined);
      return;
    }

    const filePath = this.localPath('quarantine', safeKey);
    await fs.rm(filePath, { force: true }).catch(() => undefined);
  }

  async promoteToPrivateEncrypted(
    quarantineKey: string,
    privateKey: string,
    rawBuffer: Buffer,
  ): Promise<void> {
    const safePrivateKey = assertSafeKey(privateKey);
    const encrypted = this.encryptBuffer(rawBuffer);

    if (this.s3Client) {
      await this.ensureS3Buckets();
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.config.s3PrivateBucket,
          Key: `private/${safePrivateKey}`,
          Body: encrypted,
          ContentType: 'application/octet-stream',
          Metadata: { encrypted: 'aes-256-gcm' },
        }),
      );
      await this.deleteQuarantine(quarantineKey);
      return;
    }

    const filePath = this.localPath('private', safePrivateKey);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, encrypted);
    await this.deleteQuarantine(quarantineKey);
  }

  async readPrivateDecrypted(privateKey: string): Promise<Buffer> {
    const safePrivateKey = assertSafeKey(privateKey);
    let encrypted: Buffer;

    if (this.s3Client) {
      await this.ensureS3Buckets();
      const res = await this.s3Client.send(
        new GetObjectCommand({
          Bucket: this.config.s3PrivateBucket,
          Key: `private/${safePrivateKey}`,
        }),
      );
      const bytes = await res.Body?.transformToByteArray();
      if (!bytes) {
        throw new Error('Objek privat tidak ditemukan di penyimpanan S3');
      }
      encrypted = Buffer.from(bytes);
    } else {
      const filePath = this.localPath('private', safePrivateKey);
      encrypted = await fs.readFile(filePath);
    }

    return this.decryptBuffer(encrypted);
  }

  async deletePrivateObject(privateKey: string): Promise<void> {
    const safeKey = assertSafeKey(privateKey);
    if (this.s3Client) {
      await this.ensureS3Buckets();
      await this.s3Client
        .send(
          new DeleteObjectCommand({
            Bucket: this.config.s3PrivateBucket,
            Key: `private/${safeKey}`,
          }),
        )
        .catch(() => undefined);
      return;
    }
    const filePath = this.localPath('private', safeKey);
    await fs.rm(filePath, { force: true }).catch(() => undefined);
  }

  get publicMediaDriver(): 'cloudinary' | 's3' | 'local' {
    if (this.cloudinaryService.isConfigured) return 'cloudinary';
    return this.s3Client ? 's3' : 'local';
  }

  /**
   * Hanya untuk turunan foto publik kampanye / laporan transparansi yang TELAH disetujui (PRD 6.1).
   * Jika Cloudinary terkonfigurasi, mengunggah ke Cloudinary dan mengembalikan URL https://res.cloudinary.com/...
   * Jika belum, menyimpan ke bucket publik S3 atau disk lokal dan mengembalikan kunci approved/...
   */
  async putPublicDerivative(
    publicKey: string,
    rawBuffer: Buffer,
    mimeType: string,
  ): Promise<string> {
    const safeKey = assertSafeKey(publicKey);
    if (!safeKey.startsWith('approved/')) {
      throw new Error('Turunan publik wajib menggunakan prefiks approved/');
    }

    if (this.cloudinaryService.isConfigured) {
      const folderSuffix = safeKey.startsWith('approved/usage/')
        ? 'usage-reports'
        : safeKey.startsWith('approved/avatars/')
          ? 'avatars'
          : 'campaigns';
      const withoutPrefix = safeKey
        .replace(/^approved\/(usage\/|avatars\/)?/, '')
        .replace(/\.[a-zA-Z0-9]+$/, '');
      const publicId = withoutPrefix.replace(/\//g, '_');
      const uploaded = await this.cloudinaryService.uploadPublicImage({
        buffer: rawBuffer,
        mimeType,
        folderSuffix,
        publicId,
      });
      return uploaded.secureUrl;
    }

    if (this.s3Client) {
      await this.ensureS3Buckets();
      await this.s3Client.send(
        new PutObjectCommand({
          Bucket: this.config.s3PublicBucket,
          Key: safeKey,
          Body: rawBuffer,
          ContentType: mimeType,
        }),
      );
      return safeKey;
    }

    const filePath = this.localPath('public', safeKey);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, rawBuffer);
    return safeKey;
  }

  async deletePublicDerivative(keyOrUrl: string): Promise<void> {
    const trimmed = (keyOrUrl || '').trim();
    if (!trimmed) return;
    if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
      await this.cloudinaryService.destroyPublicImageByUrl(trimmed);
      return;
    }
    if (!trimmed.startsWith('approved/')) return;
    const safeKey = assertSafeKey(trimmed);
    if (this.s3Client) {
      await this.ensureS3Buckets();
      await this.s3Client
        .send(
          new DeleteObjectCommand({
            Bucket: this.config.s3PublicBucket,
            Key: safeKey,
          }),
        )
        .catch(() => undefined);
      return;
    }
    const filePath = this.localPath('public', safeKey);
    await fs.rm(filePath, { force: true }).catch(() => undefined);
  }

  async readPublicDerivative(publicKey: string): Promise<Buffer | null> {
    const safeKey = assertSafeKey(publicKey);
    if (!safeKey.startsWith('approved/')) {
      return null;
    }

    if (this.s3Client) {
      await this.ensureS3Buckets();
      try {
        const res = await this.s3Client.send(
          new GetObjectCommand({
            Bucket: this.config.s3PublicBucket,
            Key: safeKey,
          }),
        );
        const bytes = await res.Body?.transformToByteArray();
        return bytes ? Buffer.from(bytes) : null;
      } catch {
        return null;
      }
    }

    try {
      const filePath = this.localPath('public', safeKey);
      return await fs.readFile(filePath);
    } catch {
      return null;
    }
  }

  /**
   * Khusus pembersihan pengujian (NODE_ENV === 'test').
   */
  async clearLocalTestStorage(): Promise<void> {
    if (this.config.nodeEnv === 'test' && !this.s3Client) {
      await fs
        .rm(this.config.storageLocalDir, { recursive: true, force: true })
        .catch(() => undefined);
    }
  }
}
