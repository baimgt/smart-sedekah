import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseIdrDecimalString,
  formatIdrDecimalString,
  formatIdrDisplay,
  computeAvailableBalanceIdr,
  computeCampaignProgress,
  normalizeEmail,
  hasStaffPermission,
  canRequestRoleChange,
  canApproveRoleChange,
  canApprovePayout,
  canDecideCampaign,
  canRecommendCampaign,
  donationIntentSchema,
  googleAuthSchema,
  registerSchema,
  verifyEmailSchema,
  validateBudgetMatchesTarget,
  requestDocumentUploadUrlSchema,
  verifierRecommendationSchema,
  adminCampaignDecisionSchema,
  createDonationSchema,
  resolveDiscrepancySchema,
  createPayoutSchema,
  recordPayoutTransferSchema,
  reviewUsageReportSchema,
  createAbuseReportSchema,
  pauseCampaignSchema,
  recordClientAnalyticsSchema,
  updateKillSwitchSchema,
  updateReadinessGateSchema,
} from './index';

test('parseIdrDecimalString menerima angka bulat valid dan menolak pecahan/pemisah ribuan', () => {
  assert.equal(parseIdrDecimalString('0'), 0n);
  assert.equal(parseIdrDecimalString('10000'), 10000n);
  assert.equal(formatIdrDecimalString(25000n), '25000');
  assert.equal(formatIdrDisplay('1000000'), 'Rp1.000.000');

  assert.throws(() => parseIdrDecimalString('10.000'));
  assert.throws(() => parseIdrDecimalString('10,000'));
  assert.throws(() => parseIdrDecimalString('10000.50'));
  assert.throws(() => parseIdrDecimalString('-10000'));
  assert.throws(() => parseIdrDecimalString('01000'));
  assert.throws(() => parseIdrDecimalString(''));
});

test('computeAvailableBalanceIdr sesuai contoh uji QA PRD 4.2', () => {
  const available = computeAvailableBalanceIdr({
    reconciledPrincipalIdr: 1_000_000n,
    refundsIdr: 100_000n,
    actualFeesIdr: 10_000n,
    completedPayoutsIdr: 300_000n,
    reservedHoldsIdr: 200_000n,
  });
  assert.equal(available, 390_000n);
  assert.equal(400_000n > available, true);
});

test('computeCampaignProgress membatasi panjang batang 100% namun mempertahankan angka aktual', () => {
  const over = computeCampaignProgress(1_250_000n, 1_000_000n);
  assert.equal(over.rawPercent, 125);
  assert.equal(over.barPercent, 100);
});

test('Matriks pemisahan wewenang (SoD) PRD 3.2 & A05', () => {
  // ADMIN dapat meninjau dokumen saat memutuskan publikasi namun TIDAK otomatis punya hak pencairan
  assert.equal(hasStaffPermission(['ADMIN'], 'users:suspend'), true);
  assert.equal(hasStaffPermission(['ADMIN'], 'documents:preview'), true);
  assert.equal(hasStaffPermission(['ADMIN'], 'payouts:create'), false);
  assert.equal(hasStaffPermission(['ADMIN'], 'payouts:approve'), false);

  // VERIFIER tidak bisa mengubah peran, memutuskan publikasi, atau mencairkan dana
  assert.equal(hasStaffPermission(['VERIFIER'], 'documents:preview'), true);
  assert.equal(hasStaffPermission(['VERIFIER'], 'campaigns:decide'), false);
  assert.equal(hasStaffPermission(['VERIFIER'], 'staff:request_role_change'), false);
  assert.equal(hasStaffPermission(['VERIFIER'], 'payouts:create'), false);

  // FINANCE tidak dapat meninjau dokumen KTP / memutuskan kampanye
  assert.equal(hasStaffPermission(['FINANCE_MAKER'], 'documents:preview'), false);
  assert.equal(hasStaffPermission(['FINANCE_APPROVER'], 'campaigns:decide'), false);

  // Larangan ubah peran sendiri & wajib dual-Admin berbeda
  assert.equal(canRequestRoleChange('staff-1', 'staff-1', ['ADMIN']).allowed, false);
  assert.equal(canRequestRoleChange('staff-1', 'staff-2', ['ADMIN']).allowed, true);
  assert.equal(canApproveRoleChange('staff-1', 'staff-1', 'staff-2', ['ADMIN']).allowed, false);
  assert.equal(canApproveRoleChange('staff-1', 'staff-2', 'staff-2', ['ADMIN']).allowed, false);
  assert.equal(canApproveRoleChange('staff-1', 'staff-3', 'staff-2', ['ADMIN']).allowed, true);

  // Pembuat pencairan tidak boleh menyetujuinya sendiri
  assert.equal(canApprovePayout('fin-1', 'fin-1', ['FINANCE_APPROVER']).allowed, false);
  assert.equal(canApprovePayout('fin-1', 'fin-2', ['FINANCE_APPROVER']).allowed, true);

  // Larangan menyetujui atau memverifikasi kampanye sendiri
  assert.equal(
    canDecideCampaign('maya@smartsedekah.local', 'MAYA@smartsedekah.local', ['ADMIN']).allowed,
    false,
  );
  assert.equal(
    canDecideCampaign('yusuf@example.com', 'maya@smartsedekah.local', ['ADMIN']).allowed,
    true,
  );
  assert.equal(
    canRecommendCampaign('siti@smartsedekah.local', 'siti@smartsedekah.local', ['VERIFIER']).allowed,
    false,
  );
});

