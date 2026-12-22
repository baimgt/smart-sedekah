import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Model, Types } from 'mongoose';
import { PDFDocument } from 'pdf-lib';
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
  DocumentAsset,
  DocumentAssetDocument,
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
  Payout,
  PayoutDocument,
  ReconciliationRun,
  ReconciliationRunDocument,
  Report,
  ReportDocument,
  StaffUser,
  StaffUserDocument,
  User,
  UserDocument,
  VerificationLog,
  VerificationLogDocument,
} from '../src/database/schemas';
import { MailService } from '../src/mail/mail.service';
import { MidtransService } from '../src/payments/midtrans.service';
import { computeMidtransSignatureKey } from '../src/payments/midtrans.util';
import { ObjectStorageService } from '../src/storage/object-storage.service';

async function makeValidPdf(label: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([420, 300]);
  page.drawText(label, { x: 40, y: 200, size: 12 });
  return Buffer.from(await doc.save());
}

function makeJpegWithExif(): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const exif = Buffer.from('Exif\0\0GPS_PRIVATE_COORDS=-6.9175,107.6191', 'ascii');
  const app1Len = Buffer.alloc(2);
  app1Len.writeUInt16BE(exif.length + 2, 0);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), app1Len, exif]);
  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x50, 0x00, 0x64, 0x01, 0x01, 0x11, 0x00,
  ]);
  const sos = Buffer.from([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x12, 0x34, 0xff, 0xd9,
  ]);
  return Buffer.concat([soi, app1, sof0, sos]);
}

