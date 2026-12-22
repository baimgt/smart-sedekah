import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model, Types } from 'mongoose';
import {
  formatIdrDecimalString,
  type AdminTransactionItemDto,
  type ConfirmManualQrisInput,
  type LedgerEntryDto,
  type PaginatedResponseDto,
  type ResolveDiscrepancyInput,
} from '@smart-sedekah/shared';
import { AuditService } from '../audit/audit.service';
import {
  Campaign,
  CampaignDocument,
  Donation,
  DonationDocument,
  LedgerEntry,
  LedgerEntryDocument,
  User,
  UserDocument,
} from '../database/schemas';
import { DonationsService } from '../donations/donations.service';
import { toBigIntSafe } from '../payments/midtrans.util';

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

@Injectable()
export class AdminTransactionsService {
  constructor(
    @InjectModel(Donation.name)
    private readonly donationModel: Model<DonationDocument>,
    @InjectModel(Campaign.name)
    private readonly campaignModel: Model<CampaignDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(LedgerEntry.name)
    private readonly ledgerModel: Model<LedgerEntryDocument>,
    private readonly donationsService: DonationsService,
    private readonly auditService: AuditService,
  ) {}

  async listTransactions(params: {
    q?: string;
    status?: string;
    method?: string;
    discrepancyOnly?: boolean;
    campaignId?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResponseDto<AdminTransactionItemDto>> {
    const filter: FilterQuery<DonationDocument> = {};

    if (params.status && params.status.trim()) {
      filter.status = params.status.trim().toUpperCase();
    }
    if (params.method && params.method.trim()) {
      filter.method = params.method.trim().toLowerCase();
    }
    if (params.discrepancyOnly) {
      filter.discrepancyFlag = true;
    }
    if (params.campaignId && Types.ObjectId.isValid(params.campaignId)) {
      filter.campaignId = new Types.ObjectId(params.campaignId);
    }
    if (params.q && params.q.trim()) {
      const q = params.q.trim();
      const rx = new RegExp(escapeRegex(q), 'i');
      const clauses: FilterQuery<DonationDocument>[] = [
        { orderId: rx },
        { transactionId: rx },
        { receiptNumber: rx },
      ];
      if (Types.ObjectId.isValid(q)) {
        clauses.push({ _id: new Types.ObjectId(q) });
      }
      filter.$or = clauses;
    }

    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(100, Math.max(1, params.limit ?? 25));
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
    const donorIds = docs.map((d) => d.donorId);

    const [campaigns, donors] = await Promise.all([
      campaignIds.length > 0
        ? this.campaignModel
            .find({ _id: { $in: campaignIds } })
            .select('_id title')
            .lean()
        : Promise.resolve([]),
      donorIds.length > 0
        ? this.userModel
            .find({ _id: { $in: donorIds } })
            .select('_id displayName email')
            .lean()
        : Promise.resolve([]),
    ]);

    const campaignMap = new Map(campaigns.map((c) => [String(c._id), c]));
    const donorMap = new Map(donors.map((u) => [String(u._id), u]));

    return {
      items: docs.map((d) =>
        this.donationsService.toAdminTransactionItemDto(
          d,
          campaignMap.get(String(d.campaignId)),
          donorMap.get(String(d.donorId)),
        ),
      ),
      total,
      page,
      limit,
    };
  }

  async getTransactionById(id: string): Promise<AdminTransactionItemDto> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException({
        code: 'TRANSACTION_NOT_FOUND',
        message: 'Transaksi tidak ditemukan',
      });
    }
    const doc = await this.donationModel.findById(id).lean();
    if (!doc) {
      throw new NotFoundException({
        code: 'TRANSACTION_NOT_FOUND',
        message: 'Transaksi tidak ditemukan',
      });
    }
    const [campaign, donor] = await Promise.all([
      this.campaignModel.findById(doc.campaignId).select('title').lean(),
      this.userModel.findById(doc.donorId).select('displayName email').lean(),
    ]);
    return this.donationsService.toAdminTransactionItemDto(doc, campaign, donor);
  }

