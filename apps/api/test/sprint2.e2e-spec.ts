import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Model } from 'mongoose';
import { PDFDocument } from 'pdf-lib';
import request from 'supertest';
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
  Notification,
  NotificationDocument,
  OutboxEvent,
  OutboxEventDocument,
  StaffUser,
  StaffUserDocument,
  User,
  UserDocument,
  VerificationLog,
  VerificationLogDocument,
} from '../src/database/schemas';
import { MailService } from '../src/mail/mail.service';
import { MalwareScannerService } from '../src/storage/malware-scanner.service';
import { ObjectStorageService } from '../src/storage/object-storage.service';

async function makeValidPdfBuffer(label = 'Dokumen Uji'): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([420, 300]);
  page.drawText(label, { x: 40, y: 200, size: 14 });
  return Buffer.from(await doc.save());
}

function makeValidJpegWithExif(): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const exifPayload = Buffer.from(
    'Exif\0\0GPS_SECRET_COORDS=-6.175392,106.827153',
    'ascii',
  );
  const app1Len = Buffer.alloc(2);
  app1Len.writeUInt16BE(exifPayload.length + 2, 0);
  const app1 = Buffer.concat([Buffer.from([0xff, 0xe1]), app1Len, exifPayload]);
  const sof0 = Buffer.from([
    0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x64, 0x00, 0x64, 0x01, 0x01, 0x11,
    0x00,
  ]);
  const sos = Buffer.from([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xaa, 0xbb,
    0xff, 0xd9,
  ]);
  return Buffer.concat([soi, app1, sof0, sos]);
}