describe('Sprint 4 Penyaluran & Transparansi (A04, A06, U08, A02a, Rekonsiliasi) — E2E', () => {
  let app: INestApplication;
  let mailService: MailService;
  let midtransService: MidtransService;
  let storageService: ObjectStorageService;

  let userModel: Model<UserDocument>;
  let staffModel: Model<StaffUserDocument>;
  let authTokenModel: Model<AuthTokenDocument>;
  let auditModel: Model<AuditLogDocument>;
  let campaignModel: Model<CampaignDocument>;
  let versionModel: Model<CampaignVersionDocument>;
  let documentModel: Model<DocumentAssetDocument>;
  let donationModel: Model<DonationDocument>;
  let paymentEventModel: Model<PaymentEventDocument>;
  let ledgerModel: Model<LedgerEntryDocument>;
  let payoutModel: Model<PayoutDocument>;
  let reportModel: Model<ReportDocument>;
  let reconModel: Model<ReconciliationRunDocument>;
  let verificationLogModel: Model<VerificationLogDocument>;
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
    const doc = await staffModel.create({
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
    return { doc, token: step2.body.accessToken as string };
  };

  const seedActiveCampaign = async (
    ownerId: string,
    category: 'INFRASTRUKTUR' | 'PENDIDIKAN' = 'INFRASTRUKTUR',
    targetIdr = 2_000_000n,
  ) => {
    const now = new Date();
    const endsAt = new Date(now.getTime() + 30 * 86400_000);
    const campaign = await campaignModel.create({
      ownerId: new Types.ObjectId(ownerId),
      slug: `cmp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      submissionNumber: `SS-2026-${Math.random().toString(16).slice(2, 8).toUpperCase()}`,
      title: 'Bantuan Air Bersih Desa Sukamaju',
      category,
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
      category,
      organizerType: 'COMMUNITY',
      purpose: 'Pengadaan sumur bor dan pompa air warga',
      generalLocation: 'Kecamatan Sukamaju',
      beneficiaryRelation: 'Pengurus RT 04',
      maskedBeneficiaryLabel: 'Warga RT 04 (40 KK)',
      story: 'Pembangunan fasilitas air bersih untuk 40 KK warga Dusun Harapan.',
      targetIdr,
      endsAt,
      budgetItems: [{ label: 'Pompa & instalasi', amountIdr: targetIdr }],
      lockedAt: now,
      submittedAt: now,
      verifiedAt: now,
      verificationScope: DEFAULT_VERIFICATION_SCOPE,
    });
    campaign.publicVersionId = version._id;
    await campaign.save();
    return campaign;
  };

  const createAndSettleDonation = async (
    donorToken: string,
    campaignId: string,
    amountStr: string,
    idemKey: string,
  ) => {
    const created = await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${donorToken}`)
      .set('Idempotency-Key', idemKey)
      .send({ campaignId, amountIdr: amountStr, anonymous: false })
      .expect(201);

    const orderId = created.body.orderId as string;
    const grossStr = `${amountStr}.00`;
    const txId = `tx-${idemKey}`;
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

    return { orderId, donationId: created.body.id as string };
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
    storageService = app.get(ObjectStorageService);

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
    documentModel = app.get<Model<DocumentAssetDocument>>(
      getModelToken(DocumentAsset.name),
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
    payoutModel = app.get<Model<PayoutDocument>>(getModelToken(Payout.name));
    reportModel = app.get<Model<ReportDocument>>(getModelToken(Report.name));
    reconModel = app.get<Model<ReconciliationRunDocument>>(
      getModelToken(ReconciliationRun.name),
    );
    verificationLogModel = app.get<Model<VerificationLogDocument>>(
      getModelToken(VerificationLog.name),
    );
    outboxModel = app.get<Model<OutboxEventDocument>>(
      getModelToken(OutboxEvent.name),
    );
    notificationModel = app.get<Model<NotificationDocument>>(
      getModelToken(Notification.name),
    );
  });

  afterAll(async () => {
    await storageService?.clearLocalTestStorage();
    if (app) await app.close();
    await stopMemoryReplSet();
  });

  beforeEach(async () => {
    mailService.clearCapturedEmails();
    midtransService.clearMockStore();
    await storageService.clearLocalTestStorage();
    await Promise.all([
      userModel.deleteMany({}),
      staffModel.deleteMany({}),
      authTokenModel.deleteMany({}),
      auditModel.deleteMany({}),
      campaignModel.deleteMany({}),
      versionModel.deleteMany({}),
      documentModel.deleteMany({}),
      donationModel.deleteMany({}),
      paymentEventModel.deleteMany({}),
      ledgerModel.deleteMany({}),
      payoutModel.deleteMany({}),
      reportModel.deleteMany({}),
      reconModel.deleteMany({}),
      verificationLogModel.deleteMany({}),
      outboxModel.deleteMany({}),
      notificationModel.deleteMany({}),
    ]);
  });

  it('A04 — contoh uji saldo QA PRD 4.2 (Rp390.000), tolak Rp400.000 tanpa reservasi, reservasi serentak atomik, dual-control, reset persetujuan ubah rekening, bukti & referensi bank unik, FAILED/UNCERTAIN/PAID', async () => {
    const owner = await createVerifiedUser('yusuf@example.com', 'Yusuf');
    const donor = await createVerifiedUser('rani@example.com', 'Rani');
    const admin = await createStaff({
      email: 'maya.admin@smartsedekah.local',
      displayName: 'Maya Admin',
      roles: ['ADMIN'],
    });
    const verifier = await createStaff({
      email: 'siti.verifier@smartsedekah.local',
      displayName: 'Siti Verifikator',
      roles: ['VERIFIER'],
    });
    const maker = await createStaff({
      email: 'agus.maker@smartsedekah.local',
      displayName: 'Agus Maker',
      roles: ['FINANCE_MAKER'],
    });
    const approver = await createStaff({
      email: 'dewi.approver@smartsedekah.local',
      displayName: 'Dewi Approver',
      roles: ['FINANCE_APPROVER'],
    });
    // Staf dengan dua peran (untuk menguji larangan menyetujui pencairan buatan sendiri!)
    const dualRoleFinance = await createStaff({
      email: 'combo.fin@smartsedekah.local',
      displayName: 'Combo Finance',
      roles: ['FINANCE_MAKER', 'FINANCE_APPROVER'],
    });

    const campaign = await seedActiveCampaign(owner.user.id, 'INFRASTRUKTUR', 2_000_000n);
    const campaignId = String(campaign._id);

    // Batas akses: pengguna umum, ADMIN, dan VERIFIER ditolak 403 di /v1/admin/payouts
    for (const token of [donor.token, admin.token, verifier.token]) {
      await request(app.getHttpServer())
        .post('/v1/admin/payouts')
        .set('Authorization', `Bearer ${token}`)
        .send({})
        .expect(403);
    }

    // Siapkan contoh uji saldo QA PRD 4.2:
    // Rp1.000.000 cocok - Rp100.000 refund - Rp10.000 biaya - Rp300.000 selesai - Rp200.000 ditahan = Rp390.000
    const { orderId } = await createAndSettleDonation(
      donor.token,
      campaignId,
      '1000000',
      'idem-qa-balance-1m',
    );
    const todayDate = new Date().toISOString().slice(0, 10);

    // Jalankan rekonsiliasi harian dengan biaya aktual Rp10.000
    const reconRes = await request(app.getHttpServer())
      .post('/v1/admin/reconciliation/run')
      .set('Authorization', `Bearer ${maker.token}`)
      .send({
        periodDate: todayDate,
        providerSettlements: [
          { orderId, settledAmountIdr: '1000000', feeIdr: '10000' },
        ],
      })
      .expect(200);
    expect(reconRes.body.matchedDonationsCount).toBe(1);
    expect(reconRes.body.totalFeesRecordedIdr).toBe('10000');

    // Catat refund Rp100.000 + pencairan selesai Rp300.000 + hold Rp200.000
    await ledgerModel.create([
      {
        campaignId: campaign._id,
        sourceKey: 'test:qa:refund:100k',
        entryType: 'DEBIT_REFUND',
        direction: 'DEBIT',
        amountIdr: 100_000n,
        refId: 'rf-qa',
      },
      {
        campaignId: campaign._id,
        sourceKey: 'test:qa:payout:300k',
        entryType: 'DEBIT_PAYOUT',
        direction: 'DEBIT',
        amountIdr: 300_000n,
        refId: 'bnk-qa-300k',
      },
      {
        campaignId: campaign._id,
        sourceKey: 'test:qa:hold:200k',
        entryType: 'HOLD_PAYOUT',
        direction: 'DEBIT',
        amountIdr: 200_000n,
        refId: 'hold-qa-200k',
      },
    ]);

    const balRes = await request(app.getHttpServer())
      .get(`/v1/admin/payouts/campaigns/${campaignId}/balance`)
      .set('Authorization', `Bearer ${maker.token}`)
      .expect(200);
    expect(balRes.body.availableBalanceIdr).toBe('390000');

    // PRD 4.2 QA: Permintaan Rp400.000 HARUS ditolak TANPA membuat reservasi baru!
    const overRes = await request(app.getHttpServer())
      .post('/v1/admin/payouts')
      .set('Authorization', `Bearer ${maker.token}`)
      .send({
        campaignId,
        amountIdr: '400000',
        bankName: 'BCA',
        accountNumber: '1234567890',
        accountHolderName: 'Yusuf Penggalang',
        recipientLabelMasked: 'Karang Taruna S***',
        mandateNote: 'Tahap 2 pengadaan pipa',
      })
      .expect(400);
    expect(overRes.body.code).toBe('INSUFFICIENT_AVAILABLE_BALANCE');
    expect(await payoutModel.countDocuments({})).toBe(0);

    // PRD 4.2 A04: Dua permintaan SERENTAK masing-masing Rp250.000 (total Rp500.000 > Rp390.000)
    // -> tepat SATU diterima (201) dan SATU ditolak (400)!
    const [r1, r2] = await Promise.all([
      request(app.getHttpServer())
        .post('/v1/admin/payouts')
        .set('Authorization', `Bearer ${dualRoleFinance.token}`)
        .send({
          campaignId,
          amountIdr: '250000',
          bankName: 'BCA',
          accountNumber: '9876543210',
          accountHolderName: 'Yayasan Harapan',
          recipientLabelMasked: 'Yayasan H***',
          mandateNote: 'Mandat tahap 2A',
        }),
      request(app.getHttpServer())
        .post('/v1/admin/payouts')
        .set('Authorization', `Bearer ${dualRoleFinance.token}`)
        .send({
          campaignId,
          amountIdr: '250000',
          bankName: 'BRI',
          accountNumber: '1122334455',
          accountHolderName: 'Yayasan Harapan',
          recipientLabelMasked: 'Yayasan H***',
          mandateNote: 'Mandat tahap 2B',
        }),
    ]);

    expect([r1.status, r2.status].sort()).toEqual([201, 400]);
    const acceptedPayout = r1.status === 201 ? r1.body : r2.body;
    const payoutId = acceptedPayout.id as string;

    // Pastikan nomor rekening mentah TIDAK pernah muncul di respons API maupun audit log!
    expect(JSON.stringify(acceptedPayout)).not.toContain('9876543210');
    expect(JSON.stringify(acceptedPayout)).not.toContain('1122334455');
    expect(JSON.stringify(acceptedPayout)).not.toContain('destinationEncrypted');

    // Saldo tersisa kini Rp140.000 (390.000 - 250.000)
    const balAfterHold = await request(app.getHttpServer())
      .get(`/v1/admin/payouts/campaigns/${campaignId}/balance`)
      .set('Authorization', `Bearer ${approver.token}`)
      .expect(200);
    expect(balAfterHold.body.availableBalanceIdr).toBe('140000');

    // Verifikasi rekening tujuan wajib sebelum persetujuan
    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/approve`)
      .set('Authorization', `Bearer ${approver.token}`)
      .send({})
      .expect(400);

    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/verify-destination`)
      .set('Authorization', `Bearer ${approver.token}`)
      .send({
        verificationSource: 'Konfirmasi buku tabungan & surat mandat RT 04',
      })
      .expect(200);

    // Pembuat (walau punya peran FINANCE_APPROVER) dilarang menyetujui buatannya sendiri (403)!
    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/approve`)
      .set('Authorization', `Bearer ${dualRoleFinance.token}`)
      .send({})
      .expect(403);

    // Approver berbeda menyetujui -> APPROVED
    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/approve`)
      .set('Authorization', `Bearer ${approver.token}`)
      .send({ note: 'Disetujui' })
      .expect(200);

    // PRD 6.3: Perubahan rekening tujuan membatalkan persetujuan lama & memicu verifikasi ulang!
    const destChanged = await request(app.getHttpServer())
      .patch(`/v1/admin/payouts/${payoutId}/destination`)
      .set('Authorization', `Bearer ${maker.token}`)
      .send({
        bankName: 'MANDIRI',
        accountNumber: '5566778899',
        accountHolderName: 'Karang Taruna Sukamaju',
        recipientLabelMasked: 'Karang Taruna S***',
        reason: 'Pergantian rekening resmi panitia ke Bank Mandiri',
      })
      .expect(200);
    expect(destChanged.body.status).toBe('PENDING_APPROVAL');
    expect(destChanged.body.approvedByStaffId).toBeNull();
    expect(destChanged.body.destinationVerifiedAt).toBeNull();

    // Verifikasi & setujui ulang
    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/verify-destination`)
      .set('Authorization', `Bearer ${approver.token}`)
      .send({
        verificationSource: 'Verifikasi rekening Mandiri baru & berita acara panitia',
      })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/approve`)
      .set('Authorization', `Bearer ${approver.token}`)
      .send({})
      .expect(200);

    // Unggah bukti transfer terenkripsi & catat transfer dengan referensi bank unik
    const proofPdf = await makeValidPdf('Bukti Transfer Mandiri 250000');
    const proofRes = await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/proof?fileName=bukti-mandiri.pdf`)
      .set('Authorization', `Bearer ${maker.token}`)
      .set('Content-Type', 'application/pdf')
      .send(proofPdf)
      .expect(200);
    const proofDocId = proofRes.body.proofDocumentId as string;

    // Pratinjau bukti ber-watermark (no-store)
    const proofPreview = await request(app.getHttpServer())
      .get(`/v1/admin/payouts/${payoutId}/proof`)
      .set('Authorization', `Bearer ${approver.token}`)
      .expect(200);
    expect(proofPreview.headers['cache-control']).toContain('no-store');
    expect(proofPreview.headers['x-watermark-text']).toContain(
      'dewi.approver@smartsedekah.local',
    );

    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/record-transfer`)
      .set('Authorization', `Bearer ${maker.token}`)
      .send({
        bankReference: 'MND-2026-0001',
        proofDocumentId: proofDocId,
      })
      .expect(200);

    // Hasil UNCERTAIN tetap menjaga PROCESSING & hold
    const uncertainRes = await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/confirm`)
      .set('Authorization', `Bearer ${maker.token}`)
      .send({
        outcome: 'UNCERTAIN',
        note: 'Mutasi bank belum terlihat, menunggu kliring',
      })
      .expect(200);
    expect(uncertainRes.body.status).toBe('PROCESSING');

    // Konfirmasi PAID -> debit final, paidOutIdr naik Rp250.000, notifikasi dikirim!
    const paidRes = await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/confirm`)
      .set('Authorization', `Bearer ${maker.token}`)
      .send({
        outcome: 'PAID',
        note: 'Mutasi debit Mandiri terkonfirmasi cocok',
      })
      .expect(200);
    expect(paidRes.body.status).toBe('PAID');

    const campAfterPaid = await campaignModel.findById(campaignId).lean();
    expect(BigInt(String(campAfterPaid!.paidOutIdr))).toBe(250_000n);
    expect(
      mailService.getCapturedEmails({
        to: 'yusuf@example.com',
        purpose: 'PAYOUT_PAID',
      }).length,
    ).toBe(1);

    // Coba buat permintaan lain Rp100.000 lalu tolak -> reservasi dilepas kembali!
    const rejectedCandidate = await request(app.getHttpServer())
      .post('/v1/admin/payouts')
      .set('Authorization', `Bearer ${maker.token}`)
      .send({
        campaignId,
        amountIdr: '100000',
        bankName: 'MANDIRI',
        accountNumber: '5566778899',
        accountHolderName: 'Karang Taruna Sukamaju',
        recipientLabelMasked: 'Karang Taruna S***',
        mandateNote: 'Uji pelepasan reservasi',
      })
      .expect(201);
    const rejId = rejectedCandidate.body.id as string;

    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${rejId}/reject`)
      .set('Authorization', `Bearer ${approver.token}`)
      .send({ reason: 'Dokumen pendukung tahap ini belum lengkap' })
      .expect(200);

    const balAfterReject = await request(app.getHttpServer())
      .get(`/v1/admin/payouts/campaigns/${campaignId}/balance`)
      .set('Authorization', `Bearer ${maker.token}`)
      .expect(200);
    expect(balAfterReject.body.availableBalanceIdr).toBe('140000');

    // Referensi bank duplikat ditolak 409
    const dupCandidate = await request(app.getHttpServer())
      .post('/v1/admin/payouts')
      .set('Authorization', `Bearer ${maker.token}`)
      .send({
        campaignId,
        amountIdr: '50000',
        bankName: 'MANDIRI',
        accountNumber: '5566778899',
        accountHolderName: 'Karang Taruna Sukamaju',
        recipientLabelMasked: 'Karang Taruna S***',
        mandateNote: 'Uji ref bank unik',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${dupCandidate.body.id}/verify-destination`)
      .set('Authorization', `Bearer ${approver.token}`)
      .send({ verificationSource: 'Verifikasi rekening Mandiri panitia' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${dupCandidate.body.id}/approve`)
      .set('Authorization', `Bearer ${approver.token}`)
      .send({})
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${dupCandidate.body.id}/record-transfer`)
      .set('Authorization', `Bearer ${maker.token}`)
      .send({
        bankReference: 'MND-2026-0001',
        proofDocumentId: proofDocId,
      })
      .expect(409);

    // PRD 6.3 langkah 4: koreksi/refund besar setelah pencairan memicu pembekuan defisit!
    const fullRefundGross = '1000000.00';
    midtransService.setMockStatus(orderId, {
      order_id: orderId,
      transaction_id: 'tx-idem-qa-balance-1m',
      status_code: '200',
      transaction_status: 'refund',
      payment_type: 'qris',
      gross_amount: fullRefundGross,
      currency: 'IDR',
      refund_amount: fullRefundGross,
      refunds: [{ refund_key: 'rf-full-deficit', refund_amount: fullRefundGross, reason: 'Chargeback bank' }],
    });
    const sigDeficit = computeMidtransSignatureKey({
      orderId,
      statusCode: '200',
      grossAmount: fullRefundGross,
      serverKey: midtransService.serverKey,
    });
    await request(app.getHttpServer())
      .post('/v1/webhooks/midtrans')
      .send({
        order_id: orderId,
        transaction_id: 'tx-idem-qa-balance-1m',
        status_code: '200',
        transaction_status: 'refund',
        gross_amount: fullRefundGross,
        refund_amount: fullRefundGross,
        signature_key: sigDeficit,
      })
      .expect(200);

    const frozenCamp = await campaignModel.findById(campaignId).lean();
    expect(frozenCamp!.payoutFrozen).toBe(true);
  });

  it('U08, A02a & A06 — batas laporan penggunaan <= dana tersalurkan, nol kebocoran bukti privat, laporan penyalahgunaan + jeda/pulihkan, serta grafik & breakdown cocok', async () => {
    const owner = await createVerifiedUser('yusuf2@example.com', 'Yusuf 2');
    const donor = await createVerifiedUser('rani2@example.com', 'Rani 2');
    const admin = await createStaff({
      email: 'maya.admin2@smartsedekah.local',
      displayName: 'Maya Admin 2',
      roles: ['ADMIN'],
    });

    const campaign = await seedActiveCampaign(owner.user.id, 'PENDIDIKAN', 1_000_000n);
    const campaignId = String(campaign._id);
    const slug = campaign.slug;

    // 1. Donasi Rp500.000 settlement & simulasi pencairan selesai Rp300.000
    await createAndSettleDonation(donor.token, campaignId, '500000', 'idem-u08-don-1');
    await campaignModel.updateOne(
      { _id: campaign._id },
      { $set: { paidOutIdr: 300_000n } },
    );
    await ledgerModel.create({
      campaignId: campaign._id,
      sourceKey: 'test:u08:payout:300k',
      entryType: 'DEBIT_PAYOUT',
      direction: 'DEBIT',
      amountIdr: 300_000n,
      refId: 'BNK-U08-001',
    });
    await payoutModel.create({
      campaignId: campaign._id,
      amountIdr: 300_000n,
      bankName: 'BCA',
      destinationEncrypted: 'ENCRYPTED_SECRET',
      maskedDestination: 'BCA ••••7890 (a.n. Yu***)',
      recipientLabelMasked: 'Panti Asuhan H***',
      mandateNote: 'Tahap 1',
      createdByStaffId: admin.doc._id,
      approvedByStaffId: admin.doc._id,
      status: 'PAID',
      bankReference: 'BNK-U08-001',
      reconciledAt: new Date(),
    });

    // 2. U08: Penggalang membuat laporan #1 Rp200.000 + bukti privat + foto publik tersamarkan (EXIF dihapus)
    const r1 = await request(app.getHttpServer())
      .post(`/v1/campaigns/${campaignId}/usage-reports`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        spentAt: new Date().toISOString(),
        amountIdr: '200000',
        summary: 'Pembelian buku pelajaran dan alat tulis 10 siswa',
      })
      .expect(201);
    const r1Id = r1.body.id as string;

    // Upload bukti privat
    await request(app.getHttpServer())
      .post(`/v1/usage-reports/${r1Id}/proof?visibility=PRIVATE&fileName=nota-toko.pdf`)
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Content-Type', 'application/pdf')
      .send(await makeValidPdf('Nota Toko Buku RAHASIA_NIK_3201012345678901'))
      .expect(200);

    // Upload media publik tersamarkan (dengan EXIF GPS palsu yang otomatis di-strip)
    await request(app.getHttpServer())
      .post(`/v1/usage-reports/${r1Id}/proof?visibility=PUBLIC_PHOTO&fileName=buku.jpg`)
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Content-Type', 'image/jpeg')
      .send(makeJpegWithExif())
      .expect(200);

    await request(app.getHttpServer())
      .post(`/v1/usage-reports/${r1Id}/submit`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({})
      .expect(200);

    // Admin menyetujui laporan #1 -> tayang publik tanpa bukti privat & tanpa GPS EXIF!
    await request(app.getHttpServer())
      .post(`/v1/admin/usage-reports/${r1Id}/review`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        action: 'APPROVE',
        publicSummary: 'Penyaluran paket buku dan alat tulis untuk 10 siswa panti asuhan.',
      })
      .expect(200);

    // Laporan #2 Rp150.000 (total 200k + 150k = 350k > paidOutIdr 300k!) -> WAJIB ditolak 400!
    const r2 = await request(app.getHttpServer())
      .post(`/v1/campaigns/${campaignId}/usage-reports`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        spentAt: new Date().toISOString(),
        amountIdr: '150000',
        summary: 'Pembelian seragam tambahan 5 siswa panti asuhan',
      })
      .expect(201);
    const r2Id = r2.body.id as string;
    await request(app.getHttpServer())
      .post(`/v1/usage-reports/${r2Id}/proof?visibility=PRIVATE&fileName=nota-2.pdf`)
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Content-Type', 'application/pdf')
      .send(await makeValidPdf('Nota Seragam'))
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/usage-reports/${r2Id}/submit`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({})
      .expect(200);

    const exceedRes = await request(app.getHttpServer())
      .post(`/v1/admin/usage-reports/${r2Id}/review`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        action: 'APPROVE',
        publicSummary: 'Penyaluran seragam sekolah tambahan untuk siswa.',
      })
      .expect(400);
    expect(exceedRes.body.code).toBe('USAGE_EXCEEDS_DISBURSED');

    // Transparansi publik: hanya memuat ringkasan & media publik yang disetujui, bebas rekening/bankReference/bukti privat!
    const transRes = await request(app.getHttpServer())
      .get(`/v1/campaigns/${slug}/transparency`)
      .expect(200);
    expect(transRes.body.paidOutIdr).toBe('300000');
    expect(transRes.body.approvedUsageIdr).toBe('200000');
    expect(transRes.body.usageReports.length).toBe(1);
    const transJson = JSON.stringify(transRes.body);
    expect(transJson).not.toContain('BNK-U08-001');
    expect(transJson).not.toContain('ENCRYPTED_SECRET');
    expect(transJson).not.toContain('nota-toko');
    expect(transJson).not.toContain('RAHASIA_NIK');

    const mediaRes = await request(app.getHttpServer())
      .get(transRes.body.usageReports[0].publicMediaUrls[0])
      .expect(200);
    expect(mediaRes.body.toString('ascii')).not.toContain('GPS_PRIVATE_COORDS');

    // 3. A02a: Pengunjung melapor dugaan penyalahgunaan -> terima caseId, Admin jeda kampanye -> stop donasi baru & pencairan!
    const abuseRes = await request(app.getHttpServer())
      .post(`/v1/campaigns/${slug}/abuse-reports`)
      .send({
        reasonCategory: 'PENYALAHGUNAAN_DANA',
        summary: 'Ditemukan ketidaksesuaian harga pembelian alat tulis pada unggahan warga.',
        reporterContact: 'warga.peduli@example.com',
      })
      .expect(201);
    expect(abuseRes.body.caseId).toMatch(/^ABU-\d{4}-[0-9A-F]{6}$/);

    await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${campaignId}/pause`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        reason: 'Peninjauan awal atas laporan dugaan ketidaksesuaian biaya',
        caseId: abuseRes.body.caseId,
      })
      .expect(200);

    // Pesanan donasi baru & katalog publik langsung berhenti!
    await request(app.getHttpServer())
      .get(`/v1/campaigns/${slug}`)
      .expect(404);
    await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${donor.token}`)
      .set('Idempotency-Key', 'idem-paused-blocked-1')
      .send({ campaignId, amountIdr: '25000' })
      .expect(400);

    // Notifikasi jeda terkirim ke penggalang
    expect(
      mailService.getCapturedEmails({
        to: 'yusuf2@example.com',
        purpose: 'CAMPAIGN_PAUSED_REPORT',
      }).length,
    ).toBe(1);

    // Admin memulihkan kampanye dengan keputusan tercatat -> kembali ACTIVE
    await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${campaignId}/resume`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ reason: 'Nota pembelian asli telah dikonfirmasi cocok dengan toko' })
      .expect(200);
    await request(app.getHttpServer())
      .get(`/v1/campaigns/${slug}`)
      .expect(200);

    // 4. A06: Laporan, grafik harian & breakdown cocok per transaksi; filter tanpa transaksi tampil nol!
    const todayIso = new Date().toISOString().slice(0, 10);
    const sumRes = await request(app.getHttpServer())
      .get(`/v1/admin/reports/summary?from=${todayIso}&to=${todayIso}&category=PENDIDIKAN`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(sumRes.body.cards.totalDonationsIdr).toBe('500000');
    expect(sumRes.body.cards.totalDisbursedIdr).toBe('300000');
    expect(sumRes.body.cards.activeCampaignCount).toBe(1);

    const breakdownRes = await request(app.getHttpServer())
      .get(`/v1/admin/reports/breakdown?from=${todayIso}&to=${todayIso}&category=PENDIDIKAN&type=donations`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(breakdownRes.body.totalIdr).toBe('500000');
    expect(breakdownRes.body.items.length).toBe(1);

    const emptySumRes = await request(app.getHttpServer())
      .get(`/v1/admin/reports/summary?from=${todayIso}&to=${todayIso}&category=BENCANA`)
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(emptySumRes.body.cards.totalDonationsIdr).toBe('0');
    expect(emptySumRes.body.cards.totalDisbursedIdr).toBe('0');
    expect(emptySumRes.body.dailySeries[0].donationsIdr).toBe('0');
  });
});
