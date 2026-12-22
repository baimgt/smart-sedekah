import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Model, Types } from 'mongoose';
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
  AuditLog,
  AuditLogDocument,
  AuthToken,
  AuthTokenDocument,
  Campaign,
  CampaignDocument,
  CampaignVersion,
  CampaignVersionDocument,
  Donation,
  DonationDocument,
  LedgerEntry,
  LedgerEntryDocument,
  OutboxEvent,
  OutboxEventDocument,
  StaffUser,
  StaffUserDocument,
  User,
  UserDocument,
} from '../src/database/schemas';
import { MailService } from '../src/mail/mail.service';
import {
  computeEmvCrc16Ccitt,
  verifyQrisCrc,
} from '../src/payments/qris-emvco.util';
import { ShopeePayGatewayService } from '../src/payments/shopeepay-gateway.service';

function makeValidStaticQris(): string {
  const body =
    '0002010102115204549953033605802ID5913SMART SEDEKAH6007JAKARTA6304';
  return body + computeEmvCrc16Ccitt(body);
}

describe('QRIS Merchant (ShopeePay Gateway + EMVCo Dynamic QRIS) — E2E', () => {
  let app: INestApplication;
  let mailService: MailService;
  let shopeeGateway: ShopeePayGatewayService;

  let userModel: Model<UserDocument>;
  let staffModel: Model<StaffUserDocument>;
  let authTokenModel: Model<AuthTokenDocument>;
  let auditModel: Model<AuditLogDocument>;
  let campaignModel: Model<CampaignDocument>;
  let versionModel: Model<CampaignVersionDocument>;
  let donationModel: Model<DonationDocument>;
  let ledgerModel: Model<LedgerEntryDocument>;
  let outboxModel: Model<OutboxEventDocument>;
  let mfaEncryptionKeyHex: string;

  const prevPaymentProvider = process.env.PAYMENT_PROVIDER;
  const prevQrisStatic = process.env.QRIS_STATIC;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.SEED_DEV_STAFF = 'false';
    process.env.PAYMENT_PROVIDER = 'shopeepay_gateway';
    process.env.QRIS_STATIC = makeValidStaticQris();
    process.env.QRIS_UNIQUE_CODE_ENABLED = 'true';

    const config = loadAppConfig();
    mfaEncryptionKeyHex = config.mfaEncryptionKeyHex;
    const mongoUri = await startMemoryReplSet();

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(mongoUri)],
    }).compile();

    app = moduleRef.createNestApplication();
    configureNestApp(app, config);
    await app.init();

    mailService = app.get(MailService);
    shopeeGateway = app.get(ShopeePayGatewayService);

    userModel = app.get<Model<UserDocument>>(getModelToken(User.name));
    staffModel = app.get<Model<StaffUserDocument>>(
      getModelToken(StaffUser.name),
    );
    authTokenModel = app.get<Model<AuthTokenDocument>>(
      getModelToken(AuthToken.name),
    );
    auditModel = app.get<Model<AuditLogDocument>>(getModelToken(AuditLog.name));
    campaignModel = app.get<Model<CampaignDocument>>(
      getModelToken(Campaign.name),
    );
    versionModel = app.get<Model<CampaignVersionDocument>>(
      getModelToken(CampaignVersion.name),
    );
    donationModel = app.get<Model<DonationDocument>>(
      getModelToken(Donation.name),
    );
    ledgerModel = app.get<Model<LedgerEntryDocument>>(
      getModelToken(LedgerEntry.name),
    );
    outboxModel = app.get<Model<OutboxEventDocument>>(
      getModelToken(OutboxEvent.name),
    );
  });

  afterAll(async () => {
    if (prevPaymentProvider === undefined) {
      delete process.env.PAYMENT_PROVIDER;
    } else {
      process.env.PAYMENT_PROVIDER = prevPaymentProvider;
    }
    if (prevQrisStatic === undefined) {
      delete process.env.QRIS_STATIC;
    } else {
      process.env.QRIS_STATIC = prevQrisStatic;
    }
    if (app) await app.close();
    await stopMemoryReplSet();
  });

  beforeEach(async () => {
    mailService.clearCapturedEmails();
    shopeeGateway.clearMockPayments();
    await Promise.all([
      userModel.deleteMany({}),
      staffModel.deleteMany({}),
      authTokenModel.deleteMany({}),
      auditModel.deleteMany({}),
      campaignModel.deleteMany({}),
      versionModel.deleteMany({}),
      donationModel.deleteMany({}),
      ledgerModel.deleteMany({}),
      outboxModel.deleteMany({}),
    ]);
  });

  it('membuat QRIS dinamis EMVCo + kode unik anti-kolisi, verifikasi otomatis anti-double-claim, SVG QR, dan fallback konfirmasi manual Keuangan', async () => {
    // 1. Cek /v1/health melaporkan provider shopeepay_gateway
    const health = await request(app.getHttpServer())
      .get('/v1/health')
      .expect(200);
    expect(health.body.paymentProvider).toBe('shopeepay_gateway');

    // 2. Buat 2 donatur & 1 staf Finance Maker + 1 kampanye aktif
    const createUser = async (email: string, name: string) => {
      await request(app.getHttpServer())
        .post('/v1/auth/register')
        .send({ email, password: 'Password123', displayName: name })
        .expect(201);
      const login = await request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ email, password: 'Password123' })
        .expect(200);
      return { id: login.body.user.id as string, token: login.body.accessToken as string };
    };

    const donor1 = await createUser('d1.qris@example.com', 'Donatur 1');
    const donor2 = await createUser('d2.qris@example.com', 'Donatur 2');

    const secret = generateTotpSecret();
    await staffModel.create({
      emailNormalized: 'fin.qris@smartsedekah.local',
      email: 'fin.qris@smartsedekah.local',
      displayName: 'Finance QRIS',
      passwordHash: hashPasswordArgon2id('StaffPass123!'),
      roles: ['FINANCE_MAKER'],
      status: 'ACTIVE',
      mfaEnabled: true,
      mfaSecretEncrypted: encryptMfaSecret(secret, mfaEncryptionKeyHex),
      sessionVersion: 1,
      lastActivityAt: new Date(),
    });
    const s1 = await request(app.getHttpServer())
      .post('/v1/admin/auth/login')
      .send({ email: 'fin.qris@smartsedekah.local', password: 'StaffPass123!' })
      .expect(200);
    const s2 = await request(app.getHttpServer())
      .post('/v1/admin/auth/mfa/verify')
      .send({ challengeToken: s1.body.challengeToken, code: generateTotpCode(secret) })
      .expect(200);
    const financeToken = s2.body.accessToken as string;

    const now = new Date();
    const endsAt = new Date(now.getTime() + 30 * 86400_000);
    const camp = await campaignModel.create({
      ownerId: new Types.ObjectId(donor1.id),
      slug: 'qris-merchant-campaign',
      submissionNumber: 'SS-2026-QRIS01',
      title: 'Bantuan Paket Pangan QRIS',
      category: 'SOSIAL',
      targetIdr: 5_000_000n,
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
      category: 'SOSIAL',
      organizerType: 'COMMUNITY',
      purpose: 'Bantuan sembako warga.',
      generalLocation: 'Bandung',
      beneficiaryRelation: 'Relawan',
      maskedBeneficiaryLabel: 'Warga RW 01',
      story: 'Pengadaan paket sembako untuk keluarga membutuhkan.',
      targetIdr: 5_000_000n,
      endsAt,
      budgetItems: [{ label: 'Sembako', amountIdr: 5_000_000n }],
      lockedAt: now,
      submittedAt: now,
      verifiedAt: now,
      verificationScope: DEFAULT_VERIFICATION_SCOPE,
    });
    camp.publicVersionId = ver._id;
    await camp.save();

    // 3. Dua donatur memesan nominal SAMA Rp50.000 -> kode unik berbeda agar tidak kolisi!
    const ord1 = await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${donor1.token}`)
      .set('Idempotency-Key', 'qris-idem-order-001')
      .send({ campaignId: String(camp._id), amountIdr: '50000' })
      .expect(201);

    const ord2 = await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${donor2.token}`)
      .set('Idempotency-Key', 'qris-idem-order-002')
      .send({ campaignId: String(camp._id), amountIdr: '50000' })
      .expect(201);

    expect(ord1.body.paymentProvider).toBe('SHOPEEPAY_GATEWAY');
    expect(ord1.body.checkoutUrl).toContain(`/pembayaran-qris/${ord1.body.id}`);
    expect(Number(ord1.body.uniqueCodeIdr)).toBeGreaterThanOrEqual(1);
    expect(ord1.body.grossIdr).not.toBe(ord2.body.grossIdr);
    expect(verifyQrisCrc(ord1.body.qrisPayload)).toBe(true);
    expect(verifyQrisCrc(ord2.body.qrisPayload)).toBe(true);
    expect(ord1.body.qrisDataUrl).toMatch(/^data:image\/png;base64,/);

    // SVG QRIS hanya boleh dibuka oleh pemilik donasi dan memiliki CORP cross-origin
    const svgRes = await request(app.getHttpServer())
      .get(`/v1/donations/${ord1.body.id}/qris.svg`)
      .set('Authorization', `Bearer ${donor1.token}`)
      .expect(200);
    expect(svgRes.headers['cross-origin-resource-policy']).toBe('cross-origin');
    const svgText = Buffer.isBuffer(svgRes.body)
      ? svgRes.body.toString('utf8')
      : String(svgRes.text || '');
    expect(svgText).toContain('<svg');

    await request(app.getHttpServer())
      .get(`/v1/donations/${ord1.body.id}/qris.svg`)
      .set('Authorization', `Bearer ${donor2.token}`)
      .expect(404);

    // 4. Cek status sebelum dibayar -> tetap PENDING
    const beforePay = await request(app.getHttpServer())
      .post(`/v1/donations/${ord1.body.id}/check-status`)
      .set('Authorization', `Bearer ${donor1.token}`)
      .send({})
      .expect(200);
    expect(beforePay.body.status).toBe('PENDING');

    // 5. Mutasi ShopeePay masuk untuk Order 1 -> check-status melunaskan & kredit tunggal!
    const gross1 = BigInt(ord1.body.grossIdr);
    shopeeGateway.setMockPaidPayment({
      amountIdr: gross1,
      transactionId: 'SP-TX-99001122',
      issuer: 'SeaBank',
    });

    const settled1 = await request(app.getHttpServer())
      .post(`/v1/donations/${ord1.body.id}/check-status`)
      .set('Authorization', `Bearer ${donor1.token}`)
      .send({})
      .expect(200);
    expect(settled1.body.status).toBe('SETTLEMENT');
    expect(settled1.body.receiptAvailable).toBe(true);
    expect(settled1.body.transactionId).toBe('SP-TX-99001122');

    // Cek ulang 2x -> tetap 1 entri ledger (0 kredit ganda)
    await request(app.getHttpServer())
      .post(`/v1/donations/${ord1.body.id}/check-status`)
      .set('Authorization', `Bearer ${donor1.token}`)
      .send({})
      .expect(200);
    expect(await ledgerModel.countDocuments({ campaignId: camp._id })).toBe(1);

    const campAfter1 = await campaignModel.findById(camp._id).lean();
    expect(BigInt(String(campAfter1!.raisedIdr))).toBe(gross1);

    // 6. Anti-double-claim tingkat DB: ID transaksi yang sama dipakai untuk Order 2 -> diabaikan!
    const gross2 = BigInt(ord2.body.grossIdr);
    shopeeGateway.setMockPaidPayment({
      amountIdr: gross2,
      transactionId: 'SP-TX-99001122', // duplikat dari Order 1!
      issuer: 'SeaBank',
    });
    const dupCheck = await request(app.getHttpServer())
      .post(`/v1/donations/${ord2.body.id}/check-status`)
      .set('Authorization', `Bearer ${donor2.token}`)
      .send({})
      .expect(200);
    expect(dupCheck.body.status).toBe('PENDING');

    // 7. Fallback konfirmasi manual oleh Keuangan (misal saat SHOPEE_TOKEN expired)
    // Tolak 409 jika memakai ID transaksi yang sudah diklaim Order 1
    await request(app.getHttpServer())
      .post(`/v1/admin/transactions/${ord2.body.id}/confirm-qris`)
      .set('Authorization', `Bearer ${financeToken}`)
      .send({
        merchantTransactionId: 'SP-TX-99001122',
        note: 'Mencoba pakai referensi duplikat dari transaksi lain',
      })
      .expect(409);

    // Berhasil 200 dengan ID transaksi merchant unik baru -> settlement + audit log
    const manualRes = await request(app.getHttpServer())
      .post(`/v1/admin/transactions/${ord2.body.id}/confirm-qris`)
      .set('Authorization', `Bearer ${financeToken}`)
      .send({
        merchantTransactionId: 'SP-TX-99002233',
        issuer: 'ShopeePay',
        note: 'Mutasi QRIS masuk cocok di aplikasi ShopeePay Partner',
      })
      .expect(200);
    expect(manualRes.body.status).toBe('SETTLEMENT');
    expect(manualRes.body.transactionId).toBe('SP-TX-99002233');

    const auditCount = await auditModel.countDocuments({
      action: 'MANUAL_QRIS_SETTLEMENT_CONFIRMED',
    });
    expect(auditCount).toBe(1);
  });
});
