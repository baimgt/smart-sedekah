import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const apiDir = path.join(repoRoot, 'apps', 'api');
const requireFromApi = createRequire(path.join(apiDir, 'package.json'));

function loadDotEnvIfPresent(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

function slugify(value) {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function buildBudgetItems(targetIdr) {
  const part1 = (targetIdr * 50n) / 100n;
  const part2 = (targetIdr * 30n) / 100n;
  const part3 = targetIdr - part1 - part2;
  return [
    { label: 'Pengadaan kebutuhan utama & perlengkapan penerima manfaat', amountIdr: part1 },
    { label: 'Distribusi, logistik, dan operasional penyaluran', amountIdr: part2 },
    { label: 'Dokumentasi lapangan & pelaporan pertanggungjawaban', amountIdr: part3 },
  ];
}

function formatRupiah(amountBigInt) {
  return `Rp ${amountBigInt.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

async function main() {
  loadDotEnvIfPresent(path.join(repoRoot, '.env'));

  const args = new Set(process.argv.slice(2));
  const resetAdminPassword = args.has('--reset-admin-password');
  const skipCampaign = args.has('--skip-campaign');

  const mongoUri = (process.env.MONGODB_URI || '').trim();
  if (!mongoUri) {
    console.error('GAGAL: Environment variable MONGODB_URI wajib diisi.');
    process.exit(1);
  }

  const adminEmailRaw = (
    process.env.ADMIN_EMAIL ||
    process.env.BOOTSTRAP_ADMIN_EMAIL ||
    ''
  )
    .trim()
    .toLowerCase();
  const adminPassword = (
    process.env.ADMIN_PASSWORD ||
    process.env.BOOTSTRAP_ADMIN_PASSWORD ||
    ''
  ).trim();
  const adminName = (
    process.env.ADMIN_NAME ||
    process.env.BOOTSTRAP_ADMIN_NAME ||
    'Admin Smart Sedekah'
  ).trim();
  const adminMfaSecret = (
    process.env.ADMIN_MFA_SECRET ||
    process.env.BOOTSTRAP_ADMIN_MFA_SECRET ||
    ''
  )
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  const mfaKeyHex = (process.env.MFA_ENCRYPTION_KEY || '').trim();

  if (!adminEmailRaw || !adminEmailRaw.includes('@')) {
    console.error(
      'GAGAL: Isi ADMIN_EMAIL (atau BOOTSTRAP_ADMIN_EMAIL) dengan email valid.',
    );
    process.exit(1);
  }
  if (!adminPassword || adminPassword.length < 8) {
    console.error(
      'GAGAL: Isi ADMIN_PASSWORD (atau BOOTSTRAP_ADMIN_PASSWORD) minimal 8 karakter.',
    );
    process.exit(1);
  }
  if (adminMfaSecret && !/^[0-9a-fA-F]{64}$/.test(mfaKeyHex)) {
    console.error(
      'GAGAL: MFA_ENCRYPTION_KEY wajib 64 karakter hex bila ADMIN_MFA_SECRET diisi.',
    );
    process.exit(1);
  }

  // Konfigurasi kampanye awal (bisa di-override via env vars)
  const campaignTitle = (
    process.env.CAMPAIGN_TITLE || 'Sarana Air Bersih Warga Desa Sukamaju'
  ).trim();
  const campaignSlug = (
    process.env.CAMPAIGN_SLUG || slugify(campaignTitle)
  ).trim();
  const allowedCategories = new Set([
    'KESEHATAN',
    'PENDIDIKAN',
    'BENCANA',
    'SOSIAL',
    'INFRASTRUKTUR',
    'LAINNYA',
  ]);
  const rawCategory = (process.env.CAMPAIGN_CATEGORY || 'INFRASTRUKTUR')
    .trim()
    .toUpperCase();
  const campaignCategory = allowedCategories.has(rawCategory)
    ? rawCategory
    : 'INFRASTRUKTUR';
  const rawOrganizerType = (process.env.CAMPAIGN_ORGANIZER_TYPE || 'COMMUNITY')
    .trim()
    .toUpperCase();
  const organizerType = new Set([
    'INDIVIDUAL',
    'COMMUNITY',
    'ORGANIZATION',
  ]).has(rawOrganizerType)
    ? rawOrganizerType
    : 'COMMUNITY';
  const targetDigits = (process.env.CAMPAIGN_TARGET_IDR || '25000000').replace(
    /[^0-9]/g,
    '',
  );
  const campaignTargetIdr = BigInt(targetDigits || '25000000');
  const durationDays = Math.max(
    1,
    Number.parseInt(process.env.CAMPAIGN_DURATION_DAYS || '60', 10) || 60,
  );
  const campaignLocation = (
    process.env.CAMPAIGN_LOCATION || 'Kecamatan Sukamaju, Jawa Barat'
  ).trim();
  const campaignPurpose = (
    process.env.CAMPAIGN_PURPOSE ||
    'Pembangunan sarana air bersih dan penyaluran kebutuhan dasar bagi warga yang membutuhkan.'
  ).trim();
  const campaignStory = (
    process.env.CAMPAIGN_STORY ||
    'Program ini bertujuan membantu warga mendapatkan akses air bersih dan kebutuhan dasar secara berkelanjutan. Seluruh dana sedekah disalurkan secara transparan dengan laporan penggunaan dana dan dokumentasi berkala.'
  ).trim();
  const organizerEmail = (
    process.env.CAMPAIGN_ORGANIZER_EMAIL || 'penggalang@smartsedekah.id'
  )
    .trim()
    .toLowerCase();
  const organizerName = (
    process.env.CAMPAIGN_ORGANIZER_NAME || 'Tim Penggalang Smart Sedekah'
  ).trim();
  const organizerPassword = (
    process.env.CAMPAIGN_ORGANIZER_PASSWORD || ''
  ).trim();

  // Muat utilitas & skema hasil build NestJS agar 100% konsisten dengan API
  const apiDist = path.join(apiDir, 'dist');
  const requiredCompiled = [
    path.join(apiDist, 'database', 'schemas', 'index.js'),
    path.join(apiDist, 'database', 'mongo-dns.util.js'),
    path.join(apiDist, 'common', 'crypto', 'password.util.js'),
    path.join(apiDist, 'common', 'crypto', 'totp.util.js'),
  ];
  for (const file of requiredCompiled) {
    if (!fs.existsSync(file)) {
      console.error(
        `GAGAL: File build API tidak ditemukan (${file}). Jalankan "npm run build:unified" terlebih dahulu.`,
      );
      process.exit(1);
    }
  }

  const mongoose = requireFromApi('mongoose');
  const { DEFAULT_VERIFICATION_SCOPE } = requireFromApi('@smart-sedekah/shared');
  const { ensureMongoSrvDnsResolvable } = requireFromApi(
    path.join(apiDist, 'database', 'mongo-dns.util.js'),
  );
  const { hashPasswordArgon2id } = requireFromApi(
    path.join(apiDist, 'common', 'crypto', 'password.util.js'),
  );
  const { encryptMfaSecret } = requireFromApi(
    path.join(apiDist, 'common', 'crypto', 'totp.util.js'),
  );
  const {
    StaffUserSchema,
    UserSchema,
    CampaignSchema,
    CampaignVersionSchema,
  } = requireFromApi(path.join(apiDist, 'database', 'schemas', 'index.js'));

  await ensureMongoSrvDnsResolvable(mongoUri);
  await mongoose.connect(mongoUri);

  try {
    const StaffUserModel =
      mongoose.models.StaffUser || mongoose.model('StaffUser', StaffUserSchema);
    const UserModel =
      mongoose.models.User || mongoose.model('User', UserSchema);
    const CampaignModel =
      mongoose.models.Campaign || mongoose.model('Campaign', CampaignSchema);
    const CampaignVersionModel =
      mongoose.models.CampaignVersion ||
      mongoose.model('CampaignVersion', CampaignVersionSchema);

    // 1. Buat / cek akun Admin di koleksi staff_users
    let adminDoc = await StaffUserModel.findOne({
      emailNormalized: adminEmailRaw,
    });
    if (!adminDoc) {
      adminDoc = await StaffUserModel.create({
        emailNormalized: adminEmailRaw,
        email: adminEmailRaw,
        displayName: adminName,
        passwordHash: hashPasswordArgon2id(adminPassword),
        roles: ['ADMIN'],
        status: 'ACTIVE',
        mfaEnabled: Boolean(adminMfaSecret),
        mfaSecretEncrypted: adminMfaSecret
          ? encryptMfaSecret(adminMfaSecret, mfaKeyHex)
          : null,
        sessionVersion: 1,
        lastActivityAt: new Date(),
      });
      console.log(
        `[OK] Akun Admin dibuat: ${adminDoc.email} (peran: ADMIN, MFA: ${
          adminMfaSecret
            ? 'AKTIF dari env ADMIN_MFA_SECRET'
            : 'akan diminta setup 1x saat login pertama di /admin/masuk'
        })`,
      );
    } else if (resetAdminPassword) {
      adminDoc.passwordHash = hashPasswordArgon2id(adminPassword);
      adminDoc.displayName = adminName;
      adminDoc.status = 'ACTIVE';
      if (!adminDoc.roles.includes('ADMIN')) {
        adminDoc.roles.push('ADMIN');
      }
      if (adminMfaSecret) {
        adminDoc.mfaEnabled = true;
        adminDoc.mfaSecretEncrypted = encryptMfaSecret(adminMfaSecret, mfaKeyHex);
      }
      adminDoc.sessionVersion = (adminDoc.sessionVersion || 1) + 1;
      await adminDoc.save();
      console.log(`[OK] Password akun Admin diperbarui: ${adminDoc.email}`);
    } else {
      console.log(
        `[SKIP] Akun Admin sudah ada: ${adminDoc.email} (tambahkan --reset-admin-password jika ingin mengganti sandi).`,
      );
    }

    if (skipCampaign) {
      console.log('[INFO] Pembuatan kampanye dilewati (--skip-campaign).');
      return;
    }

    // 2. Pastikan ada 1 akun publik penggalang di koleksi users (wajib terpisah dari staff_users)
    let organizerDoc = await UserModel.findOne({
      emailNormalized: organizerEmail,
    });
    if (!organizerDoc) {
      const effectivePassword =
        organizerPassword || crypto.randomBytes(24).toString('base64url');
      organizerDoc = await UserModel.create({
        emailNormalized: organizerEmail,
        email: organizerEmail,
        displayName: organizerName,
        passwordHash: hashPasswordArgon2id(effectivePassword),
        roles: ['DONOR', 'CAMPAIGNER'],
        status: 'ACTIVE',
        emailVerifiedAt: new Date(),
        authProvider: 'LOCAL',
        sessionVersion: 1,
      });
      console.log(
        `[OK] Akun penggalang publik dibuat: ${organizerDoc.email}${
          organizerPassword ? '' : ' (password acak aman; gunakan reset sandi jika perlu login)'
        }`,
      );
    } else {
      console.log(`[SKIP] Akun penggalang publik sudah ada: ${organizerDoc.email}`);
    }

    // 3. Buat / cek 1 kampanye ACTIVE terverifikasi beserta campaign_versions
    const existingCampaign = await CampaignModel.findOne({ slug: campaignSlug });
    if (existingCampaign) {
      console.log(
        `[SKIP] Kampanye dengan slug "${campaignSlug}" sudah ada (ID: ${existingCampaign._id}, status: ${existingCampaign.status}).`,
      );
      return;
    }

    const now = new Date();
    const endsAt = new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);
    const submissionNumber = `SS-${now.getUTCFullYear()}-SEED01`;
    const existingSubNum = await CampaignModel.findOne({ submissionNumber })
      .select('_id')
      .lean();
    const finalSubmissionNumber = existingSubNum
      ? `SS-${now.getUTCFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`
      : submissionNumber;

    const campaignDoc = await CampaignModel.create({
      ownerId: organizerDoc._id,
      slug: campaignSlug,
      submissionNumber: finalSubmissionNumber,
      title: campaignTitle,
      category: campaignCategory,
      targetIdr: campaignTargetIdr,
      endsAt,
      status: 'ACTIVE',
      version: 1,
      raisedIdr: 0n,
      paidOutIdr: 0n,
      submittedAt: now,
      approvedBy: adminDoc._id,
      approvedAt: now,
      lastDecisionAt: now,
      verificationScope: DEFAULT_VERIFICATION_SCOPE,
    });

    const versionDoc = await CampaignVersionModel.create({
      campaignId: campaignDoc._id,
      version: 1,
      title: campaignTitle,
      category: campaignCategory,
      organizerType,
      purpose: campaignPurpose,
      generalLocation: campaignLocation,
      beneficiaryRelation: 'Pengurus program & relawan lapangan',
      maskedBeneficiaryLabel: 'Penerima Manfaat Program Terverifikasi',
      story: campaignStory,
      targetIdr: campaignTargetIdr,
      endsAt,
      budgetItems: buildBudgetItems(campaignTargetIdr),
      privacyNoticeAcknowledgedAt: now,
      truthDeclarationAccepted: true,
      lockedAt: now,
      submittedAt: now,
      verifiedAt: now,
      verificationScope: DEFAULT_VERIFICATION_SCOPE,
    });

    campaignDoc.publicVersionId = versionDoc._id;
    await campaignDoc.save();

    console.log('[OK] Kampanye awal berhasil dibuat & dipublikasikan:');
    console.log(`     ID     : ${campaignDoc._id}`);
    console.log(`     Judul  : ${campaignTitle}`);
    console.log(`     Slug   : ${campaignSlug}`);
    console.log(`     Kategori: ${campaignCategory}`);
    console.log(`     Target : ${formatRupiah(campaignTargetIdr)}`);
    console.log(`     Berakhir: ${endsAt.toISOString()}`);
    console.log(
      '     Tip    : Foto publik Cloudinary bisa langsung diunggah dari Admin Console (/admin) pada menu Antrian Kampanye.',
    );
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('GAGAL menjalankan seed-render:', err);
  process.exit(1);
});
