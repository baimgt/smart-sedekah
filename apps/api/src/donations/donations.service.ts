import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import * as crypto from 'node:crypto';
import { Connection, FilterQuery, Model, Types } from 'mongoose';
import {
  DONATION_LIMITS,
  formatIdrDecimalString,
  formatIdrDisplay,
  parseIdrDecimalString,
  type AdminTransactionItemDto,
  type CampaignerDonationMessageDto,
  type CreateDonationInput,
  type DonationDetailDto,
  type DonationReceiptDto,
  type DonationStatus,
  type MidtransWebhookInput,
  type PaginatedResponseDto,
  type SimulateMockPaymentInput,
} from '@smart-sedekah/shared';
import { AuditService } from '../audit/audit.service';
import { redactSensitiveData } from '../common/redaction.util';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import {
  runInMongoTransaction,
  sessionOpt,
} from '../database/mongo-transaction.util';
import {
  Campaign,
  CampaignDocument,
  Donation,
  DonationDocument,
  LedgerEntry,
  LedgerEntryDocument,
  OutboxEvent,
  OutboxEventDocument,
  PaymentEvent,
  PaymentEventDocument,
  Report,
  ReportDocument,
  User,
  UserDocument,
} from '../database/schemas';
import { computeCampaignBalanceFromDb } from '../admin-payouts/balance.util';
import { OutboxProcessorService } from '../notifications/outbox-processor.service';
import {
  MidtransService,
  type MidtransStatusResult,
} from '../payments/midtrans.service';
import {
  computeMidtransSignatureKey,
  parseMidtransAmountToIdr,
  toBigIntSafe,
  verifyMidtransSignatureKey,
} from '../payments/midtrans.util';
import { renderQrisPngDataUrl, renderQrisSvg } from '../payments/qris-emvco.util';
import { generateDonationReceiptPdf } from '../payments/receipt-pdf.util';
import { ShopeePayGatewayService } from '../payments/shopeepay-gateway.service';
import { TransactionEventsService } from '../payments/transaction-events.service';
import { AnalyticsService } from '../system/analytics.service';
import { SystemControlsService } from '../system/system-controls.service';

const SETTLED_LIKE_STATUSES = new Set<DonationStatus>([
  'SETTLEMENT',
  'REFUND',
  'PARTIAL_REFUND',
  'REVERSAL',
]);

const TERMINAL_FAILED_STATUSES = new Set<DonationStatus>([
  'EXPIRE',
  'CANCEL',
  'DENY',
  'FAILURE',
]);

function makeOrderId(): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = crypto.randomBytes(5).toString('hex').toUpperCase();
  return `SS-ORD-${datePart}-${rand}`;
}

function makeReceiptNumber(): string {
  const year = new Date().getUTCFullYear();
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `RCP-${year}-${rand}`;
}

function hashDonationPayload(input: {
  campaignId: string;
  amountIdr: string;
  anonymous: boolean;
  message: string | null;
}): string {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        campaignId: input.campaignId,
        amountIdr: input.amountIdr,
        anonymous: input.anonymous,
        message: input.message || '',
      }),
    )
    .digest('hex');
}

