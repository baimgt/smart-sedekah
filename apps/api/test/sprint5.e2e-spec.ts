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
  AnalyticsEvent,
  AnalyticsEventDocument,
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
  LaunchReadinessGate,
  LaunchReadinessGateDocument,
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
  PlatformControl,
  PlatformControlDocument,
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

describe('Sprint 5 Pilot & Kesiapan Produksi (Kill Switch, Analitik Non-PII, KPI, Register PRD 7.1, Health & Sync) — E2E', () => {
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
  let verificationLogModel: Model<VerificationLogDocument>;
  let outboxModel: Model<OutboxEventDocument>;
  let notificationModel: Model<NotificationDocument>;
  let platformControlModel: Model<PlatformControlDocument>;
  let analyticsModel: Model<AnalyticsEventDocument>;
  let readinessModel: Model<LaunchReadinessGateDocument>;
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

  const uploadPrivateDoc = async (params: {
    userToken: string;
    campaignId: string;
    docType: 'KTP' | 'OFFICIAL_LETTER' | 'PROPOSAL' | 'DOCUMENTATION';
    fileName: string;
  }) => {
    const buf = await makeValidPdf(`${params.docType} ${params.fileName}`);
    const ticketRes = await request(app.getHttpServer())
      .post('/v1/documents/upload-url')
      .set('Authorization', `Bearer ${params.userToken}`)
      .send({
        campaignId: params.campaignId,
        visibility: 'PRIVATE',
        docType: params.docType,
        fileName: params.fileName,
        mimeType: 'application/pdf',
        sizeBytes: buf.length,
      })
      .expect(201);

    await request(app.getHttpServer())
      .put(ticketRes.body.uploadUrl)
      .set('Authorization', `Bearer ${params.userToken}`)
      .set('Content-Type', 'application/pdf')
      .send(buf)
      .expect(200);

    return ticketRes.body.documentId as string;
  };

  const seedActiveCampaign = async (ownerId: string, targetIdr = 2_000_000n) => {
    const now = new Date();
    const endsAt = new Date(now.getTime() + 30 * 86400_000);
    const campaign = await campaignModel.create({
      ownerId: new Types.ObjectId(ownerId),
      slug: `s5-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      submissionNumber: `SS-2026-${Math.random().toString(16).slice(2, 8).toUpperCase()}`,
      title: 'Renovasi Atap Musholla Al-Ikhlas',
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
      purpose: 'Penggantian genteng dan rangka atap musholla warga.',
      generalLocation: 'Kabupaten Sleman',
      beneficiaryRelation: 'Pengurus Takmir',
      maskedBeneficiaryLabel: 'Jamaah Musholla A***',
      story: 'Perbaikan atap bocor agar jamaah dapat beribadah dengan aman dan nyaman.',
      targetIdr,
      endsAt,
      budgetItems: [{ label: 'Material atap & tukang', amountIdr: targetIdr }],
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
    verificationLogModel = app.get<Model<VerificationLogDocument>>(
      getModelToken(VerificationLog.name),
    );
    outboxModel = app.get<Model<OutboxEventDocument>>(
      getModelToken(OutboxEvent.name),
    );
    notificationModel = app.get<Model<NotificationDocument>>(
      getModelToken(Notification.name),
    );
    platformControlModel = app.get<Model<PlatformControlDocument>>(
      getModelToken(PlatformControl.name),
    );
    analyticsModel = app.get<Model<AnalyticsEventDocument>>(
      getModelToken(AnalyticsEvent.name),
    );
    readinessModel = app.get<Model<LaunchReadinessGateDocument>>(
      getModelToken(LaunchReadinessGate.name),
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
      verificationLogModel.deleteMany({}),
      outboxModel.deleteMany({}),
      notificationModel.deleteMany({}),
      platformControlModel.deleteMany({}),
      analyticsModel.deleteMany({}),
      readinessModel.deleteMany({}),
    ]);
  });

  it('Kill switch terpisah (orders/publications/payouts), webhook Midtrans SELALU aktif, batas peran 403, dan jejak audit', async () => {
    const owner = await createVerifiedUser('owner.s5@example.com', 'Owner S5');
    const donor = await createVerifiedUser('donor.s5@example.com', 'Donor S5');
    const admin = await createStaff({
      email: 'admin.s5@smartsedekah.local',
      displayName: 'Admin S5',
      roles: ['ADMIN'],
    });
    const verifier = await createStaff({
      email: 'verif.s5@smartsedekah.local',
      displayName: 'Verifier S5',
      roles: ['VERIFIER'],
    });
    const maker = await createStaff({
      email: 'maker.s5@smartsedekah.local',
      displayName: 'Maker S5',
      roles: ['FINANCE_MAKER'],
    });
    const approver = await createStaff({
      email: 'approver.s5@smartsedekah.local',
      displayName: 'Approver S5',
      roles: ['FINANCE_APPROVER'],
    });

    // Batas akses kontrol sistem & kesiapan: user, VERIFIER, dan FINANCE_MAKER ditolak 403
    for (const token of [donor.token, verifier.token, maker.token]) {
      await request(app.getHttpServer())
        .put('/v1/admin/system/controls')
        .set('Authorization', `Bearer ${token}`)
        .send({
          key: 'ordersPaused',
          paused: true,
          reason: 'Percobaan tanpa wewenang admin',
        })
        .expect(403);
    }

    // 1. Siapkan kampanye aktif + 1 pesanan PENDING sebelum ordersPaused dinyalakan
    const activeCamp = await seedActiveCampaign(owner.user.id, 1_000_000n);
    const activeCampId = String(activeCamp._id);

    const existingOrder = await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${donor.token}`)
      .set('Idempotency-Key', 's5-order-before-pause')
      .send({ campaignId: activeCampId, amountIdr: '200000' })
      .expect(201);
    const orderId = existingOrder.body.orderId as string;

    // 2. Aktifkan ordersPaused -> order baru 503, /v1/health ordersPaused=true, webhook TETAP 200 & settle!
    await request(app.getHttpServer())
      .put('/v1/admin/system/controls')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        key: 'ordersPaused',
        paused: true,
        reason: 'Simulasi insiden gangguan kanal pembayaran',
      })
      .expect(200);

    const healthPaused = await request(app.getHttpServer())
      .get('/v1/health')
      .expect(200);
    expect(healthPaused.body.status).toBe('ok');
    expect(healthPaused.body.database).toBe('connected');
    expect(healthPaused.body.ordersPaused).toBe(true);
    expect(typeof healthPaused.body.uptimeSeconds).toBe('number');

    const blockedOrder = await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${donor.token}`)
      .set('Idempotency-Key', 's5-order-during-pause')
      .send({ campaignId: activeCampId, amountIdr: '50000' })
      .expect(503);
    expect(blockedOrder.body.code).toBe('SERVICE_PAUSED_ORDERS');

    // Webhook Midtrans untuk pesanan yang sudah berjalan WAJIB tetap 200 dan melunaskan saldo!
    const grossStr = '200000.00';
    midtransService.setMockStatus(orderId, {
      order_id: orderId,
      transaction_id: 'tx-s5-webhook-while-paused',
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
        transaction_id: 'tx-s5-webhook-while-paused',
        status_code: '200',
        transaction_status: 'settlement',
        payment_type: 'qris',
        gross_amount: grossStr,
        signature_key: sig,
      })
      .expect(200);

    const settledDonation = await donationModel.findOne({ orderId }).lean();
    expect(settledDonation!.status).toBe('SETTLEMENT');

    // Nonaktifkan ordersPaused -> donasi baru kembali berjalan
    await request(app.getHttpServer())
      .put('/v1/admin/system/controls')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        key: 'ordersPaused',
        paused: false,
        reason: 'Simulasi selesai, kanal pembayaran kembali normal',
      })
      .expect(200);

    await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${donor.token}`)
      .set('Idempotency-Key', 's5-order-after-resume')
      .send({ campaignId: activeCampId, amountIdr: '50000' })
      .expect(201);

    // 3. Uji publicationsPaused: blokir APPROVE (503), tetapi NEEDS_REVISION tetap boleh (200)
    const draftRes = await request(app.getHttpServer())
      .post('/v1/campaigns')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        title: 'Bantuan Paket Sembako Warga',
        category: 'SOSIAL',
        organizerType: 'COMMUNITY',
        privacyNoticeAcknowledged: true,
      })
      .expect(201);
    const subCampId = draftRes.body.id as string;

    await request(app.getHttpServer())
      .patch(`/v1/campaigns/${subCampId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        purpose: 'Penyaluran paket sembako untuk 20 keluarga prasejahtera.',
        generalLocation: 'Yogyakarta',
        beneficiaryRelation: 'Pengurus RW 02',
        maskedBeneficiaryLabel: 'Warga RW 02 (20 KK)',
        story: 'Distribusi bantuan pangan pokok bagi keluarga terdampak kenaikan harga.',
        targetIdr: '500000',
        endsAt: new Date(Date.now() + 25 * 86400_000).toISOString(),
        budgetItems: [{ label: 'Paket sembako', amountIdr: '500000' }],
        privacyNoticeAcknowledged: true,
        truthDeclarationAccepted: true,
      })
      .expect(200);

    const ktpId = await uploadPrivateDoc({
      userToken: owner.token,
      campaignId: subCampId,
      docType: 'KTP',
      fileName: 'ktp.pdf',
    });
    const letterId = await uploadPrivateDoc({
      userToken: owner.token,
      campaignId: subCampId,
      docType: 'OFFICIAL_LETTER',
      fileName: 'surat.pdf',
    });
    const propId = await uploadPrivateDoc({
      userToken: owner.token,
      campaignId: subCampId,
      docType: 'PROPOSAL',
      fileName: 'rab.pdf',
    });
    const docId = await uploadPrivateDoc({
      userToken: owner.token,
      campaignId: subCampId,
      docType: 'DOCUMENTATION',
      fileName: 'foto.pdf',
    });

    await request(app.getHttpServer())
      .post(`/v1/campaigns/${subCampId}/submit`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ truthDeclarationAccepted: true })
      .expect(200);

    await request(app.getHttpServer())
      .put('/v1/admin/system/controls')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        key: 'publicationsPaused',
        paused: true,
        reason: 'Audit mendadak prosedur verifikasi dokumen',
      })
      .expect(200);

    const blockedApprove = await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${subCampId}/decision`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        version: 1,
        action: 'APPROVE',
        checks: [
          { documentId: ktpId, docType: 'KTP', status: 'VALID' },
          {
            documentId: letterId,
            docType: 'OFFICIAL_LETTER',
            status: 'VALID',
            issuerConfirmationSource: 'Telepon kantor kelurahan',
          },
          { documentId: propId, docType: 'PROPOSAL', status: 'VALID' },
          { documentId: docId, docType: 'DOCUMENTATION', status: 'VALID' },
        ],
      })
      .expect(503);
    expect(blockedApprove.body.code).toBe('SERVICE_PAUSED_PUBLICATIONS');

    // NEEDS_REVISION tetap diperbolehkan saat publicationsPaused aktif
    await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${subCampId}/decision`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        version: 1,
        action: 'NEEDS_REVISION',
        publicNote: 'Mohon lampirkan stempel basah terbaru pada surat resmi kelurahan.',
      })
      .expect(200);

    const reviewEvents = await analyticsModel
      .find({ entityId: subCampId })
      .lean();
    const reviewEventNames = new Set(reviewEvents.map((e) => e.eventName));
    expect(reviewEventNames.has('submission_sent')).toBe(true);
    expect(reviewEventNames.has('review_decided')).toBe(true);

    await request(app.getHttpServer())
      .put('/v1/admin/system/controls')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        key: 'publicationsPaused',
        paused: false,
        reason: 'Audit selesai, publikasi kembali dibuka',
      })
      .expect(200);

    // 4. Uji payoutsPaused: blokir create/approve/record-transfer (503), reject tetap bisa melepas hold!
    // Jalankan rekonsiliasi agar donasi Rp200.000 berstatus dana cocok & dapat dicairkan (PRD 4.2)
    await request(app.getHttpServer())
      .post('/v1/admin/reconciliation/run')
      .set('Authorization', `Bearer ${maker.token}`)
      .send({
        periodDate: new Date().toISOString().slice(0, 10),
        providerSettlements: [
          { orderId, settledAmountIdr: '200000', feeIdr: '0' },
        ],
      })
      .expect(200);

    const payoutBeforePause = await request(app.getHttpServer())
      .post('/v1/admin/payouts')
      .set('Authorization', `Bearer ${maker.token}`)
      .send({
        campaignId: activeCampId,
        amountIdr: '100000',
        bankName: 'BCA',
        accountNumber: '1234567890',
        accountHolderName: 'Takmir Al-Ikhlas',
        recipientLabelMasked: 'Takmir A***',
        mandateNote: 'Tahap 1 material',
      })
      .expect(201);
    const payoutId = payoutBeforePause.body.id as string;

    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/verify-destination`)
      .set('Authorization', `Bearer ${approver.token}`)
      .send({ verificationSource: 'Verifikasi buku rekening takmir' })
      .expect(200);

    await request(app.getHttpServer())
      .put('/v1/admin/system/controls')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        key: 'payoutsPaused',
        paused: true,
        reason: 'Jeda keamanan sebelum rekonsiliasi ulang bank',
      })
      .expect(200);

    expect(
      (
        await request(app.getHttpServer())
          .post('/v1/admin/payouts')
          .set('Authorization', `Bearer ${maker.token}`)
          .send({
            campaignId: activeCampId,
            amountIdr: '50000',
            bankName: 'BCA',
            accountNumber: '1234567890',
            accountHolderName: 'Takmir Al-Ikhlas',
            recipientLabelMasked: 'Takmir A***',
            mandateNote: 'Tahap 2 tertahan',
          })
          .expect(503)
      ).body.code,
    ).toBe('SERVICE_PAUSED_PAYOUTS');

    expect(
      (
        await request(app.getHttpServer())
          .post(`/v1/admin/payouts/${payoutId}/approve`)
          .set('Authorization', `Bearer ${approver.token}`)
          .send({})
          .expect(503)
      ).body.code,
    ).toBe('SERVICE_PAUSED_PAYOUTS');

    // record-transfer juga diblokir 503 saat payoutsPaused aktif
    expect(
      (
        await request(app.getHttpServer())
          .post(`/v1/admin/payouts/${payoutId}/record-transfer`)
          .set('Authorization', `Bearer ${maker.token}`)
          .send({
            bankReference: 'REF-PAUSED-001',
            proofDocumentId: new Types.ObjectId().toHexString(),
          })
          .expect(503)
      ).body.code,
    ).toBe('SERVICE_PAUSED_PAYOUTS');

    // Penolakan (melepas reservasi hold) tetap diperbolehkan saat payoutsPaused aktif
    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/reject`)
      .set('Authorization', `Bearer ${approver.token}`)
      .send({ reason: 'Pembatalan untuk melepas reservasi saat jeda' })
      .expect(200);

    // Audit log mencatat pengaktifan dan penonaktifan kill switch
    const enabledAudits = await auditModel.countDocuments({
      action: 'KILL_SWITCH_ENABLED',
    });
    const disabledAudits = await auditModel.countDocuments({
      action: 'KILL_SWITCH_DISABLED',
    });
    expect(enabledAudits).toBe(3);
    expect(disabledAudits).toBe(2);
  });

  it('Analitik non-PII anti-spoofing, 6 KPI PRD Bagian 8, register 4 keputusan wajib PRD 7.1, dan sync-pending-orders', async () => {
    const owner = await createVerifiedUser('k.owner@example.com', 'Owner KPI');
    const donor = await createVerifiedUser('k.donor@example.com', 'Donor KPI');
    const admin = await createStaff({
      email: 'k.admin@smartsedekah.local',
      displayName: 'Admin KPI',
      roles: ['ADMIN'],
    });
    const maker = await createStaff({
      email: 'k.maker@smartsedekah.local',
      displayName: 'Maker KPI',
      roles: ['FINANCE_MAKER'],
    });
    const approver = await createStaff({
      email: 'k.approver@smartsedekah.local',
      displayName: 'Approver KPI',
      roles: ['FINANCE_APPROVER'],
    });

    const camp = await seedActiveCampaign(owner.user.id, 1_000_000n);
    const campId = String(camp._id);

    // 1. Event klien non-PII diterima (202), dan PII/email/pesan tidak disimpan
    await request(app.getHttpServer())
      .post('/v1/analytics/events')
      .send({
        eventName: 'campaign_view',
        platform: 'web',
        entityId: campId,
        sessionPseudoId: 'pseudo-sess-001',
      })
      .expect(202);
    await request(app.getHttpServer())
      .post('/v1/analytics/events')
      .set('Authorization', `Bearer ${donor.token}`)
      .send({
        eventName: 'donate_start',
        platform: 'web',
        entityId: campId,
      })
      .expect(202);
    await request(app.getHttpServer())
      .post('/v1/analytics/events')
      .set('Authorization', `Bearer ${donor.token}`)
      .send({
        eventName: 'checkout_open',
        platform: 'web',
        entityId: campId,
      })
      .expect(202);

    // Spoofing event uang/server dari klien wajib ditolak 400!
    for (const spoofed of [
      'payment_settled',
      'payout_confirmed',
      'order_created',
      'review_decided',
      'submission_sent',
      'update_published',
    ]) {
      await request(app.getHttpServer())
        .post('/v1/analytics/events')
        .send({ eventName: spoofed, platform: 'web', entityId: campId })
        .expect(400);
    }

    // 2. Buat pesanan PENDING -> ubah status di sisi penyedia -> jalankan sync-pending-orders!
    const donRes = await request(app.getHttpServer())
      .post('/v1/donations')
      .set('Authorization', `Bearer ${donor.token}`)
      .set('Idempotency-Key', 's5-sync-pending-1')
      .send({ campaignId: campId, amountIdr: '300000', message: 'DOA_RAHASIA_XYZ' })
      .expect(201);
    const orderId = donRes.body.orderId as string;

    midtransService.setMockStatus(orderId, {
      order_id: orderId,
      transaction_id: 'tx-s5-synced-by-job',
      status_code: '200',
      transaction_status: 'settlement',
      fraud_status: 'accept',
      payment_type: 'qris',
      gross_amount: '300000.00',
      currency: 'IDR',
      settlement_time: new Date().toISOString(),
    });

    const syncRes = await request(app.getHttpServer())
      .post('/v1/admin/system/sync-pending-orders')
      .set('Authorization', `Bearer ${maker.token}`)
      .send({})
      .expect(200);
    expect(syncRes.body.checkedCount).toBe(1);
    expect(syncRes.body.settledCount).toBe(1);

    // 3. Rekonsiliasi donasi Rp300.000, lalu jalankan payout PAID + usage report APPROVED agar event server lengkap tercatat
    await request(app.getHttpServer())
      .post('/v1/admin/reconciliation/run')
      .set('Authorization', `Bearer ${maker.token}`)
      .send({
        periodDate: new Date().toISOString().slice(0, 10),
        providerSettlements: [
          { orderId, settledAmountIdr: '300000', feeIdr: '0' },
        ],
      })
      .expect(200);

    const payoutRes = await request(app.getHttpServer())
      .post('/v1/admin/payouts')
      .set('Authorization', `Bearer ${maker.token}`)
      .send({
        campaignId: campId,
        amountIdr: '150000',
        bankName: 'BCA',
        accountNumber: '9988776655',
        accountHolderName: 'Takmir KPI',
        recipientLabelMasked: 'Takmir K***',
        mandateNote: 'Tahap 1 KPI',
      })
      .expect(201);
    const payoutId = payoutRes.body.id as string;
    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/verify-destination`)
      .set('Authorization', `Bearer ${approver.token}`)
      .send({ verificationSource: 'Verifikasi buku rekening resmi' })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/approve`)
      .set('Authorization', `Bearer ${approver.token}`)
      .send({})
      .expect(200);
    const proofRes = await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/proof?fileName=bukti.pdf`)
      .set('Authorization', `Bearer ${maker.token}`)
      .set('Content-Type', 'application/pdf')
      .send(await makeValidPdf('Bukti Transfer KPI'))
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/record-transfer`)
      .set('Authorization', `Bearer ${maker.token}`)
      .send({
        bankReference: 'S5-KPI-BNK-001',
        proofDocumentId: proofRes.body.proofDocumentId,
      })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/admin/payouts/${payoutId}/confirm`)
      .set('Authorization', `Bearer ${maker.token}`)
      .send({ outcome: 'PAID', note: 'Mutasi bank cocok' })
      .expect(200);

    const ur = await request(app.getHttpServer())
      .post(`/v1/campaigns/${campId}/usage-reports`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        spentAt: new Date().toISOString(),
        amountIdr: '100000',
        summary: 'Pembelian genteng dan paku untuk musholla',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/v1/usage-reports/${ur.body.id}/proof?visibility=PRIVATE&fileName=nota.pdf`)
      .set('Authorization', `Bearer ${owner.token}`)
      .set('Content-Type', 'application/pdf')
      .send(await makeValidPdf('Nota Genteng'))
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/usage-reports/${ur.body.id}/submit`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({})
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/admin/usage-reports/${ur.body.id}/review`)
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        action: 'APPROVE',
        publicSummary: 'Pengadaan genteng dan paku tahap pertama selesai dipasang.',
      })
      .expect(200);

    // Pastikan seluruh dokumen analytics_events bebas PII (email, pesan doa) & pakai HMAC hash
    const allEvents = await analyticsModel.find({}).lean();
    const rawDump = JSON.stringify(allEvents);
    expect(rawDump).not.toContain('k.donor@example.com');
    expect(rawDump).not.toContain('k.owner@example.com');
    expect(rawDump).not.toContain('DOA_RAHASIA_XYZ');
    expect(rawDump).not.toContain('pseudo-sess-001');
    const eventNames = new Set(allEvents.map((e) => e.eventName));
    expect(eventNames.has('campaign_view')).toBe(true);
    expect(eventNames.has('donate_start')).toBe(true);
    expect(eventNames.has('checkout_open')).toBe(true);
    expect(eventNames.has('order_created')).toBe(true);
    expect(eventNames.has('payment_settled')).toBe(true);
    expect(eventNames.has('payout_confirmed')).toBe(true);
    expect(eventNames.has('update_published')).toBe(true);

    // 4. Laporan 6 KPI PRD Bagian 8
    const kpiRes = await request(app.getHttpServer())
      .get('/v1/admin/analytics/kpis')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(kpiRes.body.kpis.length).toBe(6);
    const accuracy = kpiRes.body.kpis.find(
      (k: { key: string }) => k.key === 'fund_accuracy_anomalies',
    );
    expect(accuracy.value).toBe(0);
    expect(accuracy.meetsTarget).toBe(true);
    expect(
      kpiRes.body.byPlatform.some(
        (p: { platform: string; eventCount: number }) =>
          p.platform === 'web' && p.eventCount >= 3,
      ),
    ).toBe(true);
    expect(
      kpiRes.body.byPlatform.some(
        (p: { platform: string; eventCount: number }) =>
          p.platform === 'api' && p.eventCount >= 4,
      ),
    ).toBe(true);

    // 5. Register 4 keputusan wajib PRD 7.1
    const initReadiness = await request(app.getHttpServer())
      .get('/v1/admin/system/readiness')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(initReadiness.body.readyForPublicFunds).toBe(false);
    expect(initReadiness.body.totalCount).toBe(4);
    expect(initReadiness.body.approvedCount).toBe(0);

    // APPROVED tanpa evidenceRef wajib ditolak 400
    await request(app.getHttpServer())
      .put('/v1/admin/system/readiness/LEGAL_PUB')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        status: 'APPROVED',
        ownerName: 'Tim Legal',
      })
      .expect(400);

    // Kunci gate tidak dikenal wajib ditolak 400
    const badGate = await request(app.getHttpServer())
      .put('/v1/admin/system/readiness/UNKNOWN_GATE')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({
        status: 'PENDING',
        ownerName: 'Tim Legal',
      })
      .expect(400);
    expect(badGate.body.code).toBe('INVALID_READINESS_GATE');

    // Setujui seluruh 4 gate dengan bukti referensi -> readyForPublicFunds === true
    for (const gate of [
      'LEGAL_PUB',
      'PRIVACY_PDP',
      'FINANCE_MERCHANT',
      'OPS_QA_DRILLS',
    ]) {
      await request(app.getHttpServer())
        .put(`/v1/admin/system/readiness/${gate}`)
        .set('Authorization', `Bearer ${admin.token}`)
        .send({
          status: 'APPROVED',
          ownerName: 'Komite Peluncuran',
          evidenceRef: `DOC-PRD71-${gate}-2026-001`,
          notes: 'Bukti ditinjau dan disetujui untuk pilot produksi.',
        })
        .expect(200);
    }

    const readyRes = await request(app.getHttpServer())
      .get('/v1/admin/system/readiness')
      .set('Authorization', `Bearer ${admin.token}`)
      .expect(200);
    expect(readyRes.body.readyForPublicFunds).toBe(true);
    expect(readyRes.body.approvedCount).toBe(4);
  });
});