test('Normalisasi email dan validasi U01/U03', () => {
  assert.equal(normalizeEmail('  Rani.Donatur@Example.COM '), 'rani.donatur@example.com');
  const parsed = registerSchema.parse({
    email: '  Rani@Example.COM ',
    password: 'Password123',
    displayName: 'Rani',
  });
  assert.equal(parsed.email, 'rani@example.com');

  assert.throws(() =>
    donationIntentSchema.parse({
      campaignId: 'cmp-1',
      amountIdr: '0',
      anonymous: true,
    }),
  );
  const validSmallIntent = donationIntentSchema.parse({
    campaignId: 'cmp-1',
    amountIdr: '1000',
    anonymous: true,
    message: 'Semoga berkah',
  });
  assert.equal(validSmallIntent.amountIdr, '1000');
});

test('Validasi U06 anggaran == target dan aturan unggah berkas 5 MB', () => {
  const ok = validateBudgetMatchesTarget('10000000', [
    { amountIdr: '6000000' },
    { amountIdr: '4000000' },
  ]);
  assert.equal(ok.valid, true);
  assert.equal(ok.diffIdr, 0n);

  const mismatch = validateBudgetMatchesTarget('10000000', [
    { amountIdr: '5000000' },
  ]);
  assert.equal(mismatch.valid, false);
  assert.equal(mismatch.diffIdr, 5_000_000n);

  // Berkas valid
  const validUpload = requestDocumentUploadUrlSchema.parse({
    campaignId: 'cmp-1',
    visibility: 'PRIVATE',
    docType: 'KTP',
    fileName: 'ktp-yusuf.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 1024 * 500,
  });
  assert.equal(validUpload.docType, 'KTP');

  // Tolak ukuran > 5 MB
  assert.throws(() =>
    requestDocumentUploadUrlSchema.parse({
      campaignId: 'cmp-1',
      visibility: 'PRIVATE',
      docType: 'PROPOSAL',
      fileName: 'proposal.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 5 * 1024 * 1024 + 1,
    }),
  );

  // Tolak ketidakcocokan ekstensi & MIME
  assert.throws(() =>
    requestDocumentUploadUrlSchema.parse({
      campaignId: 'cmp-1',
      visibility: 'PRIVATE',
      docType: 'OFFICIAL_LETTER',
      fileName: 'surat.exe',
      mimeType: 'application/pdf',
      sizeBytes: 1024,
    }),
  );

  // Tolak PDF untuk foto publik
  assert.throws(() =>
    requestDocumentUploadUrlSchema.parse({
      campaignId: 'cmp-1',
      visibility: 'PUBLIC_PHOTO',
      fileName: 'sampul.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1024,
    }),
  );
});

