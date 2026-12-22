import { INestApplication } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test } from '@nestjs/testing';
import { Model } from 'mongoose';
import request from 'supertest';
import { configureNestApp } from '../src/app.factory';
import { AppModule } from '../src/app.module';
import { AuditService } from '../src/audit/audit.service';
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
  StaffUser,
  StaffUserDocument,
  User,
  UserDocument,
} from '../src/database/schemas';
import { MailService } from '../src/mail/mail.service';

describe('Sprint 1 Fondasi (U01 & A05) — E2E', () => {
  let app: INestApplication;
  let mailService: MailService;
  let auditService: AuditService;
  let userModel: Model<UserDocument>;
  let staffModel: Model<StaffUserDocument>;
  let authTokenModel: Model<AuthTokenDocument>;
  let auditModel: Model<AuditLogDocument>;
  let mfaEncryptionKeyHex: string;

  const createStaffWithMfa = async (params: {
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
    return { doc, secret };
  };

  const loginStaffAndGetToken = async (
    email: string,
    password: string,
    totpSecret: string,
  ): Promise<string> => {
    const step1 = await request(app.getHttpServer())
      .post('/v1/admin/auth/login')
      .send({ email, password })
      .expect(200);

    expect(step1.body.mfaRequired).toBe(true);
    const code = generateTotpCode(totpSecret);

    const step2 = await request(app.getHttpServer())
      .post('/v1/admin/auth/mfa/verify')
      .send({ challengeToken: step1.body.challengeToken, code })
      .expect(200);

    return step2.body.accessToken as string;
  };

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
    auditService = app.get(AuditService);
    userModel = app.get<Model<UserDocument>>(getModelToken(User.name));
    staffModel = app.get<Model<StaffUserDocument>>(getModelToken(StaffUser.name));
    authTokenModel = app.get<Model<AuthTokenDocument>>(
      getModelToken(AuthToken.name),
    );
    auditModel = app.get<Model<AuditLogDocument>>(getModelToken(AuditLog.name));
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    await stopMemoryReplSet();
  });

  beforeEach(async () => {
    mailService.clearCapturedEmails();
    await Promise.all([
      userModel.deleteMany({}),
      staffModel.deleteMany({}),
      authTokenModel.deleteMany({}),
      auditModel.deleteMany({}),
    ]);
  });

  describe('U01 — Akun Pengguna (Donatur & Penggalang)', () => {
    it('normalisasi email unik, hash Argon2id, kirim ulang & verifikasi email, lupa & reset sandi 15 menit sekali pakai serta cabut sesi lama', async () => {
      // 1. Register dengan huruf besar & spasi -> dinormalisasi
      const regRes = await request(app.getHttpServer())
        .post('/v1/auth/register')
        .send({
          email: '  Rani.Donatur@Example.COM ',
          password: 'Password123',
          displayName: 'Rani Donatur',
        })
        .expect(201);

      expect(regRes.body.user.email).toBe('rani.donatur@example.com');
      expect(regRes.body.user.emailVerified).toBe(false);

      // Verifikasi password di-hash dengan Argon2id
      const savedUser = await userModel.findById(regRes.body.user.id).lean();
      expect(savedUser?.passwordHash.startsWith('$argon2id$')).toBe(true);

      // 2. Email duplikat setelah normalisasi ditolak 409
      await request(app.getHttpServer())
        .post('/v1/auth/register')
        .send({
          email: 'rani.donatur@example.com',
          password: 'Password123',
          displayName: 'Rani Duplikat',
        })
        .expect(409);

      const firstVerifyMail = mailService.getCapturedEmails({
        to: 'rani.donatur@example.com',
        purpose: 'EMAIL_VERIFY',
      })[0];
      expect(firstVerifyMail).toBeDefined();

      // 3. Akun belum terverifikasi meminta tautan baru -> tautan lama tidak berlaku
      await request(app.getHttpServer())
        .post('/v1/auth/resend-verification')
        .send({ email: 'rani.donatur@example.com' })
        .expect(200);

      await request(app.getHttpServer())
        .post('/v1/auth/verify-email')
        .send({ token: firstVerifyMail.token })
        .expect(400);

      const secondVerifyMail = mailService.getCapturedEmails({
        to: 'rani.donatur@example.com',
        purpose: 'EMAIL_VERIFY',
      })[1];
      const verifyRes = await request(app.getHttpServer())
        .post('/v1/auth/verify-email')
        .send({ token: secondVerifyMail.token })
        .expect(200);
      expect(verifyRes.body.user.emailVerified).toBe(true);

      // 4. Login dan pastikan /v1/auth/me bekerja
      const loginRes = await request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ email: 'rani.donatur@example.com', password: 'Password123' })
        .expect(200);
      const oldAccessToken = loginRes.body.accessToken as string;
      const oldRefreshToken = loginRes.body.refreshToken as string;

      await request(app.getHttpServer())
        .get('/v1/auth/me')
        .set('Authorization', `Bearer ${oldAccessToken}`)
        .expect(200);

      // 5. Respons lupa kata sandi HARUS sama persis untuk alamat terdaftar & tidak terdaftar
      const forgotExisting = await request(app.getHttpServer())
        .post('/v1/auth/forgot-password')
        .send({ email: 'rani.donatur@example.com' })
        .expect(200);
      const forgotUnknown = await request(app.getHttpServer())
        .post('/v1/auth/forgot-password')
        .send({ email: 'tidak.ada@example.com' })
        .expect(200);

      expect(forgotExisting.body).toEqual(forgotUnknown.body);

      const resetMails = mailService.getCapturedEmails({
        to: 'rani.donatur@example.com',
        purpose: 'PASSWORD_RESET',
      });
      expect(resetMails.length).toBe(1);

      // Pastikan TTL token reset adalah 15 menit (900 detik)
      const resetTokenRecord = await authTokenModel.findOne({
        purpose: 'PASSWORD_RESET',
        revokedAt: null,
      });
      expect(resetTokenRecord).toBeTruthy();
      const ttlMs =
        resetTokenRecord!.expiresAt.getTime() -
        resetTokenRecord!.createdAt.getTime();
      expect(ttlMs).toBeGreaterThanOrEqual(890_000);
      expect(ttlMs).toBeLessThanOrEqual(910_000);

      // 6. Reset sandi berhasil -> token sekali pakai & sesi lama dicabut
      await request(app.getHttpServer())
        .post('/v1/auth/reset-password')
        .send({ token: resetMails[0].token, newPassword: 'NewPassword456' })
        .expect(200);

      // Token reset yang sama tidak bisa digunakan kedua kali
      await request(app.getHttpServer())
        .post('/v1/auth/reset-password')
        .send({ token: resetMails[0].token, newPassword: 'OtherPassword789' })
        .expect(400);

      // Sesi akses & refresh lama HARUS ditolak 401
      await request(app.getHttpServer())
        .get('/v1/auth/me')
        .set('Authorization', `Bearer ${oldAccessToken}`)
        .expect(401);

      await request(app.getHttpServer())
        .post('/v1/auth/refresh')
        .send({ refreshToken: oldRefreshToken })
        .expect(401);

      // Login dengan kata sandi baru berhasil
      await request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ email: 'rani.donatur@example.com', password: 'NewPassword456' })
        .expect(200);
    });

    it('menolak token reset yang sudah melewati masa berlaku 15 menit', async () => {
      await request(app.getHttpServer())
        .post('/v1/auth/register')
        .send({
          email: 'yusuf@example.com',
          password: 'Password123',
          displayName: 'Yusuf',
        })
        .expect(201);

      await request(app.getHttpServer())
        .post('/v1/auth/forgot-password')
        .send({ email: 'yusuf@example.com' })
        .expect(200);

      const resetMail = mailService.getCapturedEmails({
        to: 'yusuf@example.com',
        purpose: 'PASSWORD_RESET',
      })[0];

      // Simulasikan waktu kedaluwarsa > 15 menit
      await authTokenModel.updateMany(
        { purpose: 'PASSWORD_RESET' },
        { $set: { expiresAt: new Date(Date.now() - 1000) } },
      );

      await request(app.getHttpServer())
        .post('/v1/auth/reset-password')
        .send({ token: resetMail.token, newPassword: 'NewPassword999' })
        .expect(400);
    });

    it('melindungi permintaan web berbasis cookie dengan CSRF token', async () => {
      await request(app.getHttpServer())
        .post('/v1/auth/register')
        .send({
          email: 'csrf@example.com',
          password: 'Password123',
          displayName: 'User CSRF',
        })
        .expect(201);

      const agent = request.agent(app.getHttpServer());
      const csrfRes = await agent.get('/v1/auth/csrf-token').expect(200);
      const csrfToken = csrfRes.body.csrfToken as string;

      await agent
        .post('/v1/auth/login')
        .send({ email: 'csrf@example.com', password: 'Password123' })
        .expect(200);

      // POST dengan cookie sesi tanpa header X-CSRF-Token ditolak 403
      await agent.post('/v1/auth/logout').send({}).expect(403);

      // POST dengan X-CSRF-Token yang cocok berhasil 200
      await agent
        .post('/v1/auth/logout')
        .set('X-CSRF-Token', csrfToken)
        .send({})
        .expect(200);
    });

    it('verifikasi email dengan kode OTP 6 digit (batas 5 salah + kirim ulang) dan autentikasi akun Google terisolasi dari API staf', async () => {
      // 1. Cek endpoint providers publik
      const provRes = await request(app.getHttpServer())
        .get('/v1/auth/providers')
        .expect(200);
      expect(provRes.body.emailOtpEnabled).toBe(true);
      expect(provRes.body.googleEnabled).toBe(true);

      // 2. Register mengirim kode OTP 6 digit
      const regRes = await request(app.getHttpServer())
        .post('/v1/auth/register')
        .send({
          email: 'otp.user@example.com',
          password: 'Password123',
          displayName: 'Pengguna OTP',
        })
        .expect(201);
      expect(regRes.body.verificationRequired).toBe(true);
      expect(regRes.body.otpExpiresInSeconds).toBeGreaterThan(0);

      const firstOtpMail = mailService.getCapturedEmails({
        to: 'otp.user@example.com',
        purpose: 'EMAIL_VERIFY',
      })[0];
      expect(firstOtpMail.otp).toMatch(/^[0-9]{6}$/);

      // 3. Percobaan OTP salah 5 kali otomatis mencabut OTP (anti brute-force)
      const wrongOtp = firstOtpMail.otp === '000000' ? '111111' : '000000';
      for (let i = 0; i < 4; i += 1) {
        const failRes = await request(app.getHttpServer())
          .post('/v1/auth/verify-email')
          .send({ email: 'otp.user@example.com', otp: wrongOtp })
          .expect(400);
        expect(failRes.body.code).toBe('INVALID_OR_EXPIRED_OTP');
      }
      const lockRes = await request(app.getHttpServer())
        .post('/v1/auth/verify-email')
        .send({ email: 'otp.user@example.com', otp: wrongOtp })
        .expect(400);
      expect(lockRes.body.code).toBe('OTP_MAX_ATTEMPTS');

      // OTP awal tidak lagi berlaku walau benar
      await request(app.getHttpServer())
        .post('/v1/auth/verify-email')
        .send({ email: 'otp.user@example.com', otp: firstOtpMail.otp })
        .expect(400);

      // 4. Kirim ulang OTP -> verifikasi OTP baru berhasil & langsung menerbitkan sesi
      await request(app.getHttpServer())
        .post('/v1/auth/resend-verification')
        .send({ email: 'otp.user@example.com' })
        .expect(200);

      const secondOtpMail = mailService.getCapturedEmails({
        to: 'otp.user@example.com',
        purpose: 'EMAIL_VERIFY',
      })[1];
      expect(secondOtpMail.otp).toMatch(/^[0-9]{6}$/);

      const otpVerifyRes = await request(app.getHttpServer())
        .post('/v1/auth/verify-email')
        .send({ email: 'otp.user@example.com', otp: secondOtpMail.otp })
        .expect(200);
      expect(otpVerifyRes.body.user.emailVerified).toBe(true);
      expect(typeof otpVerifyRes.body.accessToken).toBe('string');

      // Token yang diterbitkan setelah verifikasi OTP sah di /v1/auth/me
      await request(app.getHttpServer())
        .get('/v1/auth/me')
        .set('Authorization', `Bearer ${otpVerifyRes.body.accessToken}`)
        .expect(200);

      // 5. Daftar akun baru menggunakan Google OAuth (mode uji lokal)
      const gNewRes = await request(app.getHttpServer())
        .post('/v1/auth/google')
        .send({
          devMockProfile: {
            email: 'Siti.Google@Gmail.com',
            displayName: 'Siti Google',
            googleSub: 'google-sub-siti-999',
            avatarUrl: 'https://lh3.googleusercontent.com/a/example',
          },
        })
        .expect(200);
      expect(gNewRes.body.isNewUser).toBe(true);
      expect(gNewRes.body.user.email).toBe('siti.google@gmail.com');
      expect(gNewRes.body.user.emailVerified).toBe(true);
      expect(gNewRes.body.user.authProvider).toBe('GOOGLE');

      // Token pengguna Google tetap sah di /v1/auth/me dan DITOLAK 403 di API staf
      await request(app.getHttpServer())
        .get('/v1/auth/me')
        .set('Authorization', `Bearer ${gNewRes.body.accessToken}`)
        .expect(200);
      await request(app.getHttpServer())
        .get('/v1/admin/auth/me')
        .set('Authorization', `Bearer ${gNewRes.body.accessToken}`)
        .expect(403);

      // 6. Masuk ulang dengan akun Google yang sama -> isNewUser: false & ID sama
      const gExistingRes = await request(app.getHttpServer())
        .post('/v1/auth/google')
        .send({
          devMockProfile: {
            email: 'siti.google@gmail.com',
            displayName: 'Siti Google',
            googleSub: 'google-sub-siti-999',
          },
        })
        .expect(200);
      expect(gExistingRes.body.isNewUser).toBe(false);
      expect(gExistingRes.body.user.id).toBe(gNewRes.body.user.id);

      // 7. Akun Google yang ditangguhkan ditolak 403
      await userModel.updateOne(
        { _id: gNewRes.body.user.id },
        { $set: { status: 'SUSPENDED' } },
      );
      await request(app.getHttpServer())
        .post('/v1/auth/google')
        .send({
          devMockProfile: {
            email: 'siti.google@gmail.com',
            displayName: 'Siti Google',
            googleSub: 'google-sub-siti-999',
          },
        })
        .expect(403);
    });
  });

  describe('A05 — Batas Akses Staf, MFA, RBAC, Dual-Admin & Audit', () => {
    it('menolak token pengguna umum pada seluruh API staf dan mencatatnya ke audit_logs', async () => {
      await request(app.getHttpServer())
        .post('/v1/auth/register')
        .send({
          email: 'public.user@example.com',
          password: 'Password123',
          displayName: 'Pengguna Umum',
        })
        .expect(201);

      const loginRes = await request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ email: 'public.user@example.com', password: 'Password123' })
        .expect(200);
      const userToken = loginRes.body.accessToken as string;

      const adminRoutes: Array<{ method: 'get' | 'post'; path: string }> = [
        { method: 'get', path: '/v1/admin/auth/me' },
        { method: 'get', path: '/v1/admin/users' },
        { method: 'get', path: '/v1/admin/staff' },
        { method: 'get', path: '/v1/admin/audit-logs' },
        { method: 'get', path: '/v1/admin/payouts' },
        { method: 'post', path: '/v1/admin/payouts' },
      ];

      for (const route of adminRoutes) {
        const res = await request(app.getHttpServer())
          [route.method](route.path)
          .set('Authorization', `Bearer ${userToken}`)
          .expect(403);
        expect(res.body.code).toBe('USER_TOKEN_FORBIDDEN_ON_STAFF_API');
      }

      const deniedAudits = await auditModel.find({
        action: 'STAFF_API_ACCESS',
        outcome: 'DENIED',
        actorType: 'USER',
      });
      expect(deniedAudits.length).toBe(adminRoutes.length);
    });

    it('menegakkan pemisahan wewenang (Verifier vs Admin vs Finance), dual-Admin approval, pencabutan sesi seketika, dan idle timeout 15 menit', async () => {
      const admin1 = await createStaffWithMfa({
        email: 'maya.admin1@smartsedekah.local',
        displayName: 'Maya Admin 1',
        password: 'AdminPassword123',
        roles: ['ADMIN'],
      });
      const admin2 = await createStaffWithMfa({
        email: 'budi.admin2@smartsedekah.local',
        displayName: 'Budi Admin 2',
        password: 'AdminPassword123',
        roles: ['ADMIN'],
      });
      const verifier = await createStaffWithMfa({
        email: 'siti.verifier@smartsedekah.local',
        displayName: 'Siti Verifier',
        password: 'VerifierPassword123',
        roles: ['VERIFIER'],
      });

      const admin1Token = await loginStaffAndGetToken(
        'maya.admin1@smartsedekah.local',
        'AdminPassword123',
        admin1.secret,
      );
      const admin2Token = await loginStaffAndGetToken(
        'budi.admin2@smartsedekah.local',
        'AdminPassword123',
        admin2.secret,
      );
      const verifierToken = await loginStaffAndGetToken(
        'siti.verifier@smartsedekah.local',
        'VerifierPassword123',
        verifier.secret,
      );

      // Token staf tidak berlaku pada API pengguna publik
      await request(app.getHttpServer())
        .get('/v1/auth/me')
        .set('Authorization', `Bearer ${admin1Token}`)
        .expect(401);

      // Verifier tidak bisa mengakses manajemen pengguna, ubah peran, atau pencairan
      await request(app.getHttpServer())
        .get('/v1/admin/users')
        .set('Authorization', `Bearer ${verifierToken}`)
        .expect(403);
      await request(app.getHttpServer())
        .post(`/v1/admin/staff/${String(admin1.doc._id)}/role-requests`)
        .set('Authorization', `Bearer ${verifierToken}`)
        .send({
          requestedRoles: ['VERIFIER'],
          reason: 'Percobaan ubah peran oleh verifier',
        })
        .expect(403);
      await request(app.getHttpServer())
        .post('/v1/admin/payouts')
        .set('Authorization', `Bearer ${verifierToken}`)
        .expect(403);

      // Admin TIDAK otomatis memiliki hak pencairan dana (PRD 3.2)
      await request(app.getHttpServer())
        .post('/v1/admin/payouts')
        .set('Authorization', `Bearer ${admin1Token}`)
        .expect(403);

      // Admin dilarang mengubah perannya sendiri
      await request(app.getHttpServer())
        .post(`/v1/admin/staff/${String(admin1.doc._id)}/role-requests`)
        .set('Authorization', `Bearer ${admin1Token}`)
        .send({
          requestedRoles: ['ADMIN', 'FINANCE_APPROVER'],
          reason: 'Mencoba menambah hak keuangan sendiri',
        })
        .expect(403);

      // Admin 1 mengajukan perubahan peran untuk Siti (Verifier)
      const createReqRes = await request(app.getHttpServer())
        .post(`/v1/admin/staff/${String(verifier.doc._id)}/role-requests`)
        .set('Authorization', `Bearer ${admin1Token}`)
        .send({
          requestedRoles: ['VERIFIER', 'ADMIN'],
          reason: 'Penugasan sementara pengganti cuti operasional',
        })
        .expect(201);
      const roleReqId = createReqRes.body.id as string;

      // Admin 1 tidak boleh menyetujui pengajuannya sendiri (wajib Admin kedua)
      await request(app.getHttpServer())
        .post(`/v1/admin/staff/role-requests/${roleReqId}/decide`)
        .set('Authorization', `Bearer ${admin1Token}`)
        .send({ action: 'APPROVE' })
        .expect(403);

      // Admin 2 (berbeda) menyetujui perubahan peran -> sesi lama Siti langsung dicabut
      const approveRes = await request(app.getHttpServer())
        .post(`/v1/admin/staff/role-requests/${roleReqId}/decide`)
        .set('Authorization', `Bearer ${admin2Token}`)
        .send({ action: 'APPROVE', note: 'Disetujui sesuai jadwal piket' })
        .expect(200);
      expect(approveRes.body.status).toBe('APPROVED');

      // Pencabutan peran/sesi berlaku pada permintaan BERIKUTNYA
      const revokedRes = await request(app.getHttpServer())
        .get('/v1/admin/auth/me')
        .set('Authorization', `Bearer ${verifierToken}`)
        .expect(401);
      expect(revokedRes.body.code).toBe('STAFF_SESSION_REVOKED');

      // Uji batas diam 15 menit pada sesi Admin 2
      await staffModel.updateOne(
        { _id: admin2.doc._id },
        { $set: { lastActivityAt: new Date(Date.now() - 16 * 60 * 1000) } },
      );
      const idleRes = await request(app.getHttpServer())
        .get('/v1/admin/auth/me')
        .set('Authorization', `Bearer ${admin2Token}`)
        .expect(401);
      expect(idleRes.body.code).toBe('STAFF_IDLE_TIMEOUT');
    });

    it('menangguhkan & memulihkan akun pengguna dengan alasan wajib serta menyamarkan PII di audit log', async () => {
      const admin = await createStaffWithMfa({
        email: 'admin.ops@smartsedekah.local',
        displayName: 'Admin Ops',
        password: 'AdminPassword123',
        roles: ['ADMIN'],
      });
      const adminToken = await loginStaffAndGetToken(
        'admin.ops@smartsedekah.local',
        'AdminPassword123',
        admin.secret,
      );

      const regRes = await request(app.getHttpServer())
        .post('/v1/auth/register')
        .send({
          email: 'target.user@example.com',
          password: 'Password123',
          displayName: 'Target User',
        })
        .expect(201);
      const userId = regRes.body.user.id as string;

      const userLogin = await request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ email: 'target.user@example.com', password: 'Password123' })
        .expect(200);
      const userToken = userLogin.body.accessToken as string;

      // Penangguhan tanpa alasan memadai ditolak 400
      await request(app.getHttpServer())
        .post(`/v1/admin/users/${userId}/suspend`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason: 'pendek' })
        .expect(400);

      // Penangguhan sah langsung mencabut sesi & memblokir login
      await request(app.getHttpServer())
        .post(`/v1/admin/users/${userId}/suspend`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason: 'Indikasi penyalahgunaan identitas pada pengajuan' })
        .expect(200);

      await request(app.getHttpServer())
        .get('/v1/auth/me')
        .set('Authorization', `Bearer ${userToken}`)
        .expect(401);

      await request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ email: 'target.user@example.com', password: 'Password123' })
        .expect(403);

      // Pemulihan akun dengan alasan tercatat memungkinkan login kembali
      await request(app.getHttpServer())
        .post(`/v1/admin/users/${userId}/restore`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ reason: 'Klarifikasi identitas telah diverifikasi' })
        .expect(200);

      await request(app.getHttpServer())
        .post('/v1/auth/login')
        .send({ email: 'target.user@example.com', password: 'Password123' })
        .expect(200);

      // Verifikasi penyamaran PII pada AuditService (PRD Bagian 7)
      await auditService.record({
        actorId: String(admin.doc._id),
        actorType: 'STAFF',
        actorRoles: ['ADMIN'],
        action: 'PII_REDACTION_TEST',
        resourceType: 'document',
        resourceId: 'doc-123',
        outcome: 'SUCCESS',
        reason: 'Pemeriksaan NIK 3201012345678901 oleh petugas',
        requestId: 'req-redaction-1',
        changes: {
          nik: '3201012345678901',
          alamat: 'Jl. Merdeka No. 10 Jakarta',
          nomorRekening: '1234567890',
          safeField: 'tetap_terlihat',
        },
      });

      const auditRes = await request(app.getHttpServer())
        .get('/v1/admin/audit-logs?action=PII_REDACTION_TEST')
        .set('Authorization', `Bearer ${adminToken}`)
        .expect(200);

      expect(auditRes.body.items.length).toBe(1);
      const entry = auditRes.body.items[0];
      expect(entry.reason).toContain('[REDACTED_NIK]');
      expect(entry.reason).not.toContain('3201012345678901');
      expect(entry.redactedChanges.nik).toBe('[REDACTED]');
      expect(entry.redactedChanges.alamat).toBe('[REDACTED]');
      expect(entry.redactedChanges.nomorRekening).toBe('[REDACTED]');
      expect(entry.redactedChanges.safeField).toBe('tetap_terlihat');
    });
  });
});