describe('Sprint 2 Pengajuan & Verifikasi (U06, U07, A01, A02, Penyimpanan Privat) — E2E', () => {
  let app: INestApplication;
  let mailService: MailService;
  let malwareScanner: MalwareScannerService;
  let storageService: ObjectStorageService;

  let userModel: Model<UserDocument>;
  let staffModel: Model<StaffUserDocument>;
  let authTokenModel: Model<AuthTokenDocument>;
  let auditModel: Model<AuditLogDocument>;
  let campaignModel: Model<CampaignDocument>;
  let versionModel: Model<CampaignVersionDocument>;
  let documentModel: Model<DocumentAssetDocument>;
  let verificationLogModel: Model<VerificationLogDocument>;
  let outboxModel: Model<OutboxEventDocument>;
  let notificationModel: Model<NotificationDocument>;
  let mfaEncryptionKeyHex: string;

  const createVerifiedUserAndLogin = async (
    email: string,
    displayName: string,
    password = 'Password123',
  ) => {
    await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({ email, password, displayName })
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
      .send({ email, password })
      .expect(200);

    return {
      user: loginRes.body.user,
      token: loginRes.body.accessToken as string,
    };
  };

  const createStaffAndLogin = async (params: {
    email: string;
    displayName: string;
    password: string;
    roles: ('VERIFIER' | 'ADMIN' | 'FINANCE_MAKER' | 'FINANCE_APPROVER')[];
  }) => {
    const secret = generateTotpSecret();
    const doc = await staffModel.create({
      emailNormalized: params.email.toLowerCase(),
      email: params.email.toLowerCase(),
      displayName: params.displayName,
      passwordHash: hashPasswordArgon2id(params.password),
      roles: params.roles,
      status: 'ACTIVE',
      mfaEnabled: true,
      mfaSecretEncrypted: encryptMfaSecret(secret, mfaEncryptionKeyHex),
      sessionVersion: 1,
      lastActivityAt: new Date(),
    });

    const step1 = await request(app.getHttpServer())
      .post('/v1/admin/auth/login')
      .send({ email: params.email, password: params.password })
      .expect(200);
    const code = generateTotpCode(secret);
    const step2 = await request(app.getHttpServer())
      .post('/v1/admin/auth/mfa/verify')
      .send({ challengeToken: step1.body.challengeToken, code })
      .expect(200);

    return {
      doc,
      token: step2.body.accessToken as string,
    };
  };

  const uploadDoc = async (params: {
    userToken: string;
    campaignId: string;
    visibility?: 'PRIVATE' | 'PUBLIC_PHOTO';
    docType?: 'KTP' | 'OFFICIAL_LETTER' | 'PROPOSAL' | 'DOCUMENTATION';
    fileName: string;
    mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
    buffer: Buffer;
    expectedPutStatus?: number;
  }) => {
    const ticketRes = await request(app.getHttpServer())
      .post('/v1/documents/upload-url')
      .set('Authorization', `Bearer ${params.userToken}`)
      .send({
        campaignId: params.campaignId,
        visibility: params.visibility || 'PRIVATE',
        docType: params.docType,
        fileName: params.fileName,
        mimeType: params.mimeType,
        sizeBytes: params.buffer.length,
      })
      .expect(201);

    const putRes = await request(app.getHttpServer())
      .put(ticketRes.body.uploadUrl)
      .set('Authorization', `Bearer ${params.userToken}`)
      .set('Content-Type', params.mimeType)
      .send(params.buffer)
      .expect(params.expectedPutStatus ?? 200);

    return { ticket: ticketRes.body, result: putRes.body };
  };

  const futureDateIso = () =>
    new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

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

    mailService = app.get(MailService);
    malwareScanner = app.get(MalwareScannerService);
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
    if (app) {
      await app.close();
    }
    await stopMemoryReplSet();
  });

  beforeEach(async () => {
    malwareScanner.setSimulateFailureForTests(false);
    mailService.clearCapturedEmails();
    await storageService.clearLocalTestStorage();
    await Promise.all([
      userModel.deleteMany({}),
      staffModel.deleteMany({}),
      authTokenModel.deleteMany({}),
      auditModel.deleteMany({}),
      campaignModel.deleteMany({}),
      versionModel.deleteMany({}),
      documentModel.deleteMany({}),
      verificationLogModel.deleteMany({}),
      outboxModel.deleteMany({}),
      notificationModel.deleteMany({}),
    ]);
  });

  it('U06 — draf lintas perangkat, validasi anggaran == target, keamanan unggah 5MB/magic bytes/PDF terkunci/malware/scanner gagal, serta penguncian versi', async () => {
    // 1. Akun belum verifikasi email ditolak membuat draf
    await request(app.getHttpServer())
      .post('/v1/auth/register')
      .send({
        email: 'unverified@example.com',
        password: 'Password123',
        displayName: 'Belum Verif',
      })
      .expect(201);
    const unverifiedLogin = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: 'unverified@example.com', password: 'Password123' })
      .expect(200);
    await request(app.getHttpServer())
      .post('/v1/campaigns')
      .set('Authorization', `Bearer ${unverifiedLogin.body.accessToken}`)
      .send({})
      .expect(403);

    // 2. Pengguna terverifikasi (Yusuf) membuat draf dari perangkat 1
    const yusuf = await createVerifiedUserAndLogin(
      'yusuf@example.com',
      'Yusuf Penggalang',
    );
    const draftRes = await request(app.getHttpServer())
      .post('/v1/campaigns')
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({ title: 'Bantuan Air Bersih Desa Sukamaju' })
      .expect(201);
    const campaignId = draftRes.body.id as string;
    const slug = draftRes.body.slug as string;

    // Tautan draf tidak pernah menampilkan isi di API publik (PRD U02)
    await request(app.getHttpServer())
      .get(`/v1/campaigns/${campaignId}`)
      .expect(404);
    await request(app.getHttpServer())
      .get(`/v1/campaigns/${slug}`)
      .expect(404);

    // Unggah dokumen sebelum menyetujui pemberitahuan privasi ditolak 400
    await request(app.getHttpServer())
      .post('/v1/documents/upload-url')
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({
        campaignId,
        visibility: 'PRIVATE',
        docType: 'KTP',
        fileName: 'ktp.jpg',
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
      })
      .expect(400);

    // Autosave draf dari perangkat 1 (dengan selisih anggaran dulu untuk uji validasi)
    await request(app.getHttpServer())
      .patch(`/v1/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({
        title: 'Bantuan Air Bersih 40 KK Desa Sukamaju',
        category: 'INFRASTRUKTUR',
        organizerType: 'COMMUNITY',
        purpose: 'Pengadaan pompa air dan pipa distribusi untuk 40 kepala keluarga',
        generalLocation: 'Kecamatan Sukamaju, Jawa Barat',
        beneficiaryRelation: 'Pengurus RT 04',
        maskedBeneficiaryLabel: 'Warga RT 04 Dusun Harapan (40 KK)',
        story:
          'Warga RT 04 Dusun Harapan mengalami kekeringan selama 4 bulan terakhir sehingga membutuhkan sistem pompa air bersih komunal.',
        targetIdr: '10000000',
        endsAt: futureDateIso(),
        budgetItems: [{ label: 'Pompa air & pipa', amountIdr: '8000000' }],
        privacyNoticeAcknowledged: true,
      })
      .expect(200);

    // Login perangkat kedua -> draf tersimpan otomatis terbaca utuh lintas perangkat!
    const device2Login = await request(app.getHttpServer())
      .post('/v1/auth/login')
      .send({ email: 'yusuf@example.com', password: 'Password123' })
      .expect(200);
    const device2Detail = await request(app.getHttpServer())
      .get(`/v1/campaigns/mine/${campaignId}`)
      .set('Authorization', `Bearer ${device2Login.body.accessToken}`)
      .expect(200);
    expect(device2Detail.body.currentVersion.title).toBe(
      'Bantuan Air Bersih 40 KK Desa Sukamaju',
    );
    expect(device2Detail.body.currentVersion.targetIdr).toBe('10000000');

    // 3. Uji keamanan unggahan dokumen (PRD Bagian 7)
    // a. Ukuran > 5 MB ditolak di upload-url
    await request(app.getHttpServer())
      .post('/v1/documents/upload-url')
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({
        campaignId,
        visibility: 'PRIVATE',
        docType: 'PROPOSAL',
        fileName: 'besar.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 5 * 1024 * 1024 + 10,
      })
      .expect(400);

    // b. Magic bytes palsu (.pdf berisi teks biasa) ditolak 400
    await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      docType: 'PROPOSAL',
      fileName: 'palsu.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('NOT_A_REAL_PDF_FILE', 'ascii'),
      expectedPutStatus: 400,
    });

    // c. PDF terkunci (/Encrypt) ditolak 400 dengan pesan buka kunci
    const lockedPdf = Buffer.from(
      '%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Encrypt 2 0 R >>\n%%EOF',
      'latin1',
    );
    const lockedRes = await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      docType: 'PROPOSAL',
      fileName: 'terkunci.pdf',
      mimeType: 'application/pdf',
      buffer: lockedPdf,
      expectedPutStatus: 400,
    });
    expect(lockedRes.result.code).toBe('FILE_LOCKED_OR_ENCRYPTED');

    // d. Tautan unggah sekali pakai: pakai ulang token gagal 400
    const validPdf = await makeValidPdfBuffer('Proposal Lengkap');
    const cleanUpload = await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      docType: 'PROPOSAL',
      fileName: 'proposal-v1.pdf',
      mimeType: 'application/pdf',
      buffer: validPdf,
      expectedPutStatus: 200,
    });
    await request(app.getHttpServer())
      .put(cleanUpload.ticket.uploadUrl)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .set('Content-Type', 'application/pdf')
      .send(validPdf)
      .expect(400);

    // e. Berkas terinfeksi EICAR ditolak 422 & memblokir submit sambil menunjuk berkas terkait
    const eicarPdf = Buffer.from(
      '%PDF-1.7\n% X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*\n%%EOF',
      'latin1',
    );
    const infectedUpload = await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      docType: 'DOCUMENTATION',
      fileName: 'virus.pdf',
      mimeType: 'application/pdf',
      buffer: eicarPdf,
      expectedPutStatus: 422,
    });
    expect(infectedUpload.result.code).toBe('DOCUMENT_INFECTED');

    // Lengkapi 3 berkas lain & cocokkan anggaran agar kita bisa uji submit gagal menunjuk berkas INFECTED
    const validJpeg = makeValidJpegWithExif();
    await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      docType: 'KTP',
      fileName: 'ktp-yusuf.jpg',
      mimeType: 'image/jpeg',
      buffer: validJpeg,
    });
    await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      docType: 'OFFICIAL_LETTER',
      fileName: 'surat-rt.pdf',
      mimeType: 'application/pdf',
      buffer: await makeValidPdfBuffer('Surat Resmi RT 04'),
    });
    await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      docType: 'DOCUMENTATION',
      fileName: 'foto-kebutuhan.jpg',
      mimeType: 'image/jpeg',
      buffer: validJpeg,
    });

    // Submit ditolak dulu karena anggaran 8jt != target 10jt
    const badBudgetSubmit = await request(app.getHttpServer())
      .post(`/v1/campaigns/${campaignId}/submit`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({ truthDeclarationAccepted: true })
      .expect(400);
    expect(badBudgetSubmit.body.code).toBe('SUBMISSION_VALIDATION_FAILED');

    // Perbaiki anggaran jadi pas Rp10.000.000
    await request(app.getHttpServer())
      .patch(`/v1/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({
        budgetItems: [
          { label: 'Pompa air', amountIdr: '6000000' },
          { label: 'Pipa & instalasi', amountIdr: '4000000' },
        ],
      })
      .expect(200);

    // Submit masih ditolak 422 karena berkas INFECTED masih menempel, menunjuk ID berkas terkait!
    const failSubmitInfected = await request(app.getHttpServer())
      .post(`/v1/campaigns/${campaignId}/submit`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({ truthDeclarationAccepted: true })
      .expect(422);
    expect(failSubmitInfected.body.code).toBe('DOCUMENT_TECHNICAL_CHECK_FAILED');
    expect(failSubmitInfected.body.details.failedDocuments[0].documentId).toBe(
      infectedUpload.ticket.documentId,
    );

    // Lepas berkas INFECTED
    await request(app.getHttpServer())
      .delete(`/v1/documents/${infectedUpload.ticket.documentId}`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .expect(200);

    // f. Simulasikan kegagalan pemindai -> status tetap PENDING & submit ditolak menunjuk berkas tersebut
    malwareScanner.setSimulateFailureForTests(true);
    const pendingUpload = await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      docType: 'DOCUMENTATION',
      fileName: 'tunggu-scan.jpg',
      mimeType: 'image/jpeg',
      buffer: validJpeg,
      expectedPutStatus: 200,
    });
    expect(pendingUpload.result.scanStatus).toBe('PENDING');

    const failSubmitPending = await request(app.getHttpServer())
      .post(`/v1/campaigns/${campaignId}/submit`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({ truthDeclarationAccepted: true })
      .expect(422);
    expect(failSubmitPending.body.details.failedDocuments[0].documentId).toBe(
      pendingUpload.ticket.documentId,
    );
    malwareScanner.setSimulateFailureForTests(false);
    await request(app.getHttpServer())
      .delete(`/v1/documents/${pendingUpload.ticket.documentId}`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .expect(200);

    // Unggah foto publik JPEG ber-EXIF GPS -> metadata dihapus, belum masuk penyimpanan publik sebelum disetujui
    const publicPhotoUpload = await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      visibility: 'PUBLIC_PHOTO',
      fileName: 'sampul.jpg',
      mimeType: 'image/jpeg',
      buffer: validJpeg,
    });
    expect(publicPhotoUpload.result.scanStatus).toBe('CLEAN');
    expect(publicPhotoUpload.result.publicUrl).toBeNull();

    // Pratinjau publik milik pemohon tidak memuat KTP / objectKey
    const previewRes = await request(app.getHttpServer())
      .get(`/v1/campaigns/mine/${campaignId}/preview`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .expect(200);
    expect(JSON.stringify(previewRes.body)).not.toContain('ktp-yusuf');
    expect(JSON.stringify(previewRes.body)).not.toContain('OFFICIAL_LETTER');

    // 4. Submit berhasil -> mengunci versi, memberi nomor pengajuan, kirim notifikasi in-app & email
    const submitRes = await request(app.getHttpServer())
      .post(`/v1/campaigns/${campaignId}/submit`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({ truthDeclarationAccepted: true })
      .expect(200);

    expect(submitRes.body.status).toBe('PENDING_VERIFICATION');
    expect(submitRes.body.submissionNumber).toMatch(/^SS-\d{4}-[0-9A-F]{6}$/);
    expect(submitRes.body.currentVersion.lockedAt).toBeTruthy();

    // Mengedit versi yang sudah dikunci ditolak 409
    await request(app.getHttpServer())
      .patch(`/v1/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({ title: 'Percobaan ubah versi terkunci' })
      .expect(409);

    // Notifikasi in-app & email pengajuan diterima
    const notifsRes = await request(app.getHttpServer())
      .get('/v1/notifications')
      .set('Authorization', `Bearer ${yusuf.token}`)
      .expect(200);
    expect(notifsRes.body.unreadCount).toBe(1);
    expect(
      mailService.getCapturedEmails({
        to: 'yusuf@example.com',
        purpose: 'CAMPAIGN_SUBMITTED',
      }).length,
    ).toBe(1);
  });

  it('A01, A02 & U07 — batas akses staf, pratinjau ber-watermark <=60 dtk, revisi versi baru, konflik 409 serentak, tolak versi lama, isolasi catatan internal & nol kebocoran KTP', async () => {
    const yusuf = await createVerifiedUserAndLogin(
      'yusuf@example.com',
      'Yusuf Penggalang',
    );
    const verifier = await createStaffAndLogin({
      email: 'siti.verifier@smartsedekah.local',
      displayName: 'Siti Verifikator',
      password: 'VerifierPassword123',
      roles: ['VERIFIER'],
    });
    const admin1 = await createStaffAndLogin({
      email: 'maya.admin1@smartsedekah.local',
      displayName: 'Maya Admin 1',
      password: 'AdminPassword123',
      roles: ['ADMIN'],
    });
    const admin2 = await createStaffAndLogin({
      email: 'budi.admin2@smartsedekah.local',
      displayName: 'Budi Admin 2',
      password: 'AdminPassword123',
      roles: ['ADMIN'],
    });
    const finance = await createStaffAndLogin({
      email: 'agus.finance@smartsedekah.local',
      displayName: 'Agus Keuangan',
      password: 'FinancePassword123',
      roles: ['FINANCE_MAKER'],
    });

    // Buat & kirim kampanye v1 lengkap
    const draft = await request(app.getHttpServer())
      .post('/v1/campaigns')
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({ privacyNoticeAcknowledged: true })
      .expect(201);
    const campaignId = draft.body.id as string;
    const slug = draft.body.slug as string;

    await request(app.getHttpServer())
      .patch(`/v1/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({
        title: 'Beasiswa Anak Yatim Panti Asuhan Harapan',
        category: 'PENDIDIKAN',
        organizerType: 'ORGANIZATION',
        purpose: 'Biaya SPP dan seragam sekolah 25 anak panti selama satu semester',
        generalLocation: 'Kota Bandung, Jawa Barat',
        beneficiaryRelation: 'Pengurus Yayasan Harapan',
        maskedBeneficiaryLabel: '25 Siswa Panti Asuhan Harapan',
        story:
          'Dana akan disalurkan bertahap langsung ke sekolah untuk melunasi SPP dan perlengkapan belajar 25 siswa panti asuhan.',
        targetIdr: '15000000',
        endsAt: futureDateIso(),
        budgetItems: [
          { label: 'SPP satu semester', amountIdr: '10000000' },
          { label: 'Seragam & buku', amountIdr: '5000000' },
        ],
        privacyNoticeAcknowledged: true,
      })
      .expect(200);

    const ktpDoc = await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      docType: 'KTP',
      fileName: 'ktp-pengurus.jpg',
      mimeType: 'image/jpeg',
      buffer: makeValidJpegWithExif(),
    });
    const letterDocV1 = await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      docType: 'OFFICIAL_LETTER',
      fileName: 'surat-yayasan-v1.pdf',
      mimeType: 'application/pdf',
      buffer: await makeValidPdfBuffer('Surat Yayasan v1'),
    });
    const proposalDoc = await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      docType: 'PROPOSAL',
      fileName: 'proposal-beasiswa.pdf',
      mimeType: 'application/pdf',
      buffer: await makeValidPdfBuffer('Proposal Beasiswa'),
    });
    const documentationDoc = await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      docType: 'DOCUMENTATION',
      fileName: 'dokumentasi-kelas.jpg',
      mimeType: 'image/jpeg',
      buffer: makeValidJpegWithExif(),
    });
    await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      visibility: 'PUBLIC_PHOTO',
      fileName: 'sampul-sekolah.jpg',
      mimeType: 'image/jpeg',
      buffer: makeValidJpegWithExif(),
    });

    await request(app.getHttpServer())
      .post(`/v1/campaigns/${campaignId}/submit`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({ truthDeclarationAccepted: true })
      .expect(200);

    // 1. Batas akses: token pengguna umum ditolak 403 di seluruh rute kampanye/dokumen staf & dicatat audit
    const staffCampaignRoutes: Array<{ method: 'get' | 'post'; path: string }> = [
      { method: 'get', path: '/v1/admin/campaigns/queue' },
      { method: 'get', path: `/v1/admin/campaigns/${campaignId}` },
      { method: 'post', path: `/v1/admin/campaigns/${campaignId}/claim` },
      {
        method: 'post',
        path: `/v1/admin/documents/${ktpDoc.ticket.documentId}/preview-token`,
      },
      { method: 'post', path: `/v1/admin/campaigns/${campaignId}/recommendation` },
      { method: 'post', path: `/v1/admin/campaigns/${campaignId}/decision` },
    ];
    for (const r of staffCampaignRoutes) {
      const res = await request(app.getHttpServer())
        [r.method](r.path)
        .set('Authorization', `Bearer ${yusuf.token}`)
        .expect(403);
      expect(res.body.code).toBe('USER_TOKEN_FORBIDDEN_ON_STAFF_API');
    }

    // Keuangan (FINANCE_MAKER) ditolak 403 pada antrean & pratinjau KTP
    await request(app.getHttpServer())
      .get('/v1/admin/campaigns/queue')
      .set('Authorization', `Bearer ${finance.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .post(`/v1/admin/documents/${ktpDoc.ticket.documentId}/preview-token`)
      .set('Authorization', `Bearer ${finance.token}`)
      .expect(403);

    // 2. A01: Filter antrean, klaim tugas, dan pratinjau dokumen ber-watermark (<= 60 detik)
    const queueRes = await request(app.getHttpServer())
      .get('/v1/admin/campaigns/queue?status=PENDING_VERIFICATION&category=PENDIDIKAN&unassigned=true')
      .set('Authorization', `Bearer ${verifier.token}`)
      .expect(200);
    expect(queueRes.body.items.length).toBe(1);
    expect(queueRes.body.items[0].id).toBe(campaignId);

    // Verifikator ditolak membuka KTP sebelum mengambil tugas (PRD 3.2)
    await request(app.getHttpServer())
      .post(`/v1/admin/documents/${ktpDoc.ticket.documentId}/preview-token`)
      .set('Authorization', `Bearer ${verifier.token}`)
      .expect(403);

    // Verifikator ambil tugas
    await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${campaignId}/claim`)
      .set('Authorization', `Bearer ${verifier.token}`)
      .expect(200);

    // Pratinjau dokumen KTP ber-watermark <=60 detik, no-store, tercatat di audit_logs
    const previewTicketRes = await request(app.getHttpServer())
      .post(`/v1/admin/documents/${ktpDoc.ticket.documentId}/preview-token`)
      .set('Authorization', `Bearer ${verifier.token}`)
      .expect(200);
    expect(previewTicketRes.body.ttlSeconds).toBeLessThanOrEqual(60);

    const previewBinaryRes = await request(app.getHttpServer())
      .get(previewTicketRes.body.previewUrl)
      .set('Authorization', `Bearer ${verifier.token}`)
      .expect(200);
    expect(previewBinaryRes.headers['cache-control']).toContain('private');
    expect(previewBinaryRes.headers['cache-control']).toContain('no-store');
    expect(previewBinaryRes.headers['x-watermark-text']).toContain(
      'siti.verifier@smartsedekah.local',
    );
    expect(previewBinaryRes.body.toString('utf8')).toContain(
      'siti.verifier@smartsedekah.local',
    );

    // Staf lain (Admin 1) tidak boleh memakai ulang token pratinjau milik Verifikator
    await request(app.getHttpServer())
      .get(previewTicketRes.body.previewUrl)
      .set('Authorization', `Bearer ${admin1.token}`)
      .expect(403);

    const previewAudits = await auditModel.find({
      action: { $in: ['DOCUMENT_PREVIEW_TOKEN_ISSUED', 'DOCUMENT_PREVIEW_RENDER'] },
      resourceId: ktpDoc.ticket.documentId,
      outcome: 'SUCCESS',
    });
    expect(previewAudits.length).toBe(2);

    // 3. A01: Rekomendasi ditolak bila ada cek wajib kosong atau surat resmi VALID tanpa konfirmasi penerbit
    await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${campaignId}/recommendation`)
      .set('Authorization', `Bearer ${verifier.token}`)
      .send({
        version: 1,
        recommendation: 'APPROVE',
        checks: [
          { documentId: ktpDoc.ticket.documentId, docType: 'KTP', status: 'VALID' },
        ],
      })
      .expect(400);

    // Verifikator tidak boleh memanggil endpoint keputusan Admin (403)
    await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${campaignId}/decision`)
      .set('Authorization', `Bearer ${verifier.token}`)
      .send({ version: 1, action: 'APPROVE' })
      .expect(403);

    // Verifikator memberi rekomendasi NEEDS_REVISION pada surat resmi v1
    await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${campaignId}/recommendation`)
      .set('Authorization', `Bearer ${verifier.token}`)
      .send({
        version: 1,
        recommendation: 'NEEDS_REVISION',
        checks: [
          { documentId: ktpDoc.ticket.documentId, docType: 'KTP', status: 'VALID' },
          {
            documentId: letterDocV1.ticket.documentId,
            docType: 'OFFICIAL_LETTER',
            status: 'NEEDS_REVISION',
            note: 'Tanggal surat tidak terbaca dan stempel belum lengkap',
          },
          {
            documentId: proposalDoc.ticket.documentId,
            docType: 'PROPOSAL',
            status: 'VALID',
          },
          {
            documentId: documentationDoc.ticket.documentId,
            docType: 'DOCUMENTATION',
            status: 'VALID',
          },
        ],
        fieldNotes: [
          {
            field: 'story',
            status: 'NEEDS_REVISION',
            note: 'Tambahkan jadwal bulan penyaluran SPP',
          },
        ],
        publicNote: 'Mohon unggah ulang surat resmi yang terbaca jelas.',
        internalNote: 'RAHASIA_INTERNAL_VERIFIER_JANGAN_BOCOR',
      })
      .expect(200);

    // 4. A02: Admin ditolak jika revisi tanpa alasan (400) atau setujui saat cek belum semua valid (400)
    await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${campaignId}/decision`)
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({ version: 1, action: 'NEEDS_REVISION', publicNote: 'kurang' })
      .expect(400);

    await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${campaignId}/decision`)
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({ version: 1, action: 'APPROVE' })
      .expect(400);

    // Admin 1 memutuskan NEEDS_REVISION dengan publicNote vs internalNote terpisah
    await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${campaignId}/decision`)
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({
        version: 1,
        action: 'NEEDS_REVISION',
        publicNote:
          'Mohon perbaiki surat resmi yayasan yang berstempel jelas dan lengkapi jadwal penyaluran pada cerita.',
        internalNote: 'RAHASIA_INTERNAL_ADMIN_KONFIRMASI_ULANG',
      })
      .expect(200);

    // 5. U07: Pemohon melihat status, catatan publik & per berkas, NOTIFIKASI, namun TIDAK PERNAH melihat internalNote
    const ownerAfterRev = await request(app.getHttpServer())
      .get(`/v1/campaigns/mine/${campaignId}`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .expect(200);
    expect(ownerAfterRev.body.status).toBe('NEEDS_REVISION');
    expect(ownerAfterRev.body.lastDecisionAt).toBeTruthy();
    const ownerJson = JSON.stringify(ownerAfterRev.body);
    expect(ownerJson).toContain('surat resmi yayasan');
    expect(ownerJson).not.toContain('RAHASIA_INTERNAL_VERIFIER_JANGAN_BOCOR');
    expect(ownerJson).not.toContain('RAHASIA_INTERNAL_ADMIN_KONFIRMASI_ULANG');

    expect(
      mailService.getCapturedEmails({
        to: 'yusuf@example.com',
        purpose: 'CAMPAIGN_NEEDS_REVISION',
      }).length,
    ).toBe(1);

    // 6. U07: Pemohon membuat revisi v2 -> melepas surat lama dari v2 & mengunggah surat baru (v1 tetap utuh auditable!)
    const revStart = await request(app.getHttpServer())
      .post(`/v1/campaigns/${campaignId}/revisions`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({})
      .expect(201);
    expect(revStart.body.version).toBe(2);
    expect(revStart.body.status).toBe('DRAFT');

    await request(app.getHttpServer())
      .delete(`/v1/documents/${letterDocV1.ticket.documentId}`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .expect(200);

    const letterDocV2 = await uploadDoc({
      userToken: yusuf.token,
      campaignId,
      docType: 'OFFICIAL_LETTER',
      fileName: 'surat-yayasan-v2-stempel.pdf',
      mimeType: 'application/pdf',
      buffer: await makeValidPdfBuffer('Surat Resmi Yayasan v2 Berstempel'),
    });

    await request(app.getHttpServer())
      .patch(`/v1/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({
        story:
          'Dana disalurkan setiap tanggal 5 bulan Januari hingga Juni 2027 langsung ke bendahara sekolah untuk 25 siswa panti asuhan.',
      })
      .expect(200);

    await request(app.getHttpServer())
      .post(`/v1/campaigns/${campaignId}/submit`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({ truthDeclarationAccepted: true })
      .expect(200);

    // Pastikan versi lama v1 & berkas lamanya tetap utuh di riwayat Admin (PRD U07)
    const adminDetailV2 = await request(app.getHttpServer())
      .get(`/v1/admin/campaigns/${campaignId}`)
      .set('Authorization', `Bearer ${admin1.token}`)
      .expect(200);
    expect(adminDetailV2.body.versions.length).toBe(2);
    const v1Record = adminDetailV2.body.versions.find(
      (v: { version: number }) => v.version === 1,
    );
    expect(
      v1Record.documents.some(
        (d: { id: string }) => d.id === letterDocV1.ticket.documentId,
      ),
    ).toBe(true);

    // Verifikator memverifikasi v2 dengan seluruh 4 berkas VALID + konfirmasi penerbit independen
    await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${campaignId}/recommendation`)
      .set('Authorization', `Bearer ${verifier.token}`)
      .send({
        version: 2,
        recommendation: 'APPROVE',
        checks: [
          { documentId: ktpDoc.ticket.documentId, docType: 'KTP', status: 'VALID' },
          {
            documentId: letterDocV2.ticket.documentId,
            docType: 'OFFICIAL_LETTER',
            status: 'VALID',
            issuerConfirmationSource:
              'Telepon resmi Kelurahan Sukajadi 022-5550911 (Ibu Rina)',
          },
          {
            documentId: proposalDoc.ticket.documentId,
            docType: 'PROPOSAL',
            status: 'VALID',
          },
          {
            documentId: documentationDoc.ticket.documentId,
            docType: 'DOCUMENTATION',
            status: 'VALID',
          },
        ],
        internalNote: 'Semua berkas v2 terverifikasi valid.',
      })
      .expect(200);

    // 7. A02: Versi lama (version: 1) TIDAK BISA disetujui -> 409 Conflict!
    const staleRes = await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${campaignId}/decision`)
      .set('Authorization', `Bearer ${admin1.token}`)
      .send({ version: 1, action: 'APPROVE' })
      .expect(409);
    expect(staleRes.body.code).toBe('CAMPAIGN_VERSION_CONFLICT');

    // Larangan persetujuan kampanye sendiri (SoD: staf ber-email sama dengan penggalang)
    const selfAdmin = await createStaffAndLogin({
      email: 'yusuf@example.com',
      displayName: 'Yusuf Admin Konflik Kepentingan',
      password: 'AdminPassword123',
      roles: ['ADMIN'],
    });
    await request(app.getHttpServer())
      .post(`/v1/admin/campaigns/${campaignId}/decision`)
      .set('Authorization', `Bearer ${selfAdmin.token}`)
      .send({ version: 2, action: 'APPROVE' })
      .expect(403);

    // 8. A02: Dua keputusan bersamaan (Admin 1 & Admin 2) -> tepat SATU 200 dan SATU 409 Conflict!
    const [race1, race2] = await Promise.all([
      request(app.getHttpServer())
        .post(`/v1/admin/campaigns/${campaignId}/decision`)
        .set('Authorization', `Bearer ${admin1.token}`)
        .send({
          version: 2,
          action: 'APPROVE',
          publicNote: 'Kampanye disetujui dan siap menerima donasi.',
          internalNote: 'Disetujui Admin 1',
        }),
      request(app.getHttpServer())
        .post(`/v1/admin/campaigns/${campaignId}/decision`)
        .set('Authorization', `Bearer ${admin2.token}`)
        .send({
          version: 2,
          action: 'APPROVE',
          publicNote: 'Kampanye disetujui Admin 2.',
          internalNote: 'Disetujui Admin 2',
        }),
    ]);

    const raceStatuses = [race1.status, race2.status].sort();
    expect(raceStatuses).toEqual([200, 409]);

    // 9. API Publik hanya menampilkan versi v2 aktif & NOL kebocoran KTP/berkas privat/internalNote!
    const publicListRes = await request(app.getHttpServer())
      .get('/v1/campaigns?category=PENDIDIKAN&q=Beasiswa')
      .expect(200);
    expect(publicListRes.body.items.length).toBe(1);
    const pubCampaign = publicListRes.body.items[0];
    expect(pubCampaign.version).toBe(2);
    expect(pubCampaign.verifiedAt).toBeTruthy();
    expect(pubCampaign.verificationScope).toBeTruthy();

    const pubDetailRes = await request(app.getHttpServer())
      .get(`/v1/campaigns/${slug}`)
      .expect(200);
    const pubJson = JSON.stringify(pubDetailRes.body);
    expect(pubJson).not.toContain('KTP');
    expect(pubJson).not.toContain('OFFICIAL_LETTER');
    expect(pubJson).not.toContain('ktp-pengurus');
    expect(pubJson).not.toContain('documentIds');
    expect(pubJson).not.toContain('internalNote');
    expect(pubJson).not.toContain('yusuf@example.com');

    // Foto publik yang disetujui dapat diakses & bebas metadata EXIF/GPS!
    expect(pubDetailRes.body.publicPhotos.length).toBe(1);
    const publicPhotoRes = await request(app.getHttpServer())
      .get(pubDetailRes.body.publicPhotos[0].url)
      .expect(200);
    expect(publicPhotoRes.body.toString('ascii')).not.toContain(
      'GPS_SECRET_COORDS',
    );

    // Percobaan mengakses objectKey KTP lewat rute media publik ditolak 404!
    const ktpDbDoc = await documentModel
      .findById(ktpDoc.ticket.documentId)
      .lean();
    await request(app.getHttpServer())
      .get(`/v1/public/media/${ktpDbDoc!.objectKey}`)
      .expect(404);

    // 10. PRD 5.2 langkah 7: perubahan material setelah aktif menjeda publikasi & membuat versi v3
    const materialRev = await request(app.getHttpServer())
      .post(`/v1/campaigns/${campaignId}/revisions`)
      .set('Authorization', `Bearer ${yusuf.token}`)
      .send({
        reason: 'Penyesuaian rincian anggaran seragam karena kenaikan harga sekolah',
      })
      .expect(201);
    expect(materialRev.body.status).toBe('PAUSED');
    expect(materialRev.body.version).toBe(3);

    // Saat PAUSED, kampanye langsung berhenti tampil di API publik (404)
    await request(app.getHttpServer())
      .get(`/v1/campaigns/${slug}`)
      .expect(404);

    expect(
      mailService.getCapturedEmails({
        to: 'yusuf@example.com',
        purpose: 'CAMPAIGN_APPROVED',
      }).length,
    ).toBe(1);
    expect(
      mailService.getCapturedEmails({
        to: 'yusuf@example.com',
        purpose: 'CAMPAIGN_PAUSED_REVERIFY',
      }).length,
    ).toBe(1);
  });
});