@Injectable()
export class DonationsService {
  private readonly logger = new Logger(DonationsService.name);
  private readonly inFlightQrisChecks = new Map<
    string,
    Promise<DonationStatus>
  >();

  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Donation.name)
    private readonly donationModel: Model<DonationDocument>,
    @InjectModel(Campaign.name)
    private readonly campaignModel: Model<CampaignDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(PaymentEvent.name)
    private readonly paymentEventModel: Model<PaymentEventDocument>,
    @InjectModel(LedgerEntry.name)
    private readonly ledgerModel: Model<LedgerEntryDocument>,
    @InjectModel(OutboxEvent.name)
    private readonly outboxModel: Model<OutboxEventDocument>,
    @InjectModel(Report.name)
    private readonly reportModel: Model<ReportDocument>,
    private readonly midtransService: MidtransService,
    private readonly shopeepayGatewayService: ShopeePayGatewayService,
    private readonly transactionEvents: TransactionEventsService,
    private readonly outboxProcessor: OutboxProcessorService,
    private readonly auditService: AuditService,
    private readonly systemControls: SystemControlsService,
    private readonly analytics: AnalyticsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async createDonation(params: {
    donorId: string;
    idempotencyKey: string | undefined;
    input: CreateDonationInput;
    requestId: string;
  }): Promise<DonationDetailDto> {
    const { donorId, idempotencyKey, input, requestId } = params;

    // PRD 7.1: Tombol penghentian pesanan (penerimaan webhook tetap berjalan di handleMidtransWebhook!)
    await this.systemControls.assertNotPaused('ordersPaused');

    const idemKey = (idempotencyKey || '').trim();
    if (idemKey.length < 8 || idemKey.length > 128) {
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message:
          'Header Idempotency-Key (8–128 karakter) wajib disertakan untuk mencegah pesanan ganda',
      });
    }

    // Lookup kampanye berdasarkan ObjectId atau slug
    const campaignQuery: FilterQuery<CampaignDocument> = Types.ObjectId.isValid(
      input.campaignId,
    )
      ? {
          $or: [
            { _id: new Types.ObjectId(input.campaignId) },
            { slug: input.campaignId.toLowerCase() },
          ],
        }
      : { slug: input.campaignId.toLowerCase() };

    const campaign = await this.campaignModel.findOne(campaignQuery).lean();
    if (!campaign) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const canonicalCampaignId = String(campaign._id);
    const normalizedMessage = input.message?.trim() || null;
    const payloadHash = hashDonationPayload({
      campaignId: canonicalCampaignId,
      amountIdr: input.amountIdr,
      anonymous: Boolean(input.anonymous),
      message: normalizedMessage,
    });

    // 1. Cek idempotency (donorId + idemKey) sebelum membuat pesanan baru (PRD U04 & 6.3)
    const existing = await this.donationModel
      .findOne({
        donorId: new Types.ObjectId(donorId),
        idemKey,
      })
      .lean();

    if (existing) {
      if (existing.idemPayloadHash !== payloadHash) {
        throw new ConflictException({
          code: 'IDEMPOTENCY_KEY_CONFLICT',
          message:
            'Kunci Idempotency-Key yang sama sudah digunakan dengan rincian donasi berbeda',
        });
      }
      return this.toDonationDetailDto(existing, campaign);
    }

    // 2. Pastikan kampanye aktif, dalam periode sah, dan target belum tercapai (PRD 5.1 & 5.2 langkah 7)
    if (campaign.status !== 'ACTIVE' || !campaign.publicVersionId) {
      throw new BadRequestException({
        code: 'CAMPAIGN_NOT_ACCEPTING_DONATIONS',
        message:
          'Kampanye ini sedang tidak aktif atau belum disetujui sehingga tidak dapat menerima donasi baru',
      });
    }

    if (!campaign.endsAt || new Date(campaign.endsAt).getTime() <= Date.now()) {
      throw new BadRequestException({
        code: 'CAMPAIGN_ENDED',
        message: 'Periode kampanye telah berakhir sehingga pesanan baru ditutup',
      });
    }

    const raisedIdr = toBigIntSafe(campaign.raisedIdr);
    const targetIdr = toBigIntSafe(campaign.targetIdr);
    if (targetIdr > 0n && raisedIdr >= targetIdr) {
      throw new BadRequestException({
        code: 'CAMPAIGN_TARGET_REACHED',
        message:
          'Target donasi kampanye telah tercapai sehingga pesanan baru ditutup',
      });
    }

    const donor = await this.userModel.findById(donorId).lean();
    if (!donor || donor.status !== 'ACTIVE') {
      throw new ForbiddenException({
        code: 'USER_INACTIVE',
        message: 'Akun Anda tidak aktif',
      });
    }

    // 3. Hitung ulang semua nilai di sisi backend (PRD 5.1 langkah 3)
    const useShopeeQris = this.config.paymentProvider === 'shopeepay_gateway';
    const amountIdr = parseIdrDecimalString(input.amountIdr);
    const feeIdr = DONATION_LIMITS.DONOR_FEE_IDR; // Rp0
    const uniqueCodeIdr = useShopeeQris
      ? await this.allocateUniqueCodeForQris(amountIdr)
      : 0n;
    const grossIdr = amountIdr + feeIdr + uniqueCodeIdr;
    const orderId = makeOrderId();

    let createdDoc: DonationDocument;
    try {
      createdDoc = await this.donationModel.create({
        donorId: new Types.ObjectId(donorId),
        campaignId: campaign._id,
        orderId,
        transactionId: null,
        paymentProvider: useShopeeQris ? 'SHOPEEPAY_GATEWAY' : 'MIDTRANS',
        amountIdr,
        feeIdr,
        uniqueCodeIdr,
        grossIdr,
        refundedIdr: 0n,
        anonymous: Boolean(input.anonymous),
        message: normalizedMessage,
        method: useShopeeQris ? 'qris' : null,
        status: 'PENDING',
        idemKey,
        idemPayloadHash: payloadHash,
        snapToken: null,
        checkoutUrl: null,
        qrisPayload: null,
        qrisDataUrl: null,
        qrisImageUrl: null,
        paymentExpiresAt: null,
        receiptNumber: null,
        settledAt: null,
        lastSyncedAt: new Date(),
        discrepancyFlag: false,
        discrepancyReason: null,
        payoutHoldFlag: false,
        latePaymentFlag: false,
        corrections: [],
      });
    } catch (err) {
      // Tangani balapan klik ganda bersamaan pada indeks unik (donorId + idemKey)
      if ((err as { code?: number })?.code === 11000) {
        const raceExisting = await this.donationModel
          .findOne({
            donorId: new Types.ObjectId(donorId),
            idemKey,
          })
          .lean();
        if (raceExisting) {
          if (raceExisting.idemPayloadHash !== payloadHash) {
            throw new ConflictException({
              code: 'IDEMPOTENCY_KEY_CONFLICT',
              message:
                'Kunci Idempotency-Key yang sama sudah digunakan dengan rincian donasi berbeda',
            });
          }
          return this.toDonationDetailDto(raceExisting, campaign);
        }
      }
      throw err;
    }

    // 4. Terbitkan sesi pembayaran (QRIS Merchant ShopeePay Gateway atau Midtrans Snap)
    try {
      if (useShopeeQris) {
        const qrisSession =
          await this.shopeepayGatewayService.createQrisSession({
            donationId: String(createdDoc._id),
            payableAmountIdr: grossIdr,
          });
        createdDoc.checkoutUrl = qrisSession.checkoutUrl;
        createdDoc.qrisPayload = qrisSession.qrisPayload;
        createdDoc.qrisDataUrl = qrisSession.qrisDataUrl;
        createdDoc.qrisImageUrl = qrisSession.qrisImageUrl;
        createdDoc.paymentExpiresAt = qrisSession.expiresAt;
        await createdDoc.save();
      } else {
        const snap = await this.midtransService.createSnapSession({
          donationId: String(createdDoc._id),
          orderId,
          grossIdr,
          campaignId: canonicalCampaignId,
          campaignTitle: campaign.title,
          donorName: donor.displayName,
          donorEmail: donor.email,
        });

        createdDoc.snapToken = snap.snapToken;
        createdDoc.checkoutUrl = snap.checkoutUrl;
        createdDoc.paymentExpiresAt = snap.expiresAt;
        await createdDoc.save();
      }
    } catch (err) {
      throw new ServiceUnavailableException({
        code: 'PAYMENT_PROVIDER_UNAVAILABLE',
        message:
          err instanceof Error
            ? err.message
            : 'Penyedia pembayaran sedang tidak tersedia',
      });
    }

    await this.auditService.record({
      actorId: donorId,
      actorType: 'USER',
      action: 'DONATION_ORDER_CREATED',
      resourceType: 'donation',
      resourceId: String(createdDoc._id),
      outcome: 'SUCCESS',
      requestId,
      changes: {
        orderId,
        campaignId: canonicalCampaignId,
        amountIdr: formatIdrDecimalString(amountIdr),
        anonymous: Boolean(input.anonymous),
      },
    });

    await this.analytics.recordServerEvent({
      eventName: 'order_created',
      actorId: donorId,
      entityId: orderId,
      status: 'PENDING',
    });

    await this.emitAdminUpdateByDonationId(String(createdDoc._id));

    return this.toDonationDetailDto(createdDoc.toObject(), campaign);
  }

  async listDonorDonations(params: {
    donorId: string;
    status?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResponseDto<DonationDetailDto>> {
    const filter: FilterQuery<DonationDocument> = {
      donorId: new Types.ObjectId(params.donorId),
    };
    if (params.status && params.status.trim()) {
      filter.status = params.status.trim().toUpperCase();
    }

    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(50, Math.max(1, params.limit ?? 20));
    const skip = (page - 1) * limit;

    const [docs, total] = await Promise.all([
      this.donationModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.donationModel.countDocuments(filter),
    ]);

    const campaignIds = docs.map((d) => d.campaignId);
    const campaigns =
      campaignIds.length > 0
        ? await this.campaignModel
            .find({ _id: { $in: campaignIds } })
            .select('_id slug title')
            .lean()
        : [];
    const campaignMap = new Map(campaigns.map((c) => [String(c._id), c]));

    return {
      items: docs.map((d) =>
        this.toDonationDetailDto(d, campaignMap.get(String(d.campaignId))),
      ),
      total,
      page,
      limit,
    };
  }

  async getDonorDonationById(
    donationId: string,
    donorId: string,
  ): Promise<DonationDetailDto> {
    if (!Types.ObjectId.isValid(donationId)) {
      throw new NotFoundException({
        code: 'DONATION_NOT_FOUND',
        message: 'Transaksi donasi tidak ditemukan',
      });
    }

    const doc = await this.donationModel.findById(donationId).lean();
    if (!doc) {
      throw new NotFoundException({
        code: 'DONATION_NOT_FOUND',
        message: 'Transaksi donasi tidak ditemukan',
      });
    }
    if (String(doc.donorId) !== donorId) {
      throw new ForbiddenException({
        code: 'DONATION_ACCESS_FORBIDDEN',
        message: 'Anda tidak berwenang melihat detail atau bukti donasi akun lain',
      });
    }

    const campaign = await this.campaignModel
      .findById(doc.campaignId)
      .select('_id slug title')
      .lean();
    const dto = this.toDonationDetailDto(doc, campaign || undefined);
    if (dto.qrisPayload && !dto.qrisDataUrl) {
      dto.qrisDataUrl = await renderQrisPngDataUrl(dto.qrisPayload);
    }
    return dto;
  }

  async checkStatusAsDonor(
    donationId: string,
    donorId: string,
    requestId: string,
  ): Promise<DonationDetailDto> {
    const existing = await this.getDonorDonationById(donationId, donorId);
    await this.reconcileOrderFromProvider(existing.orderId, 'DONOR_CHECK', requestId);
    return this.getDonorDonationById(donationId, donorId);
  }

  async getDonorReceipt(
    donationId: string,
    donorId: string,
  ): Promise<DonationReceiptDto> {
    if (!Types.ObjectId.isValid(donationId)) {
      throw new NotFoundException({
        code: 'DONATION_NOT_FOUND',
        message: 'Transaksi donasi tidak ditemukan',
      });
    }

    const doc = await this.donationModel.findById(donationId).lean();
    if (!doc) {
      throw new NotFoundException({
        code: 'DONATION_NOT_FOUND',
        message: 'Transaksi donasi tidak ditemukan',
      });
    }
    if (String(doc.donorId) !== donorId) {
      throw new ForbiddenException({
        code: 'RECEIPT_ACCESS_FORBIDDEN',
        message: 'Hanya pemilik donasi yang dapat membuka atau mengunduh bukti ini',
      });
    }
    if (!doc.receiptNumber || !doc.settledAt) {
      throw new BadRequestException({
        code: 'RECEIPT_NOT_AVAILABLE',
        message:
          'Bukti donasi hanya terbit setelah pembayaran mencapai status settlement terverifikasi server',
      });
    }

    const [campaign, donor] = await Promise.all([
      this.campaignModel.findById(doc.campaignId).lean(),
      this.userModel.findById(doc.donorId).select('displayName').lean(),
    ]);
    const organizer = campaign
      ? await this.userModel
          .findById(campaign.ownerId)
          .select('displayName')
          .lean()
      : null;

    const amount = toBigIntSafe(doc.amountIdr);
    const uniqueCode = toBigIntSafe(doc.uniqueCodeIdr);
    const totalPrincipal = amount + uniqueCode;
    const refunded = toBigIntSafe(doc.refundedIdr);
    const netPrincipal =
      totalPrincipal > refunded ? totalPrincipal - refunded : 0n;

    return {
      receiptNumber: doc.receiptNumber,
      donationId: String(doc._id),
      orderId: doc.orderId,
      transactionId: doc.transactionId ?? null,
      campaignId: String(doc.campaignId),
      campaignTitle: campaign?.title || 'Kampanye Smart Sedekah',
      organizerDisplayName: organizer?.displayName || 'Penyelenggara',
      donorDisplayName: doc.anonymous
        ? 'Hamba Allah'
        : donor?.displayName || 'Donatur',
      anonymous: Boolean(doc.anonymous),
      amountIdr: formatIdrDecimalString(amount),
      feeIdr: formatIdrDecimalString(toBigIntSafe(doc.feeIdr)),
      grossIdr: formatIdrDecimalString(toBigIntSafe(doc.grossIdr)),
      refundedIdr: formatIdrDecimalString(refunded),
      netPrincipalIdr: formatIdrDecimalString(netPrincipal),
      method: doc.method ?? null,
      status: doc.status,
      settledAt: new Date(doc.settledAt).toISOString(),
      issuedAt: new Date().toISOString(),
      corrections: (doc.corrections || []).map((c) => ({
        type: c.type,
        amountIdr: formatIdrDecimalString(toBigIntSafe(c.amountIdr)),
        reason: c.reason,
        refId: c.refId ?? null,
        recordedAt: new Date(c.recordedAt).toISOString(),
      })),
    };
  }

  async getDonorReceiptPdf(
    donationId: string,
    donorId: string,
  ): Promise<{ buffer: Buffer; fileName: string }> {
    const receipt = await this.getDonorReceipt(donationId, donorId);
    const buffer = await generateDonationReceiptPdf(receipt);
    return {
      buffer,
      fileName: `bukti-donasi-${receipt.receiptNumber}.pdf`,
    };
  }

  async getDonorQrisSvg(
    donationId: string,
    donorId: string,
  ): Promise<string> {
    if (!Types.ObjectId.isValid(donationId)) {
      throw new NotFoundException({
        code: 'DONATION_NOT_FOUND',
        message: 'Transaksi donasi tidak ditemukan',
      });
    }
    const doc = await this.donationModel.findById(donationId).lean();
    if (!doc || String(doc.donorId) !== donorId) {
      throw new NotFoundException({
        code: 'DONATION_NOT_FOUND',
        message: 'Transaksi donasi tidak ditemukan',
      });
    }
    if (!doc.qrisPayload) {
      throw new BadRequestException({
        code: 'QRIS_NOT_AVAILABLE',
        message: 'Payload QRIS dinamis tidak tersedia untuk transaksi ini',
      });
    }
    return renderQrisSvg(doc.qrisPayload);
  }

  private async allocateUniqueCodeForQris(
    baseAmountIdr: bigint,
  ): Promise<bigint> {
    if (!this.config.qrisUniqueCodeEnabled) {
      return 0n;
    }
    const threeHoursAgo = new Date(Date.now() - 3 * 3600_000);
    const recentOrders = await this.donationModel
      .find({
        paymentProvider: 'SHOPEEPAY_GATEWAY',
        $or: [
          { status: 'PENDING' },
          { createdAt: { $gte: threeHoursAgo } },
        ],
      })
      .select('grossIdr')
      .lean();

    const usedGross = new Set(
      recentOrders.map((d) => toBigIntSafe(d.grossIdr).toString(10)),
    );

    for (let attempt = 0; attempt < 40; attempt += 1) {
      const candidate = BigInt(crypto.randomInt(1, 1000));
      if (!usedGross.has((baseAmountIdr + candidate).toString(10))) {
        return candidate;
      }
    }
    for (let code = 1n; code <= 999n; code += 1n) {
      if (!usedGross.has((baseAmountIdr + code).toString(10))) {
        return code;
      }
    }
    throw new ServiceUnavailableException({
      code: 'QRIS_UNIQUE_CODE_EXHAUSTED',
      message:
        'Antrean transaksi QRIS sedang penuh. Silakan coba beberapa saat lagi.',
    });
  }

  /**
   * Daftar doa/pesan donatur untuk penggalang (PRD 3.1 & U03):
   * Saat anonymous === true, nama & kontak donatur disembunyikan termasuk pada respons API!
   */
  async listCampaignerDonationMessages(
    campaignId: string,
    ownerId: string,
  ): Promise<CampaignerDonationMessageDto[]> {
    if (!Types.ObjectId.isValid(campaignId)) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const campaign = await this.campaignModel.findById(campaignId).lean();
    if (!campaign || String(campaign.ownerId) !== ownerId) {
      throw new NotFoundException({
        code: 'CAMPAIGN_NOT_FOUND',
        message: 'Kampanye tidak ditemukan',
      });
    }

    const donations = await this.donationModel
      .find({
        campaignId: campaign._id,
        status: { $in: ['SETTLEMENT', 'PARTIAL_REFUND'] },
      })
      .sort({ settledAt: -1 })
      .limit(100)
      .lean();

    const nonAnonDonorIds = donations
      .filter((d) => !d.anonymous)
      .map((d) => d.donorId);
    const donors =
      nonAnonDonorIds.length > 0
        ? await this.userModel
            .find({ _id: { $in: nonAnonDonorIds } })
            .select('_id displayName')
            .lean()
        : [];
    const donorNameMap = new Map(
      donors.map((u) => [String(u._id), u.displayName]),
    );

    // STRICT PROJECTION: tidak pernah mengembalikan donorId atau donorEmail ke penggalang!
    return donations.map((d) => ({
      id: String(d._id),
      orderId: d.orderId,
      donorDisplayName: d.anonymous
        ? 'Hamba Allah'
        : donorNameMap.get(String(d.donorId)) || 'Donatur',
      anonymous: Boolean(d.anonymous),
      amountIdr: formatIdrDecimalString(toBigIntSafe(d.amountIdr)),
      message: d.message ?? null,
      status: d.status,
      settledAt: d.settledAt ? new Date(d.settledAt).toISOString() : null,
      createdAt: new Date(d.createdAt).toISOString(),
    }));
  }

  /**
   * Penerimaan Webhook Midtrans (PRD 5.1 langkah 6 & 6.3):
   * 1. Validasi signature_key menggunakan string asli gross_amount & Server Key.
   * 2. Simpan PaymentEvent secara tahan lama sebelum membalas.
   * 3. Verifikasi otoritatif via GET Status + posting buku transaksi atomik idempoten.
   */
  async handleMidtransWebhook(
    payload: MidtransWebhookInput,
    requestId: string,
  ): Promise<{ received: true; status: DonationStatus | 'IGNORED' }> {
    const signatureValid = verifyMidtransSignatureKey({
      orderId: payload.order_id,
      statusCode: payload.status_code,
      grossAmount: payload.gross_amount,
      signatureKey: payload.signature_key,
      serverKey: this.midtransService.serverKey,
    });

    const providerEventId = crypto
      .createHash('sha256')
      .update(
        [
          payload.order_id,
          payload.transaction_id || '',
          payload.transaction_status,
          payload.status_code,
          payload.gross_amount,
          payload.refund_amount || '',
          payload.settlement_time || '',
        ].join('|'),
      )
      .digest('hex');

    const now = new Date();
    const rawRedacted = redactSensitiveData(payload) as Record<string, unknown>;

    // Simpan peristiwa secara tahan lama (idempoten pada providerEventId)
    await this.paymentEventModel.updateOne(
      { providerEventId },
      {
        $setOnInsert: {
          providerEventId,
          orderId: payload.order_id,
          transactionId: payload.transaction_id ?? null,
          transactionStatus: payload.transaction_status,
          grossAmountStr: payload.gross_amount,
          signatureValid,
          rawRedacted,
          receivedAt: now,
          processedAt: null,
        },
      },
      { upsert: true },
    );

    if (!signatureValid) {
      await this.auditService.record({
        actorId: null,
        actorType: 'SYSTEM',
        action: 'MIDTRANS_WEBHOOK_INVALID_SIGNATURE',
        resourceType: 'payment_event',
        resourceId: payload.order_id,
        outcome: 'DENIED',
        reason: 'Tanda tangan signature_key Midtrans tidak cocok',
        requestId,
      });
      throw new ForbiddenException({
        code: 'INVALID_WEBHOOK_SIGNATURE',
        message: 'Tanda tangan webhook Midtrans tidak valid',
      });
    }

    const resultStatus = await this.reconcileOrderFromProvider(
      payload.order_id,
      'WEBHOOK',
      requestId,
    );

    await this.paymentEventModel.updateOne(
      { providerEventId },
      { $set: { processedAt: new Date() } },
    );

    return { received: true, status: resultStatus };
  }

  /**
   * Rekonsiliasi status transaksi secara otoritatif melalui Midtrans GET Status (PRD 5.1 & 6.3).
   */
  async reconcileOrderFromProvider(
    orderId: string,
    source: 'WEBHOOK' | 'DONOR_CHECK' | 'ADMIN_RECHECK',
    requestId: string,
  ): Promise<DonationStatus | 'IGNORED'> {
    const donation = await this.donationModel.findOne({ orderId }).lean();
    if (!donation) {
      return 'IGNORED';
    }

    if (donation.paymentProvider === 'SHOPEEPAY_GATEWAY') {
      return this.reconcileShopeePayQrisOrder(donation, source, requestId);
    }

    const providerStatus =
      await this.midtransService.getTransactionStatus(orderId);
    const now = new Date();

    // Cocokkan order_id, mata uang IDR, dan nominal gross_amount (PRD 5.1 & A03)
    const providerGrossIdr = parseMidtransAmountToIdr(
      providerStatus.gross_amount,
    );
    const expectedGrossIdr = toBigIntSafe(donation.grossIdr);
    const currencyValid =
      !providerStatus.currency ||
      providerStatus.currency.toUpperCase() === 'IDR';
    const orderMatches = providerStatus.order_id === donation.orderId;
    const amountMatches =
      providerGrossIdr !== null && providerGrossIdr === expectedGrossIdr;

    if (!orderMatches || !currencyValid || !amountMatches) {
      const reason = !orderMatches
        ? `Order ID penyedia (${providerStatus.order_id}) tidak cocok dengan ${donation.orderId}`
        : !currencyValid
          ? `Mata uang penyedia (${providerStatus.currency}) bukan IDR`
          : `Selisih nominal pembayaran: tercatat ${formatIdrDisplay(expectedGrossIdr)}, penyedia melaporkan ${providerStatus.gross_amount}`;

      await this.flagDiscrepancy(donation, reason, providerStatus, requestId);
      return 'UNDER_REVIEW';
    }

    const txStatus = (providerStatus.transaction_status || '').toLowerCase();
    const fraudStatus = (providerStatus.fraud_status || '').toLowerCase();
    const method = providerStatus.payment_type || donation.method || null;
    const transactionId =
      providerStatus.transaction_id || donation.transactionId || null;

    // 1. PENDING — jangan pernah menurunkan status yang sudah SETTLEMENT atau terminal gagal (PRD A03)
    if (txStatus === 'pending') {
      if (
        SETTLED_LIKE_STATUSES.has(donation.status) ||
        TERMINAL_FAILED_STATUSES.has(donation.status)
      ) {
        await this.donationModel.updateOne(
          { _id: donation._id },
          { $set: { lastSyncedAt: now } },
        );
        return donation.status;
      }
      await this.donationModel.updateOne(
        { _id: donation._id },
        {
          $set: {
            status: 'PENDING',
            method,
            ...(transactionId ? { transactionId } : {}),
            lastSyncedAt: now,
          },
        },
      );
      await this.emitAdminUpdateByDonationId(String(donation._id));
      return 'PENDING';
    }

    // 2. SETTLEMENT (atau CAPTURE + fraud accept)
    if (
      txStatus === 'settlement' ||
      (txStatus === 'capture' && (!fraudStatus || fraudStatus === 'accept'))
    ) {
      if (fraudStatus === 'challenge') {
        await this.flagDiscrepancy(
          donation,
          'Status fraud Midtrans berstatus challenge — kredit ditahan untuk pemeriksaan Keuangan',
          providerStatus,
          requestId,
        );
        return 'UNDER_REVIEW';
      }

      await this.applySettlementTransaction({
        donation,
        transactionId,
        method,
        settledAt: providerStatus.settlement_time
          ? new Date(providerStatus.settlement_time)
          : now,
        requestId,
      });
      await this.outboxProcessor.processPending();
      await this.emitAdminUpdateByDonationId(String(donation._id));
      return 'SETTLEMENT';
    }

    // 3. EXPIRE / CANCEL / DENY / FAILURE
    if (
      txStatus === 'expire' ||
      txStatus === 'cancel' ||
      txStatus === 'deny' ||
      txStatus === 'failure'
    ) {
      // PRD 5.1: Jika settlement berubah menjadi deny -> tahan pencairan & catat pembalikan tanpa menghapus kredit awal
      if (SETTLED_LIKE_STATUSES.has(donation.status) && txStatus === 'deny') {
        await this.applySettlementDeniedReversal({
          donation,
          transactionId,
          method,
          requestId,
        });
        await this.outboxProcessor.processPending();
        await this.emitAdminUpdateByDonationId(String(donation._id));
        return 'REVERSAL';
      }

      // Jangan ubah status yang sudah settled jika datang expire/cancel usang
      if (SETTLED_LIKE_STATUSES.has(donation.status)) {
        await this.donationModel.updateOne(
          { _id: donation._id },
          { $set: { lastSyncedAt: now } },
        );
        return donation.status;
      }

      const mapped = txStatus.toUpperCase() as DonationStatus;
      await this.donationModel.updateOne(
        { _id: donation._id },
        {
          $set: {
            status: mapped,
            method,
            ...(transactionId ? { transactionId } : {}),
            lastSyncedAt: now,
          },
        },
      );
      await this.emitAdminUpdateByDonationId(String(donation._id));
      return mapped;
    }

    // 4. REFUND / PARTIAL_REFUND / REVERSAL
    if (
      txStatus === 'refund' ||
      txStatus === 'partial_refund' ||
      txStatus === 'reversal'
    ) {
      const targetStatus = txStatus.toUpperCase() as
        | 'REFUND'
        | 'PARTIAL_REFUND'
        | 'REVERSAL';
      await this.applyRefundOrReversal({
        donation,
        providerStatus,
        targetStatus,
        transactionId,
        method,
        requestId,
      });
      await this.outboxProcessor.processPending();
      await this.emitAdminUpdateByDonationId(String(donation._id));
      return targetStatus;
    }

    // 5. Status tidak dikenal -> UNDER_REVIEW & tahan kredit (PRD 5.1)
    await this.flagDiscrepancy(
      donation,
      `Status penyedia tidak dikenal (${providerStatus.transaction_status}) pada sinkronisasi ${source}`,
      providerStatus,
      requestId,
    );
    return 'UNDER_REVIEW';
  }

  private async reconcileShopeePayQrisOrder(
    donation: Donation & { _id: Types.ObjectId },
    source: 'WEBHOOK' | 'DONOR_CHECK' | 'ADMIN_RECHECK',
    requestId: string,
  ): Promise<DonationStatus> {
    const existingFlight = this.inFlightQrisChecks.get(donation.orderId);
    if (existingFlight) {
      return existingFlight;
    }

    const work = this.reconcileShopeePayQrisOrderInner(
      donation,
      source,
      requestId,
    ).finally(() => {
      this.inFlightQrisChecks.delete(donation.orderId);
    });
    this.inFlightQrisChecks.set(donation.orderId, work);
    return work;
  }

  private async reconcileShopeePayQrisOrderInner(
    donation: Donation & { _id: Types.ObjectId },
    source: 'WEBHOOK' | 'DONOR_CHECK' | 'ADMIN_RECHECK',
    requestId: string,
  ): Promise<DonationStatus> {
    const now = new Date();
    if (
      SETTLED_LIKE_STATUSES.has(donation.status) ||
      TERMINAL_FAILED_STATUSES.has(donation.status)
    ) {
      await this.donationModel.updateOne(
        { _id: donation._id },
        { $set: { lastSyncedAt: now } },
      );
      return donation.status;
    }

    const expectedGrossIdr = toBigIntSafe(donation.grossIdr);

    // 1. Cek apakah sudah ada event mutasi settlement yang tertahan di payment_events
    // (pemulihan otomatis bila settlement sebelumnya gagal sebelum selesai diproses)
    const pendingEvent = await this.paymentEventModel
      .findOne({
        orderId: donation.orderId,
        transactionStatus: 'settlement',
        processedAt: null,
        signatureValid: true,
      })
      .sort({ receivedAt: -1 })
      .lean();

    let matchedTx: {
      transactionId: string;
      amountIdr: bigint;
      issuer: string | null;
      paidAt: Date;
      providerEventId: string;
    } | null = null;

    if (pendingEvent && pendingEvent.transactionId) {
      const parsedAmount = parseMidtransAmountToIdr(pendingEvent.grossAmountStr);
      if (parsedAmount !== null) {
        matchedTx = {
          transactionId: pendingEvent.transactionId,
          amountIdr: parsedAmount,
          issuer:
            typeof pendingEvent.rawRedacted?.issuer === 'string'
              ? pendingEvent.rawRedacted.issuer
              : null,
          paidAt: pendingEvent.receivedAt
            ? new Date(pendingEvent.receivedAt)
            : now,
          providerEventId: pendingEvent.providerEventId,
        };
      }
    }

    // 2. Jika belum ada event tertahan, periksa langsung ke ShopeePay QRIS gateway
    if (!matchedTx) {
      const sameGrossPeers = await this.donationModel
        .find({
          paymentProvider: 'SHOPEEPAY_GATEWAY',
          grossIdr: expectedGrossIdr,
          _id: { $ne: donation._id },
          status: { $in: Array.from(SETTLED_LIKE_STATUSES) },
        })
        .select('transactionId settledAt')
        .lean();

      const excludedSettledTimestampsMs = sameGrossPeers
        .map((p) => (p.settledAt ? new Date(p.settledAt).getTime() : null))
        .filter((ts): ts is number => ts !== null && Number.isFinite(ts));
      const claimedTransactionIds = new Set(
        sameGrossPeers
          .map((p) => p.transactionId)
          .filter((id): id is string => Boolean(id)),
      );

      const check = await this.shopeepayGatewayService.checkPayment({
        payableAmountIdr: expectedGrossIdr,
        createdAt: new Date(donation.createdAt),
        expiresAt: donation.paymentExpiresAt
          ? new Date(donation.paymentExpiresAt)
          : null,
        allowHistoryFallback: toBigIntSafe(donation.uniqueCodeIdr) > 0n,
        excludedSettledTimestampsMs,
        claimedTransactionIds,
      });

      if (check.paid && check.transaction) {
        const providerEventId = `shopeepay:${check.transaction.transactionId}`;
        // Simpan bukti mutasi secara tahan lama SEBELUM settlement agar tidak pernah hilang
        // oleh RAM deduplikasi gateway bila terjadi gangguan sementara.
        await this.paymentEventModel.updateOne(
          { providerEventId },
          {
            $setOnInsert: {
              providerEventId,
              orderId: donation.orderId,
              transactionId: check.transaction.transactionId,
              transactionStatus: 'settlement',
              grossAmountStr: formatIdrDecimalString(check.transaction.amountIdr),
              signatureValid: true,
              rawRedacted: {
                provider: 'SHOPEEPAY_GATEWAY',
                source,
                issuer: check.transaction.issuer,
                paidAt: check.transaction.paidAt.toISOString(),
              },
              receivedAt: check.transaction.paidAt,
              processedAt: null,
            },
          },
          { upsert: true },
        );

        matchedTx = {
          transactionId: check.transaction.transactionId,
          amountIdr: check.transaction.amountIdr,
          issuer: check.transaction.issuer,
          paidAt: check.transaction.paidAt,
          providerEventId,
        };
      }
    }

    if (matchedTx) {
      if (matchedTx.amountIdr !== expectedGrossIdr) {
        await this.flagDiscrepancy(
          donation,
          `Selisih nominal mutasi QRIS (${source}): diharapkan ${formatIdrDisplay(expectedGrossIdr)}, mutasi masuk ${formatIdrDisplay(matchedTx.amountIdr)}`,
          {
            order_id: donation.orderId,
            transaction_id: matchedTx.transactionId,
            status_code: '200',
            transaction_status: 'settlement',
            gross_amount: `${matchedTx.amountIdr.toString(10)}.00`,
          },
          requestId,
        );
        await this.paymentEventModel.updateOne(
          { providerEventId: matchedTx.providerEventId },
          { $set: { processedAt: new Date() } },
        );
        return 'UNDER_REVIEW';
      }

      // Deduplikasi tingkat database (anti-double claim walau gateway stateless restart)
      const alreadyClaimed = await this.donationModel
        .findOne({
          transactionId: matchedTx.transactionId,
          _id: { $ne: donation._id },
        })
        .select('_id orderId')
        .lean();

      if (alreadyClaimed) {
        await this.donationModel.updateOne(
          { _id: donation._id },
          { $set: { lastSyncedAt: now } },
        );
        return donation.status;
      }

      this.logger.log(
        `Mutasi QRIS terverifikasi untuk ${donation.orderId} (tx=${matchedTx.transactionId}, nominal=${formatIdrDisplay(matchedTx.amountIdr)}, issuer=${matchedTx.issuer || 'QRIS'}). Membukukan settlement...`,
      );

      await this.applySettlementTransaction({
        donation,
        transactionId: matchedTx.transactionId,
        method: 'qris',
        settledAt: matchedTx.paidAt,
        requestId,
      });

      await this.paymentEventModel.updateOne(
        { providerEventId: matchedTx.providerEventId },
        { $set: { processedAt: new Date() } },
      );

      try {
        await this.outboxProcessor.processPending();
      } catch (err) {
        this.logger.warn(
          `Notifikasi outbox setelah settlement ${donation.orderId} tertunda (donasi tetap SETTLEMENT): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
      await this.emitAdminUpdateByDonationId(String(donation._id));
      return 'SETTLEMENT';
    }

    if (
      donation.paymentExpiresAt &&
      now.getTime() > new Date(donation.paymentExpiresAt).getTime()
    ) {
      await this.donationModel.updateOne(
        { _id: donation._id },
        { $set: { status: 'EXPIRE', lastSyncedAt: now } },
      );
      await this.emitAdminUpdateByDonationId(String(donation._id));
      return 'EXPIRE';
    }

    await this.donationModel.updateOne(
      { _id: donation._id },
      { $set: { lastSyncedAt: now } },
    );
    return donation.status;
  }

  async confirmManualQrisSettlement(params: {
    donationId: string;
    merchantTransactionId: string;
    issuer?: string;
    note: string;
    actor: { id: string; roles: string[] };
    requestId: string;
  }): Promise<void> {
    if (!Types.ObjectId.isValid(params.donationId)) {
      throw new NotFoundException({
        code: 'TRANSACTION_NOT_FOUND',
        message: 'Transaksi tidak ditemukan',
      });
    }
    const donation = await this.donationModel.findById(params.donationId).lean();
    if (!donation) {
      throw new NotFoundException({
        code: 'TRANSACTION_NOT_FOUND',
        message: 'Transaksi tidak ditemukan',
      });
    }
    if (donation.paymentProvider !== 'SHOPEEPAY_GATEWAY') {
      throw new BadRequestException({
        code: 'NOT_QRIS_MERCHANT_ORDER',
        message: 'Konfirmasi mutasi manual hanya berlaku untuk pesanan QRIS Merchant',
      });
    }
    if (SETTLED_LIKE_STATUSES.has(donation.status)) {
      return;
    }

    const txId = params.merchantTransactionId.trim();
    const dup = await this.donationModel
      .findOne({ transactionId: txId, _id: { $ne: donation._id } })
      .select('_id orderId')
      .lean();
    if (dup) {
      throw new ConflictException({
        code: 'DUPLICATE_MERCHANT_TRANSACTION_ID',
        message: `ID transaksi merchant ${txId} sudah dipakai pada pesanan ${dup.orderId}`,
      });
    }

    await this.applySettlementTransaction({
      donation,
      transactionId: txId,
      method: 'qris',
      settledAt: new Date(),
      requestId: params.requestId,
    });

    await this.auditService.record({
      actorId: params.actor.id,
      actorType: 'STAFF',
      actorRoles: params.actor.roles,
      action: 'MANUAL_QRIS_SETTLEMENT_CONFIRMED',
      resourceType: 'donation',
      resourceId: String(donation._id),
      outcome: 'SUCCESS',
      reason: params.note,
      requestId: params.requestId,
      changes: {
        orderId: donation.orderId,
        merchantTransactionId: txId,
        issuer: params.issuer || 'QRIS',
      },
    });

    await this.outboxProcessor.processPending();
    await this.emitAdminUpdateByDonationId(String(donation._id));
  }

  private async applySettlementTransaction(params: {
    donation: Donation & { _id: Types.ObjectId };
    transactionId: string | null;
    method: string | null;
    settledAt: Date;
    requestId: string;
  }): Promise<void> {
    const { donation, transactionId, method, settledAt, requestId } = params;
    const creditSourceKey = `donation:${donation.orderId}:credit`;
    const now = new Date();
    const amountIdr =
      toBigIntSafe(donation.amountIdr) + toBigIntSafe(donation.uniqueCodeIdr);

    const [donor, campaignBefore] = await Promise.all([
      this.userModel.findById(donation.donorId).select('email displayName').lean(),
      this.campaignModel.findById(donation.campaignId).lean(),
    ]);

    await runInMongoTransaction(this.connection, async (session) => {
      const existingLedger = await this.ledgerModel
        .findOne({ sourceKey: creditSourceKey })
        .session(session ?? null)
        .lean();

      if (existingLedger) {
        // Idempoten: kredit sudah pernah dibukukan -> jangan tambah kredit ganda!
        // Pastikan status donasi tetap tuntas ke SETTLEMENT bila sebelumnya tertahan di PENDING.
        const repairFields: Record<string, unknown> = {
          lastSyncedAt: now,
          ...(method ? { method } : {}),
          ...(transactionId ? { transactionId } : {}),
        };
        if (
          donation.status === 'PENDING' ||
          donation.status === 'UNDER_REVIEW'
        ) {
          repairFields.status = 'SETTLEMENT';
          repairFields.settledAt = donation.settledAt || settledAt;
          repairFields.receiptNumber =
            donation.receiptNumber || makeReceiptNumber();
          repairFields.discrepancyFlag = false;
          repairFields.discrepancyReason = null;
        }
        await this.donationModel.updateOne(
          { _id: donation._id },
          { $set: repairFields },
          sessionOpt(session),
        );
        return;
      }

      // 1. Catat satu kredit unik di buku transaksi (ledger_entries)
      await this.ledgerModel.create(
        [
          {
            campaignId: donation.campaignId,
            sourceKey: creditSourceKey,
            entryType: 'CREDIT_DONATION',
            direction: 'CREDIT',
            amountIdr,
            refId: transactionId || donation.orderId,
          },
        ],
        sessionOpt(session),
      );

      // 2. Perbarui ringkasan raisedIdr kampanye & deteksi pembayaran sah yang terlambat (PRD 5.2 langkah 7)
      const campaignDoc = await this.campaignModel
        .findById(donation.campaignId)
        .session(session ?? null);

      let latePaymentFlag = false;
      if (campaignDoc) {
        const prevRaised = toBigIntSafe(campaignDoc.raisedIdr);
        const target = toBigIntSafe(campaignDoc.targetIdr);
        const deadlinePassed =
          campaignDoc.endsAt !== null &&
          new Date(campaignDoc.endsAt).getTime() < now.getTime();
        if (
          deadlinePassed ||
          (target > 0n && prevRaised >= target) ||
          campaignDoc.status !== 'ACTIVE'
        ) {
          latePaymentFlag = true;
        }
        campaignDoc.raisedIdr = prevRaised + amountIdr;
        await campaignDoc.save(sessionOpt(session));
      }

      // 3. Perbarui donasi -> SETTLEMENT + terbitkan satu nomor bukti donasi
      const receiptNumber = donation.receiptNumber || makeReceiptNumber();
      await this.donationModel.updateOne(
        { _id: donation._id },
        {
          $set: {
            status: 'SETTLEMENT',
            transactionId,
            method,
            settledAt,
            receiptNumber,
            lastSyncedAt: now,
            discrepancyFlag: false,
            discrepancyReason: null,
            latePaymentFlag,
          },
        },
        sessionOpt(session),
      );

      // 4. Tambah tugas outbox penerbitan bukti & notifikasi pascatransaksi
      if (donor) {
        try {
          await this.outboxModel.create(
            [
              {
                eventKey: `donation:${donation.orderId}:settled`,
                eventType: 'DONATION_NOTIFICATION',
                payload: {
                  userId: String(donation.donorId),
                  userEmail: donor.email,
                  type: 'DONATION_SETTLED',
                  title: `Bukti Donasi ${receiptNumber} Telah Terbit`,
                  message: `Pembayaran sebesar ${formatIdrDisplay(amountIdr)} untuk "${campaignBefore?.title || 'Kampanye'}" telah terkonfirmasi settlement. Bukti resmi siap diunduh di Riwayat Donasi.`,
                  campaignId: String(donation.campaignId),
                  donationId: String(donation._id),
                },
                status: 'PENDING',
                attempts: 0,
                nextRunAt: now,
              },
            ],
            sessionOpt(session),
          );
        } catch (err) {
          if ((err as { code?: number })?.code !== 11000) {
            throw err;
          }
        }
      }
    });

    await this.analytics.recordServerEvent({
      eventName: 'payment_settled',
      actorId: String(donation.donorId),
      entityId: donation.orderId,
      status: 'SETTLEMENT',
    });

    await this.auditService.record({
      actorId: null,
      actorType: 'SYSTEM',
      action: 'DONATION_SETTLED_CREDITED',
      resourceType: 'donation',
      resourceId: String(donation._id),
      outcome: 'SUCCESS',
      requestId,
      changes: {
        orderId: donation.orderId,
        transactionId,
        amountIdr: formatIdrDecimalString(amountIdr),
        sourceKey: creditSourceKey,
      },
    });
  }

  private async applyRefundOrReversal(params: {
    donation: Donation & { _id: Types.ObjectId };
    providerStatus: MidtransStatusResult;
    targetStatus: 'REFUND' | 'PARTIAL_REFUND' | 'REVERSAL';
    transactionId: string | null;
    method: string | null;
    requestId: string;
  }): Promise<void> {
    const {
      donation,
      providerStatus,
      targetStatus,
      transactionId,
      method,
      requestId,
    } = params;
    const now = new Date();
    const amountIdr = toBigIntSafe(donation.amountIdr);
    const prevRefunded = toBigIntSafe(donation.refundedIdr);

    // Hitung nilai kumulatif refund terkonfirmasi dari penyedia
    let cumulativeRefundIdr: bigint;
    if (providerStatus.refund_amount) {
      const parsed = parseMidtransAmountToIdr(providerStatus.refund_amount);
      cumulativeRefundIdr = parsed !== null ? parsed : amountIdr;
    } else if (providerStatus.refunds && providerStatus.refunds.length > 0) {
      cumulativeRefundIdr = providerStatus.refunds.reduce((acc, item) => {
        const val = parseMidtransAmountToIdr(item.refund_amount) ?? 0n;
        return acc + val;
      }, 0n);
    } else {
      cumulativeRefundIdr = amountIdr;
    }

    if (cumulativeRefundIdr > amountIdr) {
      cumulativeRefundIdr = amountIdr;
    }

    const delta =
      cumulativeRefundIdr > prevRefunded
        ? cumulativeRefundIdr - prevRefunded
        : 0n;

    const latestRefundRef =
      providerStatus.refunds?.[providerStatus.refunds.length - 1]?.refund_key ||
      String(
        providerStatus.refunds?.[providerStatus.refunds.length - 1]
          ?.refund_chargeback_id || `cum-${cumulativeRefundIdr.toString(10)}`,
      );
    const refundSourceKey = `donation:${donation.orderId}:refund:${latestRefundRef}`;

    const donor = await this.userModel
      .findById(donation.donorId)
      .select('email')
      .lean();

    await runInMongoTransaction(this.connection, async (session) => {
      const hasCredit = await this.ledgerModel
        .exists({ sourceKey: `donation:${donation.orderId}:credit` })
        .session(session ?? null);
      const alreadyRecorded = await this.ledgerModel
        .exists({ sourceKey: refundSourceKey })
        .session(session ?? null);

      if (hasCredit && delta > 0n && !alreadyRecorded) {
        await this.ledgerModel.create(
          [
            {
              campaignId: donation.campaignId,
              sourceKey: refundSourceKey,
              entryType: 'DEBIT_REFUND',
              direction: 'DEBIT',
              amountIdr: delta,
              refId: latestRefundRef,
            },
          ],
          sessionOpt(session),
        );

        const campaignDoc = await this.campaignModel
          .findById(donation.campaignId)
          .session(session ?? null);
        if (campaignDoc) {
          const currentRaised = toBigIntSafe(campaignDoc.raisedIdr);
          campaignDoc.raisedIdr =
            currentRaised > delta ? currentRaised - delta : 0n;
          await campaignDoc.save(sessionOpt(session));
        }

        const reason =
          providerStatus.refunds?.[providerStatus.refunds.length - 1]
            ?.reason ||
          `Koreksi ${targetStatus} terkonfirmasi penyedia pembayaran`;

        await this.donationModel.updateOne(
          { _id: donation._id },
          {
            $set: {
              status: targetStatus,
              refundedIdr: cumulativeRefundIdr,
              method,
              ...(transactionId ? { transactionId } : {}),
              lastSyncedAt: now,
            },
            $push: {
              corrections: {
                type: targetStatus,
                amountIdr: delta,
                reason,
                refId: latestRefundRef,
                recordedAt: now,
              },
            },
          },
          sessionOpt(session),
        );

        if (donor) {
          await this.outboxModel.create(
            [
              {
                eventKey: `donation:${donation.orderId}:refund-notif:${latestRefundRef}`,
                eventType: 'DONATION_NOTIFICATION',
                payload: {
                  userId: String(donation.donorId),
                  userEmail: donor.email,
                  type: 'DONATION_REFUNDED',
                  title: `Catatan Koreksi / Pengembalian Dana (${donation.orderId})`,
                  message: `Terdapat koreksi ${targetStatus} sebesar ${formatIdrDisplay(delta)} pada transaksi ${donation.orderId}. Catatan koreksi telah ditambahkan pada bukti donasi Anda.`,
                  campaignId: String(donation.campaignId),
                  donationId: String(donation._id),
                },
                status: 'PENDING',
                attempts: 0,
                nextRunAt: now,
              },
            ],
            sessionOpt(session),
          );
        }
      } else {
        await this.donationModel.updateOne(
          { _id: donation._id },
          { $set: { lastSyncedAt: now } },
          sessionOpt(session),
        );
      }
    });

    await this.checkAndFreezeDeficitAfterRefund(
      donation.campaignId,
      donation.orderId,
      requestId,
    );

    await this.auditService.record({
      actorId: null,
      actorType: 'SYSTEM',
      action: `DONATION_${targetStatus}_RECORDED`,
      resourceType: 'donation',
      resourceId: String(donation._id),
      outcome: 'SUCCESS',
      requestId,
      changes: {
        orderId: donation.orderId,
        deltaIdr: formatIdrDecimalString(delta),
        cumulativeRefundIdr: formatIdrDecimalString(cumulativeRefundIdr),
      },
    });
  }

  private async applySettlementDeniedReversal(params: {
    donation: Donation & { _id: Types.ObjectId };
    transactionId: string | null;
    method: string | null;
    requestId: string;
  }): Promise<void> {
    const { donation, transactionId, method, requestId } = params;
    const now = new Date();
    const amountIdr = toBigIntSafe(donation.amountIdr);
    const prevRefunded = toBigIntSafe(donation.refundedIdr);
    const remaining = amountIdr > prevRefunded ? amountIdr - prevRefunded : 0n;
    const reversalSourceKey = `donation:${donation.orderId}:reversal:settlement-deny`;

    await runInMongoTransaction(this.connection, async (session) => {
      const alreadyReversed = await this.ledgerModel
        .exists({ sourceKey: reversalSourceKey })
        .session(session ?? null);
      if (!alreadyReversed && remaining > 0n) {
        await this.ledgerModel.create(
          [
            {
              campaignId: donation.campaignId,
              sourceKey: reversalSourceKey,
              entryType: 'DEBIT_REFUND',
              direction: 'DEBIT',
              amountIdr: remaining,
              refId: transactionId || donation.orderId,
            },
          ],
          sessionOpt(session),
        );

        const campaignDoc = await this.campaignModel
          .findById(donation.campaignId)
          .session(session ?? null);
        if (campaignDoc) {
          const currentRaised = toBigIntSafe(campaignDoc.raisedIdr);
          campaignDoc.raisedIdr =
            currentRaised > remaining ? currentRaised - remaining : 0n;
          await campaignDoc.save(sessionOpt(session));
        }

        await this.donationModel.updateOne(
          { _id: donation._id },
          {
            $set: {
              status: 'REVERSAL',
              refundedIdr: amountIdr,
              payoutHoldFlag: true,
              discrepancyFlag: true,
              discrepancyReason:
                'Settlement berubah menjadi deny di penyedia; pencairan ditahan dan pembalikan dicatat tanpa menghapus kredit awal',
              method,
              lastSyncedAt: now,
            },
            $push: {
              corrections: {
                type: 'SETTLEMENT_DENIED',
                amountIdr: remaining,
                reason: 'Pembalikan otomatis karena settlement berubah menjadi deny',
                refId: transactionId || donation.orderId,
                recordedAt: now,
              },
            },
          },
          sessionOpt(session),
        );
      }
    });

    await this.checkAndFreezeDeficitAfterRefund(
      donation.campaignId,
      donation.orderId,
      requestId,
    );

    await this.auditService.record({
      actorId: null,
      actorType: 'SYSTEM',
      action: 'DONATION_SETTLEMENT_DENIED_HOLD',
      resourceType: 'donation',
      resourceId: String(donation._id),
      outcome: 'SUCCESS',
      reason: 'Settlement berubah menjadi deny; pencairan ditahan untuk Keuangan',
      requestId,
    });
  }

  private async checkAndFreezeDeficitAfterRefund(
    campaignId: Types.ObjectId,
    orderId: string,
    requestId: string,
  ): Promise<void> {
    const bal = await computeCampaignBalanceFromDb({
      campaignId,
      donationModel: this.donationModel,
      ledgerModel: this.ledgerModel,
      reportModel: this.reportModel,
    });

    if (
      bal.completedPayoutsIdr > 0n &&
      (bal.availableBalanceIdr < 0n ||
        bal.collectedPrincipalIdr - bal.refundsIdr - bal.actualFeesIdr <
          bal.completedPayoutsIdr)
    ) {
      const reason = `Defisit saldo terdeteksi pasca-koreksi pada ${orderId} (saldo tersedia: ${formatIdrDisplay(bal.availableBalanceIdr)}). Pembayaran berikutnya dibekukan dan kasus pemulihan dibuka.`;
      await this.campaignModel.updateOne(
        { _id: campaignId },
        {
          $set: {
            payoutFrozen: true,
            payoutFreezeReason: reason,
          },
        },
      );

      const caseId = `REC-${new Date().getUTCFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      await this.reportModel
        .updateOne(
          {
            campaignId,
            type: 'ABUSE_REPORT',
            reasonCategory: 'PENYALAHGUNAAN_DANA',
            status: { $in: ['SUBMITTED', 'UNDER_REVIEW'] },
          },
          {
            $setOnInsert: {
              campaignId,
              type: 'ABUSE_REPORT',
              caseId,
              reasonCategory: 'PENYALAHGUNAAN_DANA',
              summary: `[KASUS PEMULIHAN DEFISIT] ${reason}`,
              status: 'UNDER_REVIEW',
              publicApproved: false,
            },
          },
          { upsert: true },
        )
        .catch(() => undefined);

      await this.auditService.record({
        actorId: null,
        actorType: 'SYSTEM',
        action: 'CAMPAIGN_PAYOUT_FROZEN_DEFICIT',
        resourceType: 'campaign',
        resourceId: String(campaignId),
        outcome: 'SUCCESS',
        reason,
        requestId,
      });
    }
  }

  private async flagDiscrepancy(
    donation: Donation & { _id: Types.ObjectId },
    reason: string,
    providerStatus: MidtransStatusResult,
    requestId: string,
  ): Promise<void> {
    const now = new Date();
    const keepSettledStatus = SETTLED_LIKE_STATUSES.has(donation.status);

    await this.donationModel.updateOne(
      { _id: donation._id },
      {
        $set: {
          status: keepSettledStatus ? donation.status : 'UNDER_REVIEW',
          discrepancyFlag: true,
          discrepancyReason: reason,
          payoutHoldFlag: keepSettledStatus ? true : donation.payoutHoldFlag,
          lastSyncedAt: now,
        },
      },
    );

    const donor = await this.userModel
      .findById(donation.donorId)
      .select('email')
      .lean();
    if (donor && !keepSettledStatus) {
      await this.outboxModel
        .updateOne(
          { eventKey: `donation:${donation.orderId}:under-review` },
          {
            $setOnInsert: {
              eventKey: `donation:${donation.orderId}:under-review`,
              eventType: 'DONATION_NOTIFICATION',
              payload: {
                userId: String(donation.donorId),
                userEmail: donor.email,
                type: 'DONATION_UNDER_REVIEW',
                title: `Pembayaran ${donation.orderId} Sedang Diperiksa`,
                message: `Kami menemukan ketidaksesuaian status/nominal dari penyedia pembayaran untuk ${donation.orderId}. Tim Keuangan sedang memeriksanya.`,
                campaignId: String(donation.campaignId),
                donationId: String(donation._id),
              },
              status: 'PENDING',
              attempts: 0,
              nextRunAt: now,
            },
          },
          { upsert: true },
        )
        .catch(() => undefined);
      await this.outboxProcessor.processPending();
    }

    await this.auditService.record({
      actorId: null,
      actorType: 'SYSTEM',
      action: 'PAYMENT_DISCREPANCY_DETECTED',
      resourceType: 'donation',
      resourceId: String(donation._id),
      outcome: 'DENIED',
      reason,
      requestId,
      changes: {
        orderId: donation.orderId,
        expectedGrossIdr: formatIdrDecimalString(toBigIntSafe(donation.grossIdr)),
        providerGrossAmount: providerStatus.gross_amount,
        providerStatus: providerStatus.transaction_status,
      },
    });

    await this.emitAdminUpdateByDonationId(String(donation._id));
  }

  /**
   * Simulator Snap Sandbox khusus mode mock (dev/uji tanpa kredensial Midtrans).
   * Mengirim webhook bertanda tangan SHA-512 asli melalui pipeline handleMidtransWebhook.
   */
  async simulateMockPayment(params: {
    donationId: string;
    donorId: string;
    input: SimulateMockPaymentInput;
    requestId: string;
  }): Promise<DonationDetailDto> {
    if (
      this.config.midtransDriver !== 'mock' ||
      this.config.nodeEnv === 'production'
    ) {
      throw new NotFoundException({
        code: 'MOCK_SIMULATOR_DISABLED',
        message: 'Simulator sandbox lokal hanya tersedia pada mode MIDTRANS_DRIVER=mock',
      });
    }

    const existing = await this.getDonorDonationById(
      params.donationId,
      params.donorId,
    );
    const grossStr =
      params.input.outcome === 'amount_mismatch'
        ? `${(parseIdrDecimalString(existing.grossIdr) + 5000n).toString(10)}.00`
        : `${existing.grossIdr}.00`;

    const txStatus =
      params.input.outcome === 'amount_mismatch'
        ? 'settlement'
        : params.input.outcome;
    const statusCode =
      txStatus === 'settlement' ||
      txStatus === 'refund' ||
      txStatus === 'partial_refund'
        ? '200'
        : txStatus === 'pending'
          ? '201'
          : '202';
    const transactionId =
      existing.transactionId ||
      `mock-tx-${crypto.randomBytes(6).toString('hex')}`;
    const nowIso = new Date().toISOString();

    const mockProviderPayload: MidtransStatusResult = {
      order_id: existing.orderId,
      transaction_id: transactionId,
      status_code: statusCode,
      transaction_status: txStatus,
      fraud_status: 'accept',
      payment_type: params.input.method,
      gross_amount: grossStr,
      currency: 'IDR',
      settlement_time: txStatus === 'settlement' ? nowIso : undefined,
      refund_amount:
        txStatus === 'partial_refund' && params.input.refundAmountIdr
          ? `${params.input.refundAmountIdr}.00`
          : txStatus === 'refund'
            ? `${existing.amountIdr}.00`
            : undefined,
    };

    this.midtransService.setMockStatus(existing.orderId, mockProviderPayload);

    const signatureKey = computeMidtransSignatureKey({
      orderId: existing.orderId,
      statusCode,
      grossAmount: grossStr,
      serverKey: this.midtransService.serverKey,
    });

    await this.handleMidtransWebhook(
      {
        ...mockProviderPayload,
        signature_key: signatureKey,
      },
      params.requestId,
    );

    return this.getDonorDonationById(params.donationId, params.donorId);
  }

  async emitAdminUpdateByDonationId(donationId: string): Promise<void> {
    if (!Types.ObjectId.isValid(donationId)) return;
    const doc = await this.donationModel.findById(donationId).lean();
    if (!doc) return;
    const [campaign, donor] = await Promise.all([
      this.campaignModel.findById(doc.campaignId).select('title').lean(),
      this.userModel.findById(doc.donorId).select('displayName email').lean(),
    ]);
    const dto = this.toAdminTransactionItemDto(doc, campaign, donor);
    this.transactionEvents.emitTransactionUpdate(dto);
  }

  toAdminTransactionItemDto(
    doc: Donation & { _id: Types.ObjectId },
    campaign?: { title?: string } | null,
    donor?: { displayName?: string; email?: string } | null,
  ): AdminTransactionItemDto {
    return {
      id: String(doc._id),
      orderId: doc.orderId,
      transactionId: doc.transactionId ?? null,
      paymentProvider: doc.paymentProvider || 'MIDTRANS',
      campaignId: String(doc.campaignId),
      campaignTitle: campaign?.title || 'Kampanye',
      donorId: String(doc.donorId),
      donorDisplayName: donor?.displayName || 'Donatur',
      donorEmail: donor?.email || '-',
      anonymous: Boolean(doc.anonymous),
      amountIdr: formatIdrDecimalString(toBigIntSafe(doc.amountIdr)),
      feeIdr: formatIdrDecimalString(toBigIntSafe(doc.feeIdr)),
      grossIdr: formatIdrDecimalString(toBigIntSafe(doc.grossIdr)),
      refundedIdr: formatIdrDecimalString(toBigIntSafe(doc.refundedIdr)),
      method: doc.method ?? null,
      status: doc.status,
      settledAt: doc.settledAt ? new Date(doc.settledAt).toISOString() : null,
      lastSyncedAt: doc.lastSyncedAt
        ? new Date(doc.lastSyncedAt).toISOString()
        : null,
      discrepancyFlag: Boolean(doc.discrepancyFlag),
      discrepancyReason: doc.discrepancyReason ?? null,
      discrepancyResolvedAt: doc.discrepancyResolvedAt
        ? new Date(doc.discrepancyResolvedAt).toISOString()
        : null,
      discrepancyResolutionNote: doc.discrepancyResolutionNote ?? null,
      payoutHoldFlag: Boolean(doc.payoutHoldFlag),
      latePaymentFlag: Boolean(doc.latePaymentFlag),
      corrections: (doc.corrections || []).map((c) => ({
        type: c.type,
        amountIdr: formatIdrDecimalString(toBigIntSafe(c.amountIdr)),
        reason: c.reason,
        refId: c.refId ?? null,
        recordedAt: new Date(c.recordedAt).toISOString(),
      })),
      createdAt: new Date(doc.createdAt).toISOString(),
      updatedAt: new Date(doc.updatedAt).toISOString(),
    };
  }

  private toDonationDetailDto(
    doc: Donation & { _id: Types.ObjectId },
    campaign?: { slug?: string; title?: string },
  ): DonationDetailDto {
    const amount = toBigIntSafe(doc.amountIdr);
    const uniqueCode = toBigIntSafe(doc.uniqueCodeIdr);
    const totalPrincipal = amount + uniqueCode;
    const refunded = toBigIntSafe(doc.refundedIdr);
    const netPrincipal =
      totalPrincipal > refunded ? totalPrincipal - refunded : 0n;
    const sessionStillValid =
      doc.status === 'PENDING' &&
      doc.paymentExpiresAt !== null &&
      new Date(doc.paymentExpiresAt).getTime() > Date.now();

    return {
      id: String(doc._id),
      orderId: doc.orderId,
      transactionId: doc.transactionId ?? null,
      paymentProvider: doc.paymentProvider || 'MIDTRANS',
      campaignId: String(doc.campaignId),
      campaignSlug: campaign?.slug ?? null,
      campaignTitle: campaign?.title || 'Kampanye Smart Sedekah',
      amountIdr: formatIdrDecimalString(amount),
      feeIdr: formatIdrDecimalString(toBigIntSafe(doc.feeIdr)),
      uniqueCodeIdr: formatIdrDecimalString(uniqueCode),
      grossIdr: formatIdrDecimalString(toBigIntSafe(doc.grossIdr)),
      refundedIdr: formatIdrDecimalString(refunded),
      netPrincipalIdr: formatIdrDecimalString(netPrincipal),
      anonymous: Boolean(doc.anonymous),
      message: doc.message ?? null,
      method: doc.method ?? null,
      status: doc.status,
      checkoutUrl: sessionStillValid ? (doc.checkoutUrl ?? null) : null,
      snapToken: sessionStillValid ? (doc.snapToken ?? null) : null,
      qrisPayload: sessionStillValid ? (doc.qrisPayload ?? null) : null,
      qrisDataUrl: sessionStillValid ? (doc.qrisDataUrl ?? null) : null,
      qrisImageUrl: sessionStillValid ? (doc.qrisImageUrl ?? null) : null,
      paymentExpiresAt: doc.paymentExpiresAt
        ? new Date(doc.paymentExpiresAt).toISOString()
        : null,
      receiptNumber: doc.receiptNumber ?? null,
      receiptAvailable: Boolean(doc.receiptNumber && doc.settledAt),
      settledAt: doc.settledAt ? new Date(doc.settledAt).toISOString() : null,
      lastSyncedAt: doc.lastSyncedAt
        ? new Date(doc.lastSyncedAt).toISOString()
        : null,
      discrepancyFlag: Boolean(doc.discrepancyFlag),
      discrepancyReason: doc.discrepancyReason ?? null,
      latePaymentFlag: Boolean(doc.latePaymentFlag),
      corrections: (doc.corrections || []).map((c) => ({
        type: c.type,
        amountIdr: formatIdrDecimalString(toBigIntSafe(c.amountIdr)),
        reason: c.reason,
        refId: c.refId ?? null,
        recordedAt: new Date(c.recordedAt).toISOString(),
      })),
      createdAt: new Date(doc.createdAt).toISOString(),
      updatedAt: new Date(doc.updatedAt).toISOString(),
    };
  }
}
