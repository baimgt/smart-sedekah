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
  Notification,
  NotificationDocument,
  OutboxEvent,
  OutboxEventDocument,
  PaymentEvent,
  PaymentEventDocument,
  StaffUser,
  StaffUserDocument,
  User,
  UserDocument,
} from '../src/database/schemas';
import { MailService } from '../src/mail/mail.service';
import { MidtransService } from '../src/payments/midtrans.service';
import { computeMidtransSignatureKey } from '../src/payments/midtrans.util';

describe('Sprint 3 Donasi & Midtrans (U02–U05, A03, Webhook & Buku Transaksi) — E2E', () => {
  let app: INestApplication;
  let mailService: MailService;
  let midtransService: MidtransService;

  let userModel: Model<UserDocument>;
  let staffModel: Model<StaffUserDocument>;
  let authTokenModel: Model<AuthTokenDocument>;
  let auditModel: Model<AuditLogDocument>;
  let campaignModel: Model<CampaignDocument>;
  let versionModel: Model<CampaignVersionDocument>;
  let donationModel: Model<DonationDocument>;
  let paymentEventModel: Model<PaymentEventDocument>;
  let ledgerModel: Model<LedgerEntryDocument>;
  let outboxModel: Model<OutboxEventDocument>;
  let notificationModel: Model<NotificationDocument>;
  let mfaEncryptionKeyHex: string;

  const createVerifiedUser = async (email: string, displayName: string) => {
    await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({ email, password: 'Password123', displayName })
      .expect(201);
    const verifyMail = mailService.getCapturedEmails({
      to: email.toLowerCase(),
      purpose: 'EMAIL_VERIFY',
    })[0];
    await request(app.getHttpServer())
      .post('/v1/auth/verify-email')
      .send({ token: verifyMail.token })
      .expect(200);
    const loginRes = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email, password: 'Password123' })
      .expect(200);
    return {
      user: loginRes.body.user,
      token: loginRes.body.accessToken as string,
    };
  };

  const createStaff = async (params: {
    email: string;
    displayName: string;
    roles: ('VERIFIER' | 'ADMIN' | 'FINANCE_MAKER' | 'FINANCE_APPROVER')[];
  }) => {
    const secret = generateTotpSecret();
    await staffModel.create({
      emailNormalized: params.email.toLowerCase(),
      email: params.email.toLowerCase(),
      displayName: params.displayName,
      passwordHash: hashPasswordArgon2id('StaffPass123!'),
      roles: params.roles,
      status: 'ACTIVE',
      mfaEnabled: true,
      mfaSecretEncrypted: encryptMfaSecret(secret, mfaEncryptionKeyHex),
      sessionVersion: 1,
      lastActivityAt: new Date(),
    });
    const step1 = await request(app.getHttpServer())
      .post('/v1/admin/auth/login')
      .send({ email: params.email, password: 'StaffPass123!' })
      .expect(200);
    const step2 = await request(app.getHttpServer())
      .post('/v1/admin/auth/mfa/verify')
      .send({
        challengeToken: step1.body.challengeToken,
        code: generateTotpCode(secret),
      })
      .expect(200);
    return step2.body.accessToken as string;
  };

  const seedActiveCampaign = async (
    ownerId: string,
    targetIdr = 1_000_000n,
  ) => {
    const now = new Date();
    const endsAt = new Date(now.getTime() + 20 * 24 * 60 * 60 * 1000);
    const campaign = await campaignModel.create({
      ownerId: new Types.ObjectId(ownerId),
      slug: `air-bersih-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      submissionNumber: `SS-2026-${Math.random().toString(16).slice(2, 8).toUpperCase()}`,
      title: 'Air Bersih Warga Desa Sukamaju',
      category: 'INFRASTRUKTUR',
      targetIdr,
      endsAt,
      status: 'ACTIVE',
      version: 1,
      raisedIdr: 0n,
      paidOutIdr: 0n,
      approvedAt: now,
      verificationScope: DEFAULT_VERIFICATION_SCOPE,
    });
    const version = await versionModel.create({
      campaignId: campaign._id,
      version: 1,
      title: campaign.title,
      category: 'INFRASTRUKTUR',
      organizerType: 'COMMUNITY',
      purpose: 'Pembangunan pompa air dan pipa untuk 40 KK',
      generalLocation: 'Kecamatan Sukamaju',
      beneficiaryRelation: 'Pengurus RT 04',
      maskedBeneficiaryLabel: 'Warga RT 04 (40 KK)',
      story: 'Pembangunan pompa air dan pipa distribusi untuk warga.',
      targetIdr,
      endsAt,
      budgetItems: [{ label: 'Pompa & pipa', amountIdr: targetIdr }],
      lockedAt: now,
      submittedAt: now,
      verifiedAt: now,
      verificationScope: DEFAULT_VERIFICATION_SCOPE,
    });
    campaign.publicVersionId = version._id;
    await campaign.save();
    return campaign;
  };

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    process.env.SEED_DEV_STAFF = 'false';
    process.env.PAYMENT_PROVIDER = 'midtrans';
    process.env.MIDTRANS_DRIVER = 'mock';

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
    midtransService = app.get(MidtransService);

    userModel = app.get<Model<UserDocument>>(getModelToken(User.name));
    staffModel = app.get<Model<StaffUserDocument>>(getModelToken(StaffUser.name));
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
    paymentEventModel = app.get<Model<PaymentEventDocument>>(
      getModelToken(PaymentEvent.name),
    );
    ledgerModel = app.get<Model<LedgerEntryDocument>>(
      getModelToken(LedgerEntry.name),
    );
    outboxModel = app.get<Model<OutboxEventDocument>>(
      getModelToken(OutboxEvent.name),
    );
    notificationModel = app.get<Model<NotificationDocument>>(
      getModelToken(Notification.name),
    );
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    await stopMemoryReplSet();
  });

  beforeEach(async () => {
    mailService.clearCapturedEmails();
    midtransService.clearMockStore();
    await Promise.all([
      userModel.deleteMany({}),
      staffModel.deleteMany({}),
      authTokenModel.deleteMany({}),
      auditModel.deleteMany({}),
      campaignModel.deleteMany({}),
      versionModel.deleteMany({}),
      donationModel.deleteMany({}),
      paymentEventModel.deleteMany({}),
      ledgerModel.deleteMany({}),
      outboxModel.deleteMany({}),
      notificationModel.deleteMany({}),
    ]);
  });

  it('U03, U04 & U05 — idempotency checkout (order sama vs 409 payload beda), anonim tersembunyi di API penggalang, bukti PDF setelah settlement & isolasi antar pemilik', async () => {
    const campaigner = await createVerifiedUser(
      'yusuf@example.com',
      'Yusuf Penggalang',
    );
    const rani = await createVerifiedUser('rani@example.com', 'Rani Donatur');
    const otherDonor = await createVerifiedUser(
      'budi.donor@example.com',
      'Budi Donatur Lain',
    );
    const campaign = await seedActiveCampaign(campaigner.user.id, 1_000_000n);

    // 1. Validasi U03: tolak Rp0, pecahan, atau tanpa Idempotency-Key
    await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${rani.token}`)
      .send({ campaignId: String(campaign._id), amountIdr: '25000' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${rani.token}`)
      .set('Idempotency-Key', 'idem-invalid-min-001')
      .send({ campaignId: String(campaign._id), amountIdr: '0' })
      .expect(400);

    await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${rani.token}`)
      .set('Idempotency-Key', 'idem-invalid-frac-001')
      .send({ campaignId: String(campaign._id), amountIdr: '25000.50' })
      .expect(400);

    // 2. U04 Idempotency: dua ketukan dengan kunci & isi sama menghasilkan SATU orderId
    const idemKey = 'idem-rani-order-0001';
    const firstOrder = await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${rani.token}`)
      .set('Idempotency-Key', idemKey)
      .send({
        campaignId: String(campaign._id),
        amountIdr: '50000',
        anonymous: true,
        message: 'Semoga sumur air bersih segera mengalir',
      })
      .expect(201);

    const secondTap = await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${rani.token}`)
      .set('Idempotency-Key', idemKey)
      .send({
        campaignId: String(campaign._id),
        amountIdr: '50000',
        anonymous: true,
        message: 'Semoga sumur air bersih segera mengalir',
      })
      .expect(201);

    expect(secondTap.body.orderId).toBe(firstOrder.body.orderId);
    expect(secondTap.body.id).toBe(firstOrder.body.id);
    expect(secondTap.body.checkoutUrl).toBeTruthy();
    expect(
      await donationModel.countDocuments({
        donorId: new Types.ObjectId(rani.user.id),
      }),
    ).toBe(1);

    // 3. Kunci idempotensi sama dengan isi BERBEDA menghasilkan 409 Conflict (PRD 6.3)
    const conflictRes = await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${rani.token}`)
      .set('Idempotency-Key', idemKey)
      .send({
        campaignId: String(campaign._id),
        amountIdr: '100000',
        anonymous: true,
      })
      .expect(409);
    expect(conflictRes.body.code).toBe('IDEMPOTENCY_KEY_CONFLICT');

    // 4. Sebelum settlement: bukti belum terbit (400) & status tetap PENDING ("Menunggu konfirmasi")
    const donationId = firstOrder.body.id as string;
    const orderId = firstOrder.body.orderId as string;

    await request(app.getHttpServer())
      .get(`/v1/donations/${donationId}/receipt`)
      .set('Authorization', `Bearer ${rani.token}`)
      .expect(400);

    // 5. Settlement sah melalui webhook bertanda tangan Midtrans -> bukti terbit & PDF valid
    const grossStr = '50000.00';
    const txId = 'midtrans-tx-rani-001';
    midtransService.setMockStatus(orderId, {
      order_id: orderId,
      transaction_id: txId,
      status_code: '200',
      transaction_status: 'settlement',
      fraud_status: 'accept',
      payment_type: 'qris',
      gross_amount: grossStr,
      currency: 'IDR',
      settlement_time: new Date().toISOString(),
    });
    const sig = computeMidtransSignatureKey({
      orderId,
      statusCode: '200',
      grossAmount: grossStr,
      serverKey: midtransService.serverKey,
    });

    await request(app.getHttpServer())
      .post('/v1/webhooks/midtrans')
      .send({
        order_id: orderId,
        transaction_id: txId,
        status_code: '200',
        transaction_status: 'settlement',
        payment_type: 'qris',
        gross_amount: grossStr,
        signature_key: sig,
      })
      .expect(200);

    // U05: Pemilik mendapat bukti JSON & PDF resmi; pengguna lain ditolak 403!
    const receiptRes = await request(app.getHttpServer())
      .get(`/v1/donations/${donationId}/receipt`)
      .set('Authorization', `Bearer ${rani.token}`)
      .expect(200);
    expect(receiptRes.body.receiptNumber).toMatch(/^RCP-\d{4}-[0-9A-F]{8}$/);
    expect(receiptRes.body.orderId).toBe(orderId);
    expect(receiptRes.body.amountIdr).toBe('50000');
    expect(receiptRes.body.method).toBe('qris');

    const pdfRes = await request(app.getHttpServer())
      .get(`/v1/donations/${donationId}/receipt.pdf`)
      .set('Authorization', `Bearer ${rani.token}`)
      .expect(200);
    expect(pdfRes.headers['content-type']).toContain('application/pdf');
    expect(pdfRes.body.subarray(0, 5).toString('ascii')).toBe('%PDF-');

    await request(app.getHttpServer())
      .get(`/v1/donations/${donationId}`)
      .set('Authorization', `Bearer ${otherDonor.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get(`/v1/donations/${donationId}/receipt`)
      .set('Authorization', `Bearer ${otherDonor.token}`)
      .expect(403);

    // 6. U03 Privasi Anonim: penggalang melihat doa/pesan, namun nama & email Rani disembunyikan di respons API!
    const campaignMsgsRes = await request(app.getHttpServer())
      .get(`/v1/donations/campaign/${String(campaign._id)}/messages`)
      .set('Authorization', `Bearer ${campaigner.token}`)
      .expect(200);
    expect(campaignMsgsRes.body.length).toBe(1);
    expect(campaignMsgsRes.body[0].donorDisplayName).toBe('Hamba Allah');
    expect(campaignMsgsRes.body[0].message).toContain('sumur air bersih');
    const msgJson = JSON.stringify(campaignMsgsRes.body);
    expect(msgJson).not.toContain('Rani Donatur');
    expect(msgJson).not.toContain('rani@example.com');
  });

  it('A03 & Integritas Finansial — webhook settlement 3x + pending lama = 1x kredit, selisih nominal ditahan ke UNDER_REVIEW, refund/koreksi, dan batas izin Keuangan', async () => {
    const campaigner = await createVerifiedUser(
      'yusuf2@example.com',
      'Yusuf Penggalang 2',
    );
    const rani = await createVerifiedUser('rani2@example.com', 'Rani 2');
    const financeMakerToken = await createStaff({
      email: 'agus.finance@smartsedekah.local',
      displayName: 'Agus Keuangan',
      roles: ['FINANCE_MAKER'],
    });
    const adminToken = await createStaff({
      email: 'maya.admin@smartsedekah.local',
      displayName: 'Maya Admin',
      roles: ['ADMIN'],
    });
    const verifierToken = await createStaff({
      email: 'siti.verifier@smartsedekah.local',
      displayName: 'Siti Verifikator',
      roles: ['VERIFIER'],
    });

    const campaign = await seedActiveCampaign(campaigner.user.id, 1_000_000n);

    // Buat order #1 (Rp100.000) untuk uji settlement 3x + pending lama + partial refund
    const ord1 = await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${rani.token}`)
      .set('Idempotency-Key', 'idem-replay-order-001')
      .send({
        campaignId: String(campaign._id),
        amountIdr: '100000',
        anonymous: false,
      })
      .expect(201);
    const orderId1 = ord1.body.orderId as string;
    const donationId1 = ord1.body.id as string;

    // 1. Signature tidak valid ditolak 403 & dicatat di payment_events + audit_logs
    await request(app.getHttpServer())
      .post('/v1/webhooks/midtrans')
      .send({
        order_id: orderId1,
        status_code: '200',
        transaction_status: 'settlement',
        gross_amount: '100000.00',
        signature_key: 'invalid-signature-key',
      })
      .expect(403);

    // 2. PRD A03: Kirim settlement yang sama 3x, lalu pending lama!
    const gross1 = '100000.00';
    const settleSig = computeMidtransSignatureKey({
      orderId: orderId1,
      statusCode: '200',
      grossAmount: gross1,
      serverKey: midtransService.serverKey,
    });
    midtransService.setMockStatus(orderId1, {
      order_id: orderId1,
      transaction_id: 'tx-ord-1',
      status_code: '200',
      transaction_status: 'settlement',
      fraud_status: 'accept',
      payment_type: 'bca_va',
      gross_amount: gross1,
      currency: 'IDR',
      settlement_time: new Date().toISOString(),
    });

    for (let i = 0; i < 3; i += 1) {
      await request(app.getHttpServer())
        .post('/v1/webhooks/midtrans')
        .send({
          order_id: orderId1,
          transaction_id: 'tx-ord-1',
          status_code: '200',
          transaction_status: 'settlement',
          payment_type: 'bca_va',
          gross_amount: gross1,
          signature_key: settleSig,
        })
        .expect(200);
    }

    // Kirim notifikasi pending lama (dan bahkan jika GET status sementara mengembalikan pending)
    midtransService.setMockStatus(orderId1, {
      order_id: orderId1,
      transaction_id: 'tx-ord-1',
      status_code: '201',
      transaction_status: 'pending',
      payment_type: 'bca_va',
      gross_amount: gross1,
      currency: 'IDR',
    });
    const pendingSig = computeMidtransSignatureKey({
      orderId: orderId1,
      statusCode: '201',
      grossAmount: gross1,
      serverKey: midtransService.serverKey,
    });
    await request(app.getHttpServer())
      .post('/v1/webhooks/midtrans')
      .send({
        order_id: orderId1,
        transaction_id: 'tx-ord-1',
        status_code: '201',
        transaction_status: 'pending',
        payment_type: 'bca_va',
        gross_amount: gross1,
        signature_key: pendingSig,
      })
      .expect(200);

    // Saldo bertambah TEPAT 1 KALI (100.000) & status TETAP SETTLEMENT!
    const campAfterSettle = await campaignModel.findById(campaign._id).lean();
    expect(BigInt(String(campAfterSettle!.raisedIdr))).toBe(100_000n);
    const creditEntries = await ledgerModel.find({
      campaignId: campaign._id,
      entryType: 'CREDIT_DONATION',
    });
    expect(creditEntries.length).toBe(1);
    const donAfterPending = await donationModel.findById(donationId1).lean();
    expect(donAfterPending!.status).toBe('SETTLEMENT');

    // 3. Uji partial refund Rp30.000 -> catatan kredit awal tetap utuh, DEBIT_REFUND tercatat, bukti memuat koreksi!
    midtransService.setMockStatus(orderId1, {
      order_id: orderId1,
      transaction_id: 'tx-ord-1',
      status_code: '200',
      transaction_status: 'partial_refund',
      payment_type: 'bca_va',
      gross_amount: gross1,
      currency: 'IDR',
      refund_amount: '30000.00',
      refunds: [
        {
          refund_key: 'rf-001',
          refund_amount: '30000.00',
          reason: 'Koreksi sebagian sesuai permintaan donatur',
        },
      ],
    });
    const refundSig = computeMidtransSignatureKey({
      orderId: orderId1,
      statusCode: '200',
      grossAmount: gross1,
      serverKey: midtransService.serverKey,
    });
    await request(app.getHttpServer())
      .post('/v1/webhooks/midtrans')
      .send({
        order_id: orderId1,
        transaction_id: 'tx-ord-1',
        status_code: '200',
        transaction_status: 'partial_refund',
        gross_amount: gross1,
        refund_amount: '30000.00',
        signature_key: refundSig,
      })
      .expect(200);

    const campAfterRefund = await campaignModel.findById(campaign._id).lean();
    expect(BigInt(String(campAfterRefund!.raisedIdr))).toBe(70_000n);
    const receiptWithCorr = await request(app.getHttpServer())
      .get(`/v1/donations/${donationId1}/receipt`)
      .set('Authorization', `Bearer ${rani.token}`)
      .expect(200);
    expect(receiptWithCorr.body.status).toBe('PARTIAL_REFUND');
    expect(receiptWithCorr.body.refundedIdr).toBe('30000');
    expect(receiptWithCorr.body.netPrincipalIdr).toBe('70000');
    expect(receiptWithCorr.body.corrections.length).toBe(1);

    // 4. PRD A03: Selisih nominal tidak menambah saldo dan memunculkan kasus UNDER_REVIEW!
    const ord2 = await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${rani.token}`)
      .set('Idempotency-Key', 'idem-mismatch-order-002')
      .send({
        campaignId: String(campaign._id),
        amountIdr: '50000',
        anonymous: false,
      })
      .expect(201);
    const orderId2 = ord2.body.orderId as string;
    const donationId2 = ord2.body.id as string;

    // Penyedia melaporkan Rp55.000 padahal pesanan Rp50.000
    const mismatchGross = '55000.00';
    midtransService.setMockStatus(orderId2, {
      order_id: orderId2,
      transaction_id: 'tx-ord-2-mismatch',
      status_code: '200',
      transaction_status: 'settlement',
      payment_type: 'gopay',
      gross_amount: mismatchGross,
      currency: 'IDR',
    });
    const mismatchSig = computeMidtransSignatureKey({
      orderId: orderId2,
      statusCode: '200',
      grossAmount: mismatchGross,
      serverKey: midtransService.serverKey,
    });
    await request(app.getHttpServer())
      .post('/v1/webhooks/midtrans')
      .send({
        order_id: orderId2,
        transaction_id: 'tx-ord-2-mismatch',
        status_code: '200',
        transaction_status: 'settlement',
        gross_amount: mismatchGross,
        signature_key: mismatchSig,
      })
      .expect(200);

    const campAfterMismatch = await campaignModel.findById(campaign._id).lean();
    expect(BigInt(String(campAfterMismatch!.raisedIdr))).toBe(70_000n); // TIDAK bertambah!
    const don2 = await donationModel.findById(donationId2).lean();
    expect(don2!.status).toBe('UNDER_REVIEW');
    expect(don2!.discrepancyFlag).toBe(true);

    // 5. A03 RBAC: token publik, ADMIN, dan VERIFIER ditolak 403 pada rute transaksi Keuangan!
    await request(app.getHttpServer())
      .get('/v1/admin/transactions')
      .set('Authorization', `Bearer ${rani.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/v1/admin/transactions')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/v1/admin/transactions')
      .set('Authorization', `Bearer ${verifierToken}`)
      .expect(403);

    // Petugas Keuangan (FINANCE_MAKER) dapat mencari orderId, memfilter selisih, recheck, dan mencatat resolusi!
    const financeListRes = await request(app.getHttpServer())
      .get('/v1/admin/transactions?discrepancyOnly=true')
      .set('Authorization', `Bearer ${financeMakerToken}`)
      .expect(200);
    expect(financeListRes.body.items.length).toBe(1);
    expect(financeListRes.body.items[0].orderId).toBe(orderId2);

    const recheckRes = await request(app.getHttpServer())
      .post(`/v1/admin/transactions/${donationId2}/recheck`)
      .set('Authorization', `Bearer ${financeMakerToken}`)
      .send({})
      .expect(200);
    expect(recheckRes.body.status).toBe('UNDER_REVIEW');

    const resolveRes = await request(app.getHttpServer())
      .post(`/v1/admin/transactions/${donationId2}/resolve-discrepancy`)
      .set('Authorization', `Bearer ${financeMakerToken}`)
      .send({
        action: 'MARK_RESOLVED_NO_CREDIT',
        resolutionNote:
          'Diverifikasi dengan laporan Midtrans; transaksi dikembalikan otomatis oleh penyedia tanpa kredit.',
      })
      .expect(200);
    expect(resolveRes.body.discrepancyFlag).toBe(false);
    expect(resolveRes.body.discrepancyResolvedAt).toBeTruthy();

    // Buku transaksi dapat ditelusuri oleh Keuangan
    const ledgerRes = await request(app.getHttpServer())
      .get(`/v1/admin/transactions/ledger?campaignId=${String(campaign._id)}`)
      .set('Authorization', `Bearer ${financeMakerToken}`)
      .expect(200);
    expect(ledgerRes.body.items.length).toBe(2); // 1 CREDIT_DONATION + 1 DEBIT_REFUND
  });
});