test('Validasi A01 rekomendasi Verifikator & A02 wajib alasan keputusan Admin', () => {
  // Surat resmi VALID wajib mencantumkan sumber konfirmasi penerbit
  assert.throws(() =>
    verifierRecommendationSchema.parse({
      version: 1,
      recommendation: 'APPROVE',
      checks: [
        {
          documentId: 'doc-2',
          docType: 'OFFICIAL_LETTER',
          status: 'VALID',
          issuerConfirmationSource: '',
        },
      ],
    }),
  );

  const validRec = verifierRecommendationSchema.parse({
    version: 1,
    recommendation: 'APPROVE',
    checks: [
      {
        documentId: 'doc-2',
        docType: 'OFFICIAL_LETTER',
        status: 'VALID',
        issuerConfirmationSource: 'Telepon resmi Kelurahan Sukamaju (021-5550123)',
      },
    ],
  });
  assert.equal(validRec.recommendation, 'APPROVE');

  // A02: revisi & penolakan tanpa alasan publik ditolak
  assert.throws(() =>
    adminCampaignDecisionSchema.parse({
      version: 1,
      action: 'NEEDS_REVISION',
      publicNote: 'kurang',
    }),
  );
  assert.throws(() =>
    adminCampaignDecisionSchema.parse({
      version: 1,
      action: 'REJECT',
    }),
  );

  const validDecision = adminCampaignDecisionSchema.parse({
    version: 1,
    action: 'NEEDS_REVISION',
    publicNote: 'Surat resmi belum mencantumkan stempel basah RT/RW setempat.',
    internalNote: 'Konfirmasi telepon ketua RT belum tersambung.',
  });
  assert.equal(validDecision.action, 'NEEDS_REVISION');
});

test('Validasi U03 donasi (batas min/maks, pecahan, pesan 250 karakter) & A03 selisih', () => {
  const ok = createDonationSchema.parse({
    campaignId: 'cmp-1',
    amountIdr: '25000',
    anonymous: true,
    message: 'Semoga berkah dan bermanfaat',
  });
  assert.equal(ok.amountIdr, '25000');

  // Menerima nominal kecil bebas seperti Rp1.000 (1k)
  const smallOk = createDonationSchema.parse({
    campaignId: 'cmp-1',
    amountIdr: '1000',
  });
  assert.equal(smallOk.amountIdr, '1000');

  // Menolak Rp0
  assert.throws(() =>
    createDonationSchema.parse({ campaignId: 'cmp-1', amountIdr: '0' }),
  );
  // Di atas batas kanal Rp500.000.000
  assert.throws(() =>
    createDonationSchema.parse({ campaignId: 'cmp-1', amountIdr: '500000001' }),
  );
  // Pecahan / pemisah ribuan
  assert.throws(() =>
    createDonationSchema.parse({ campaignId: 'cmp-1', amountIdr: '25.000' }),
  );
  // Pesan > 250 karakter
  assert.throws(() =>
    createDonationSchema.parse({
      campaignId: 'cmp-1',
      amountIdr: '25000',
      message: 'a'.repeat(251),
    }),
  );

  // A03: resolusi selisih wajib catatan min 10 karakter
  assert.throws(() =>
    resolveDiscrepancySchema.parse({
      action: 'MARK_RESOLVED_NO_CREDIT',
      resolutionNote: 'pendek',
    }),
  );
});