  async recheckTransaction(
    id: string,
    actor: { id: string; roles: string[] },
    requestId: string,
  ): Promise<AdminTransactionItemDto> {
    const existing = await this.getTransactionById(id);
    const syncedStatus =
      await this.donationsService.reconcileOrderFromProvider(
        existing.orderId,
        'ADMIN_RECHECK',
        requestId,
      );

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'TRANSACTION_RECHECK',
      resourceType: 'donation',
      resourceId: id,
      outcome: 'SUCCESS',
      requestId,
      changes: {
        orderId: existing.orderId,
        previousStatus: existing.status,
        syncedStatus,
      },
    });

    return this.getTransactionById(id);
  }

  async resolveDiscrepancy(
    id: string,
    input: ResolveDiscrepancyInput,
    actor: { id: string; roles: string[] },
    requestId: string,
  ): Promise<AdminTransactionItemDto> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException({
        code: 'TRANSACTION_NOT_FOUND',
        message: 'Transaksi tidak ditemukan',
      });
    }

    const doc = await this.donationModel.findById(id);
    if (!doc) {
      throw new NotFoundException({
        code: 'TRANSACTION_NOT_FOUND',
        message: 'Transaksi tidak ditemukan',
      });
    }
    if (!doc.discrepancyFlag) {
      throw new BadRequestException({
        code: 'NO_ACTIVE_DISCREPANCY',
        message: 'Transaksi ini tidak memiliki kasus selisih aktif',
      });
    }

    const now = new Date();
    doc.discrepancyResolutionNote = input.resolutionNote;
    doc.discrepancyResolvedBy = new Types.ObjectId(actor.id);
    if (input.action === 'MARK_RESOLVED_NO_CREDIT') {
      doc.discrepancyFlag = false;
      doc.discrepancyResolvedAt = now;
    }
    await doc.save();

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'TRANSACTION_DISCREPANCY_UPDATED',
      resourceType: 'donation',
      resourceId: id,
      outcome: 'SUCCESS',
      reason: input.resolutionNote,
      requestId,
      changes: {
        orderId: doc.orderId,
        action: input.action,
      },
    });

    await this.donationsService.emitAdminUpdateByDonationId(id);
    return this.getTransactionById(id);
  }

  async confirmManualQris(
    id: string,
    input: ConfirmManualQrisInput,
    actor: { id: string; roles: string[] },
    requestId: string,
  ): Promise<AdminTransactionItemDto> {
    await this.donationsService.confirmManualQrisSettlement({
      donationId: id,
      merchantTransactionId: input.merchantTransactionId,
      issuer: input.issuer,
      note: input.note,
      actor,
      requestId,
    });
    return this.getTransactionById(id);
  }

  async listLedgerEntries(params: {
    campaignId?: string;
    q?: string;
    page?: number;
    limit?: number;
  }): Promise<PaginatedResponseDto<LedgerEntryDto>> {
    const filter: FilterQuery<LedgerEntryDocument> = {};
    if (params.campaignId && Types.ObjectId.isValid(params.campaignId)) {
      filter.campaignId = new Types.ObjectId(params.campaignId);
    }
    if (params.q && params.q.trim()) {
      const rx = new RegExp(escapeRegex(params.q.trim()), 'i');
      filter.$or = [{ sourceKey: rx }, { refId: rx }];
    }

    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(100, Math.max(1, params.limit ?? 30));
    const skip = (page - 1) * limit;

    const [docs, total] = await Promise.all([
      this.ledgerModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      this.ledgerModel.countDocuments(filter),
    ]);

    return {
      items: docs.map((entry) => ({
        id: String(entry._id),
        campaignId: String(entry.campaignId),
        sourceKey: entry.sourceKey,
        entryType: entry.entryType,
        direction: entry.direction,
        amountIdr: formatIdrDecimalString(toBigIntSafe(entry.amountIdr)),
        refId: entry.refId ?? null,
        createdAt: new Date(entry.createdAt).toISOString(),
      })),
      total,
      page,
      limit,
    };
  }
}
