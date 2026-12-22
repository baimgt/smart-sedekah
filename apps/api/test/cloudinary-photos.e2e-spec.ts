import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Model } from 'mongoose';
import request from 'supertest';
import { DEFAULT_VERIFICATION_SCOPE } from '@smart-sedekah/shared';
import { configureNestApp } from '../src/app.factory';
import { AppModule } from '../src/app.module';
import { hashPasswordArgon2id } from '../src/common/crypto/password.util';
import {
  encryptMfaSecret,
  generateTotpCode,
  generateTotpSecret,
} from '../src/common/crypto/totp.util';
import { loadAppConfig } from '../src/config/env';
import {
  startMemoryReplSet,
  stopMemoryReplSet,
} from '../src/database/mongo-memory.util';
import {
  Campaign,
  CampaignDocument,
  CampaignVersion,
  CampaignVersionDocument,
  StaffUser,
  StaffUserDocument,
  User,
  UserDocument,
} from '../src/database/schemas';
import { CloudinaryService } from '../src/storage/cloudinary.service';

// PNG 1x1 piksel valid (magic bytes + IHDR + IDAT + IEND)
const MINIMAL_VALID_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
);

describe('Cloudinary Campaign Public Photos & Detail API — E2E', () => {
  let app: INestApplication;
  let cloudinaryService: CloudinaryService;
  let userModel: Model<UserDocument>;
  let staffModel: Model<StaffUserDocument>;
  let campaignModel: Model<CampaignDocument>;
  let versionModel: Model<CampaignVersionDocument>;
  let mfaEncryptionKeyHex: string;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.SEED_DEV_STAFF = 'false';

    const config = loadAppConfig();
    mfaEncryptionKeyHex = config.mfaEncryptionKeyHex;
    const mongoUri = await startMemoryReplSet();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(mongoUri)],
    }).compile();

    app = moduleRef.createNestApplication();
    configureNestApp(app, config);
    await app.init();

    cloudinaryService = app.get(CloudinaryService);
    userModel = app.get<Model<UserDocument>>(getModelToken(User.name));
    staffModel = app.get<Model<StaffUserDocument>>(getModelToken(StaffUser.name));
    campaignModel = app.get<Model<CampaignDocument>>(
      getModelToken(Campaign.name),
    );
    versionModel = app.get<Model<CampaignVersionDocument>>(
      getModelToken(CampaignVersion.name),
    );
  });

  afterAll(async () => {
    cloudinaryService.setMockUploader(null);
    if (app) await app.close();
    await stopMemoryReplSet();
  });

  beforeEach(async () => {
    cloudinaryService.setMockUploader(null);
    await Promise.all([
      userModel.deleteMany({}),
      staffModel.deleteMany({}),
      campaignModel.deleteMany({}),
      versionModel.deleteMany({}),
    ]);
  });

  it('mengunggah foto sampul kampanye aktif ke Cloudinary, tampil di katalog & detail publik, lalu dapat dihapus oleh Admin', async () => {
    const uploadedCalls: Array<{ folder: string; publicId: string; mimeType: string }> = [];
    cloudinaryService.setMockUploader(async ({ folder, publicId, mimeType }) => {
      uploadedCalls.push({ folder, publicId, mimeType });
      return {
        secureUrl: `https://res.cloudinary.com/demo-cloud/image/upload/v1735000000/${folder}/${publicId}.png`,
        publicId: `${folder}/${publicId}`,
      };
    });

    // Health melaporkan mediaStorageProvider = cloudinary
    const health = await request(app.getHttpServer())
      .get('/v1/health')
      .expect(200);
    expect(health.body.mediaStorageProvider).toBe('cloudinary');

    const loginStaff = async (email: string, role: 'ADMIN' | 'VERIFIER') => {
      const secret = generateTotpSecret();
      await staffModel.create({
        emailNormalized: email,
        email,
        displayName: role,
        passwordHash: hashPasswordArgon2id('StaffPass123!'),
        roles: [role],
        status: 'ACTIVE',
        mfaEnabled: true,
        mfaSecretEncrypted: encryptMfaSecret(secret, mfaEncryptionKeyHex),
        sessionVersion: 1,
        lastActivityAt: new Date(),
      });
      const s1 = await request(app.getHttpServer())
        .post('/v1/admin/auth/login')
        .send({ email, password: 'StaffPass123!' })
        .expect(200);
      const s2 = await request(app.getHttpServer())
        .post('/v1/admin/auth/mfa/verify')
        .send({
          challengeToken: s1.body.challengeToken,
          code: generateTotpCode(secret),
        })
        .expect(200);
      return s2.body.accessToken as string;
    };

    const adminToken = await loginStaff('admin.cloud@smartsedekah.local', 'ADMIN');
    const verifierToken = await loginStaff(
      'verif.cloud@smartsedekah.local',
      'VERIFIER',
    );

    const owner = await userModel.create({
      emailNormalized: 'owner.cloud@example.com',
      email: 'owner.cloud@example.com',
      displayName: 'Pemilik Kampanye',
      passwordHash: hashPasswordArgon2id('OwnerPass123!'),
      roles: ['DONOR', 'CAMPAIGNER'],
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      sessionVersion: 1,
    });

    const now = new Date();
    const endsAt = new Date(now.getTime() + 30 * 86400_000);
    const camp = await campaignModel.create({
      ownerId: owner._id,
      slug: 'kampanye-cloudinary-demo',
      submissionNumber: 'SS-2026-CLD01',
      title: 'Renovasi Perpustakaan Warga Desa',
      category: 'PENDIDIKAN',
      targetIdr: 10_000_000n,
      endsAt,
      status: 'ACTIVE',
      version: 1,
      raisedIdr: 0n,
      paidOutIdr: 0n,
      approvedAt: now,
      verificationScope: DEFAULT_VERIFICATION_SCOPE,
    });
    const ver = await versionModel.create({
      campaignId: camp._id,
      version: 1,
      title: camp.title,
      category: 'PENDIDIKAN',
      organizerType: 'COMMUNITY',
      purpose: 'Renovasi atap dan rak buku perpustakaan warga.',
      generalLocation: 'Makassar',
      beneficiaryRelation: 'Relawan Pendidikan',
      maskedBeneficiaryLabel: 'Anak-anak RW 03',
      story: 'Membantu perbaikan ruang baca anak agar aman dan nyaman digunakan.',
      targetIdr: 10_000_000n,
      endsAt,
      budgetItems: [{ label: 'Bahan bangunan & rak buku', amountIdr: 10_000_000n }],
      lockedAt: now,
      submittedAt: now,
      verifiedAt: now,
      verificationScope: DEFAULT_VERIFICATION_SCOPE,
    });
    camp.publicVersionId = ver._id;
    await camp.save();

    // Verifikator ditolak (403) saat mencoba unggah foto publik
    await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${String(camp._id)}/photos?fileName=sampul.png`)
      .set('Authorization', `Bearer ${verifierToken}`)
      .set('Content-Type', 'image/png')
      .send(MINIMAL_VALID_PNG)
      .expect(403);

    // Admin mengunggah foto sampul -> langsung ke Cloudinary
    const uploadRes = await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${String(camp._id)}/photos?fileName=sampul.png`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('Content-Type', 'image/png')
      .send(MINIMAL_VALID_PNG)
      .expect(200);

    expect(uploadRes.body.storageDriver).toBe('cloudinary');
    expect(uploadRes.body.url).toMatch(
      /^https:\/\/res\.cloudinary\.com\/demo-cloud\/image\/upload\//,
    );
    expect(uploadedCalls).toHaveLength(1);
    expect(uploadedCalls[0].folder).toBe('smart-sedekah/campaigns');

    // Detail kampanye publik dan katalog langsung menampilkan URL Cloudinary
    const pubDetail = await request(app.getHttpServer())
      .get('/v1/campaigns/kampanye-cloudinary-demo')
      .expect(200);
    expect(pubDetail.body.publicPhotos).toEqual([{ url: uploadRes.body.url }]);

    const pubList = await request(app.getHttpServer())
      .get('/v1/campaigns')
      .expect(200);
    expect(pubList.body.items[0].publicPhotos).toEqual([
      { url: uploadRes.body.url },
    ]);

    // Admin menghapus foto publik -> hilang dari detail publik
    await request(app.getHttpServer())
      .delete(`/v1/admin/campaigns/${String(camp._id)}/photos`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ url: uploadRes.body.url })
      .expect(200);

    const afterDelete = await request(app.getHttpServer())
      .get('/v1/campaigns/kampanye-cloudinary-demo')
      .expect(200);
    expect(afterDelete.body.publicPhotos).toEqual([]);
  });
});