test('Validasi Sprint 4 (A04 pencairan, U08 laporan penggunaan, A02a penyalahgunaan & jeda)', () => {
  // A04: validasi rekening angka & nominal positif
  const payout = createPayoutSchema.parse({
    campaignId: 'cmp-1',
    amountIdr: '390000',
    bankName: 'BCA',
    accountNumber: '1234567890',
    accountHolderName: 'Yayasan Harapan',
    recipientLabelMasked: 'Yayasan H***',
    mandateNote: 'Sesuai surat mandat pengurus RT 04',
  });
  assert.equal(payout.amountIdr, '390000');

  assert.throws(() =>
    createPayoutSchema.parse({
      campaignId: 'cmp-1',
      amountIdr: '0',
      bankName: 'BCA',
      accountNumber: '1234567890',
      accountHolderName: 'Yayasan Harapan',
      recipientLabelMasked: 'Yayasan H***',
      mandateNote: 'Mandat sah',
    }),
  );
  assert.throws(() =>
    recordPayoutTransferSchema.parse({
      bankReference: 'abc',
      proofDocumentId: '',
    }),
  );

  // U08: setujui wajib publicSummary min 10 karakter; tolak wajib reviewNote min 10 karakter
  assert.throws(() =>
    reviewUsageReportSchema.parse({
      action: 'APPROVE',
      publicSummary: 'ok',
    }),
  );
  assert.throws(() =>
    reviewUsageReportSchema.parse({
      action: 'REJECT',
      reviewNote: 'kurang',
    }),
  );
  const okApprove = reviewUsageReportSchema.parse({
    action: 'APPROVE',
    publicSummary: 'Pembelian 2 unit pompa air dan pipa distribusi warga RT 04.',
  });
  assert.equal(okApprove.action, 'APPROVE');

  // A02a: laporan dugaan penyalahgunaan & alasan jeda
  assert.throws(() =>
    createAbuseReportSchema.parse({
      reasonCategory: 'DATA_PALSU',
      summary: 'terlalu singkat',
    }),
  );
  assert.throws(() =>
    pauseCampaignSchema.parse({
      reason: 'pendek',
    }),
  );
});

test('Validasi Sprint 5 (kill switch, analitik non-PII & larangan spoof event uang, kesiapan 7.1)', () => {
  // Analitik klien hanya boleh peristiwa non-uang
  const okEv = recordClientAnalyticsSchema.parse({
    eventName: 'campaign_view',
    platform: 'web',
    entityId: 'cmp-123',
  });
  assert.equal(okEv.eventName, 'campaign_view');
  assert.throws(() =>
    recordClientAnalyticsSchema.parse({
      eventName: 'payment_settled',
      platform: 'web',
      entityId: 'ord-123',
    }),
  );
  assert.throws(() =>
    recordClientAnalyticsSchema.parse({
      eventName: 'payout_confirmed',
      platform: 'web',
      entityId: 'pay-123',
    }),
  );

  // Kill switch wajib alasan >= 10 karakter
  assert.throws(() =>
    updateKillSwitchSchema.parse({
      key: 'ordersPaused',
      paused: true,
      reason: 'pause',
    }),
  );

  // Gate 7.1 APPROVED wajib referensi bukti keputusan
  assert.throws(() =>
    updateReadinessGateSchema.parse({
      status: 'APPROVED',
      ownerName: 'Legal Lead',
      evidenceRef: '',
    }),
  );
  const okGate = updateReadinessGateSchema.parse({
    status: 'APPROVED',
    ownerName: 'Legal Lead',
    evidenceRef: 'SK-PUB-2026-001',
  });
  assert.equal(okGate.status, 'APPROVED');
});

test('Validasi OTP verifikasi email 6 digit dan autentikasi Google', () => {
  const okOtp = verifyEmailSchema.parse({
    email: '  Rani@Example.COM ',
    otp: '482913',
  });
  assert.equal('otp' in okOtp && okOtp.otp, '482913');
  assert.equal('email' in okOtp && okOtp.email, 'rani@example.com');

  // Tolak OTP bukan 6 digit angka
  assert.throws(() =>
    verifyEmailSchema.parse({ email: 'rani@example.com', otp: '12ab56' }),
  );
  assert.throws(() =>
    verifyEmailSchema.parse({ email: 'rani@example.com', otp: '12345' }),
  );

  // Kompatibel mundur dengan token tautan
  const okToken = verifyEmailSchema.parse({
    token: 'opaque-token-1234567890abcdef',
  });
  assert.equal('token' in okToken, true);

  // Google Auth menerima idToken atau devMockProfile, menolak kosong
  assert.throws(() => googleAuthSchema.parse({}));
  const okGoogle = googleAuthSchema.parse({
    devMockProfile: {
      email: 'Google.User@Example.com',
      displayName: 'Google User',
      googleSub: 'google-sub-001',
    },
  });
  assert.equal(okGoogle.devMockProfile?.email, 'google.user@example.com');
});
