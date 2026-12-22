import { Inject, Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  DEFAULT_VERIFICATION_SCOPE,
  type StaffRole,
} from '@smart-sedekah/shared';
import { APP_CONFIG } from './config/app-config.module';
import type { AppConfig } from './config/env';
import { hashPasswordArgon2id } from './common/crypto/password.util';
import { encryptMfaSecret } from './common/crypto/totp.util';
import {
  Campaign,
  CampaignDocument,
  CampaignVersion,
  CampaignVersionDocument,
  StaffUser,
  StaffUserDocument,
  User,
  UserDocument,
} from './database/schemas';

export const DEV_SEED_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';

@Injectable()
export class DevSeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(DevSeedService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @InjectModel(StaffUser.name)
    private readonly staffModel: Model<StaffUserDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Campaign.name)
    private readonly campaignModel: Model<CampaignDocument>,
    @InjectModel(CampaignVersion.name)
    private readonly versionModel: Model<CampaignVersionDocument>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // Bootstrap satu akun Admin awal bila variabel BOOTSTRAP_ADMIN_EMAIL & PASSWORD diisi
    // (berguna saat deploy pertama kali ke MongoDB Atlas baru di Render.com)
    if (
      this.config.nodeEnv !== 'test' &&
      this.config.bootstrapAdminEmail &&
      this.config.bootstrapAdminPassword
    ) {
      const existingBootstrap = await this.staffModel
        .findOne({ emailNormalized: this.config.bootstrapAdminEmail })
        .select('_id')
        .lean();
      if (!existingBootstrap) {
        await this.staffModel.create({
          emailNormalized: this.config.bootstrapAdminEmail,
          email: this.config.bootstrapAdminEmail,
          displayName: this.config.bootstrapAdminName,
          passwordHash: hashPasswordArgon2id(this.config.bootstrapAdminPassword),
          roles: ['ADMIN'],
          status: 'ACTIVE',
          mfaEnabled: false,
          mfaSecretEncrypted: this.config.bootstrapAdminMfaSecret
            ? encryptMfaSecret(
                this.config.bootstrapAdminMfaSecret,
                this.config.mfaEncryptionKeyHex,
              )
            : null,
          sessionVersion: 1,
          lastActivityAt: new Date(),
        });
        this.logger.log(
          `Akun Admin bootstrap siap: ${this.config.bootstrapAdminEmail} (aktivasi MFA pada login pertama).`,
        );
      }
    }

    if (!this.config.seedDevStaff || this.config.nodeEnv === 'test') {
      return;
    }

    const staffSeeds: Array<{
      email: string;
      displayName: string;
      password: string;
      roles: StaffRole[];
    }> = [
      {
        email: 'maya.admin1@smartsedekah.local',
        displayName: 'Maya (Admin 1)',
        password: 'AdminPass123!',
        roles: ['ADMIN'],
      },
      {
        email: 'budi.admin2@smartsedekah.local',
        displayName: 'Budi (Admin 2)',
        password: 'AdminPass123!',
        roles: ['ADMIN'],
      },
      {
        email: 'siti.verifier@smartsedekah.local',
        displayName: 'Siti (Verifikator)',
        password: 'VerifierPass123!',
        roles: ['VERIFIER'],
      },
      {
        email: 'agus.finance@smartsedekah.local',
        displayName: 'Agus (Petugas Keuangan)',
        password: 'FinancePass123!',
        roles: ['FINANCE_MAKER'],
      },
      {
        email: 'dewi.approver@smartsedekah.local',
        displayName: 'Dewi (Penyetuju Keuangan)',
        password: 'FinancePass123!',
        roles: ['FINANCE_APPROVER'],
      },
    ];

    let admin1Doc: StaffUserDocument | null = null;
    for (const seed of staffSeeds) {
      let staffDoc = await this.staffModel.findOne({
        emailNormalized: seed.email,
      });
      if (!staffDoc) {
        staffDoc = await this.staffModel.create({
          emailNormalized: seed.email,
          email: seed.email,
          displayName: seed.displayName,
          passwordHash: hashPasswordArgon2id(seed.password),
          roles: seed.roles,
          status: 'ACTIVE',
          mfaEnabled: true,
          mfaSecretEncrypted: encryptMfaSecret(
            DEV_SEED_TOTP_SECRET,
            this.config.mfaEncryptionKeyHex,
          ),
          sessionVersion: 1,
          lastActivityAt: new Date(),
        });
      }
      if (seed.email === 'maya.admin1@smartsedekah.local') {
        admin1Doc = staffDoc;
      }
    }

    let donor = await this.userModel.findOne({
      emailNormalized: 'rani@example.com',
    });
    if (!donor) {
      donor = await this.userModel.create({
        emailNormalized: 'rani@example.com',
        email: 'rani@example.com',
        displayName: 'Rani Donatur',
        passwordHash: hashPasswordArgon2id('DonorPass123!'),
        roles: ['DONOR', 'CAMPAIGNER'],
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        sessionVersion: 1,
      });
    }

    let campaigner = await this.userModel.findOne({
      emailNormalized: 'yusuf@example.com',
    });
    if (!campaigner) {
      campaigner = await this.userModel.create({
        emailNormalized: 'yusuf@example.com',
        email: 'yusuf@example.com',
        displayName: 'Yusuf (Karang Taruna Sukamaju)',
        passwordHash: hashPasswordArgon2id('CampaignerPass123!'),
        roles: ['DONOR', 'CAMPAIGNER'],
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        sessionVersion: 1,
      });
    }

    // Seed satu kampanye ACTIVE terverifikasi untuk demo dev lokal (U02-U05)
    const demoSlug = 'sarana-air-bersih-warga-desa-sukamaju';
    const existingCampaign = await this.campaignModel
      .findOne({ slug: demoSlug })
      .select('_id')
      .lean();
    if (!existingCampaign && campaigner && admin1Doc) {
      const now = new Date();
      const endsAt = new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000);
      const campaign = await this.campaignModel.create({
        ownerId: campaigner._id,
        slug: demoSlug,
        submissionNumber: 'SS-2026-DEMO01',
        title: 'Sarana Air Bersih Warga Desa Sukamaju',
        category: 'INFRASTRUKTUR',
        targetIdr: 25_000_000n,
        endsAt,
        status: 'ACTIVE',
        version: 1,
        raisedIdr: 0n,
        paidOutIdr: 0n,
        submittedAt: now,
        approvedBy: admin1Doc._id,
        approvedAt: now,
        lastDecisionAt: now,
        verificationScope: DEFAULT_VERIFICATION_SCOPE,
      });
      const ver = await this.versionModel.create({
        campaignId: campaign._id,
        version: 1,
        title: 'Sarana Air Bersih Warga Desa Sukamaju',
        category: 'INFRASTRUKTUR',
        organizerType: 'COMMUNITY',
        purpose:
          'Pembangunan pompa air sumur dalam dan jaringan pipa distribusi untuk 40 kepala keluarga',
        generalLocation: 'Kecamatan Sukamaju, Jawa Barat',
        beneficiaryRelation: 'Pengurus Karang Taruna & RT 04',
        maskedBeneficiaryLabel: 'Warga RT 04 Dusun Harapan (40 KK)',
        story:
          'Selama musim kemarau, 40 kepala keluarga di Dusun Harapan harus menempuh jarak 2 km untuk mendapatkan air bersih. Dana sedekah dialokasikan untuk pengeboran sumur, pompa listrik, tangki penampungan 5.000 liter, dan pipa distribusi ke titik kran umum.',
        targetIdr: 25_000_000n,
        endsAt,
        budgetItems: [
          { label: 'Pengeboran sumur dalam & casing pipa', amountIdr: 12_000_000n },
          { label: 'Pompa submersible & panel listrik', amountIdr: 7_500_000n },
          { label: 'Tangki penampungan 5.000L & pipa HDPE', amountIdr: 5_500_000n },
        ],
        privacyNoticeAcknowledgedAt: now,
        truthDeclarationAccepted: true,
        lockedAt: now,
        submittedAt: now,
        verifiedAt: now,
        verificationScope: DEFAULT_VERIFICATION_SCOPE,
      });
      campaign.publicVersionId = ver._id;
      await campaign.save();
    }

    this.logger.log(
      'Akun dev siap: Admin1 maya.admin1@smartsedekah.local | Finance agus.finance@smartsedekah.local (MFA dev: JBSWY3DPEHPK3PXP) | Donor rani@example.com / DonorPass123!',
    );
  }
}
