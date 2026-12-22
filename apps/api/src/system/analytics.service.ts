import { Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import * as crypto from 'node:crypto';
import { Model } from 'mongoose';
import type {
  AnalyticsEventName,
  AnalyticsKpiReportDto,
  AnalyticsPlatform,
  KpiMetricDto,
  RecordClientAnalyticsInput,
} from '@smart-sedekah/shared';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import {
  AnalyticsEvent,
  AnalyticsEventDocument,
  Campaign,
  CampaignDocument,
  Donation,
  DonationDocument,
  LedgerEntry,
  LedgerEntryDocument,
  Payout,
  PayoutDocument,
  Report,
  ReportDocument,
  VerificationLog,
  VerificationLogDocument,
} from '../database/schemas';

@Injectable()
export class AnalyticsService {
  constructor(
    @InjectModel(AnalyticsEvent.name)
    private readonly analyticsModel: Model<AnalyticsEventDocument>,
    @InjectModel(Donation.name)
    private readonly donationModel: Model<DonationDocument>,
    @InjectModel(Campaign.name)
    private readonly campaignModel: Model<CampaignDocument>,
    @InjectModel(VerificationLog.name)
    private readonly verificationLogModel: Model<VerificationLogDocument>,
    @InjectModel(LedgerEntry.name)
    private readonly ledgerModel: Model<LedgerEntryDocument>,
    @InjectModel(Payout.name)
    private readonly payoutModel: Model<PayoutDocument>,
    @InjectModel(Report.name)
    private readonly reportModel: Model<ReportDocument>,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private hashPseudoActor(rawId: string): string {
    return crypto
      .createHmac('sha256', this.config.csrfSecret)
      .update(rawId)
      .digest('hex')
      .slice(0, 24);
  }

  async recordClientEvent(params: {
    input: RecordClientAnalyticsInput;
    userId?: string | null;
  }): Promise<{ recorded: true }> {
    const rawActor = params.userId || params.input.sessionPseudoId || 'anon';
    await this.analyticsModel.create({
      eventName: params.input.eventName,
      platform: params.input.platform,
      source: 'client',
      actorPseudoHash: this.hashPseudoActor(rawActor),
      entityId: params.input.entityId,
      status: params.input.status || null,
      occurredAt: new Date(),
    });
    return { recorded: true };
  }

  async recordServerEvent(params: {
    eventName: AnalyticsEventName;
    actorId?: string | null;
    entityId: string;
    status?: string | null;
    platform?: AnalyticsPlatform;
  }): Promise<void> {
    try {
      await this.analyticsModel.create({
        eventName: params.eventName,
        platform: params.platform || 'api',
        source: 'server',
        actorPseudoHash: this.hashPseudoActor(params.actorId || 'system'),
        entityId: params.entityId,
        status: params.status || null,
        occurredAt: new Date(),
      });
    } catch {
      // Analitik non-fatal agar tidak pernah menggagalkan transaksi utama
    }
  }

  /**
   * Menghitung 6 KPI PRD Bagian 8 dari data aktual beserta ukuran sampel dan rincian kanal.
   */
  async computeKpiReport(): Promise<AnalyticsKpiReportDto> {
    const now = Date.now();
    const cutoff24h = new Date(now - 24 * 3600_000);

    const [
      platformAgg,
      eligibleDonations,
      donateStartEvents,
      checkoutOpenEvents,
      campaigns,
      decisionLogs,
      dupLedgerAgg,
      unapprovedPayouts,
      unresolvedDiscrepancies,
      eligiblePayouts,
      approvedUsageReports,
    ] = await Promise.all([
      this.analyticsModel.aggregate<{ _id: AnalyticsPlatform; count: number }>([
        { $group: { _id: '$platform', count: { $sum: 1 } } },
      ]),
      this.donationModel
        .find({ createdAt: { $lte: cutoff24h } })
        .select('status settledAt createdAt')
        .lean(),
      this.analyticsModel
        .find({ eventName: 'donate_start' })
        .select('actorPseudoHash entityId occurredAt')
        .sort({ occurredAt: 1 })
        .limit(500)
        .lean(),
      this.analyticsModel
        .find({ eventName: 'checkout_open' })
        .select('actorPseudoHash entityId occurredAt')
        .sort({ occurredAt: 1 })
        .limit(500)
        .lean(),
      this.campaignModel
        .find({ status: { $ne: 'DRAFT' } })
        .select('_id submittedAt')
        .lean(),
      this.verificationLogModel
        .find({
          action: {
            $in: [
              'ADMIN_DECISION_APPROVE',
              'ADMIN_DECISION_NEEDS_REVISION',
              'ADMIN_DECISION_REJECT',
            ],
          },
          version: 1,
        })
        .select('campaignId action createdAt')
        .sort({ createdAt: 1 })
        .lean(),
      this.ledgerModel.aggregate<{ _id: string; count: number }>([
        { $group: { _id: '$sourceKey', count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
      ]),
      this.payoutModel.countDocuments({
        status: 'PAID',
        approvedByStaffId: null,
      }),
      this.donationModel.countDocuments({ discrepancyFlag: true }),
      this.payoutModel
        .find({ status: 'PAID', reconciledAt: { $lte: cutoff24h } })
        .select('campaignId reconciledAt')
        .lean(),
      this.reportModel
        .find({
          type: 'USAGE_REPORT',
          publicApproved: true,
          status: 'APPROVED',
        })
        .select('campaignId reviewedAt')
        .lean(),
    ]);

    // 1. Konversi donasi (>= 75%)
    const convDenom = eligibleDonations.length;
    const convNum = eligibleDonations.filter(
      (d) =>
        d.settledAt !== null &&
        new Date(d.settledAt).getTime() - new Date(d.createdAt).getTime() <=
          24 * 3600_000,
    ).length;

    // 2. Kecepatan checkout (median <= 60 detik)
    const startMap = new Map<string, number>();
    for (const ev of donateStartEvents) {
      const k = `${ev.actorPseudoHash}:${ev.entityId}`;
      if (!startMap.has(k)) {
        startMap.set(k, new Date(ev.occurredAt).getTime());
      }
    }
    const checkoutDurationsSec: number[] = [];
    for (const ev of checkoutOpenEvents) {
      const k = `${ev.actorPseudoHash}:${ev.entityId}`;
      const startMs = startMap.get(k);
      if (startMs) {
        const diffSec = (new Date(ev.occurredAt).getTime() - startMs) / 1000;
        if (diffSec >= 0 && diffSec <= 3600) {
          checkoutDurationsSec.push(Number(diffSec.toFixed(1)));
        }
      }
    }
    checkoutDurationsSec.sort((a, b) => a - b);
    const medianCheckoutSec =
      checkoutDurationsSec.length > 0
        ? checkoutDurationsSec[Math.floor(checkoutDurationsSec.length / 2)]
        : null;

    // 3. Kelengkapan awal (>= 80%) & 4. Waktu respons (<= 48 jam, >= 90%)
    const firstDecisionByCamp = new Map<
      string,
      { action: string; createdAt: Date }
    >();
    for (const log of decisionLogs) {
      const key = String(log.campaignId);
      if (!firstDecisionByCamp.has(key)) {
        firstDecisionByCamp.set(key, {
          action: log.action,
          createdAt: new Date(log.createdAt),
        });
      }
    }

    const firstTimeReviewed = firstDecisionByCamp.size;
    const firstTimeApprovedWithoutRevision = Array.from(
      firstDecisionByCamp.values(),
    ).filter((d) => d.action === 'ADMIN_DECISION_APPROVE').length;

    const twoBusinessDaysMs = 48 * 3600_000;
    let slaDenom = 0;
    let slaNum = 0;
    for (const camp of campaigns) {
      if (!camp.submittedAt) continue;
      const submittedMs = new Date(camp.submittedAt).getTime();
      const firstDec = firstDecisionByCamp.get(String(camp._id));
      if (firstDec) {
        slaDenom += 1;
        if (firstDec.createdAt.getTime() - submittedMs <= twoBusinessDaysMs) {
          slaNum += 1;
        }
      } else if (now - submittedMs >= twoBusinessDaysMs) {
        slaDenom += 1;
      }
    }

    // 5. Akurasi dana (0 kasus)
    const fundAnomalies =
      dupLedgerAgg.length + unapprovedPayouts + unresolvedDiscrepancies;

    // 6. Transparansi (>= 95%)
    const transDenom = eligiblePayouts.length;
    const transNum = eligiblePayouts.filter((p) => {
      if (!p.reconciledAt) return false;
      const recMs = new Date(p.reconciledAt).getTime();
      return approvedUsageReports.some(
        (r) =>
          String(r.campaignId) === String(p.campaignId) &&
          r.reviewedAt !== null &&
          new Date(r.reviewedAt).getTime() >= recMs &&
          new Date(r.reviewedAt).getTime() - recMs <= 24 * 3600_000,
      );
    }).length;

    const pct = (num: number, denom: number): number | null =>
      denom > 0 ? Number(((num / denom) * 100).toFixed(1)) : null;

    const kpis: KpiMetricDto[] = [
      {
        key: 'donation_conversion',
        label: 'Konversi Donasi (24 jam)',
        target: '>= 75%',
        owner: 'Produk',
        value: pct(convNum, convDenom),
        unit: 'percent',
        sampleSize: convDenom,
        numerator: convNum,
        denominator: convDenom,
        meetsTarget: convDenom > 0 ? (convNum / convDenom) * 100 >= 75 : null,
      },
      {
        key: 'checkout_speed',
        label: 'Kecepatan Checkout (Median)',
        target: '<= 60 detik',
        owner: 'UX',
        value: medianCheckoutSec,
        unit: 'seconds',
        sampleSize: checkoutDurationsSec.length,
        numerator: checkoutDurationsSec.length,
        denominator: checkoutDurationsSec.length,
        meetsTarget:
          medianCheckoutSec !== null ? medianCheckoutSec <= 60 : null,
      },
      {
        key: 'first_pass_completeness',
        label: 'Kelengkapan Awal Tanpa Revisi',
        target: '>= 80%',
        owner: 'Operasional',
        value: pct(firstTimeApprovedWithoutRevision, firstTimeReviewed),
        unit: 'percent',
        sampleSize: firstTimeReviewed,
        numerator: firstTimeApprovedWithoutRevision,
        denominator: firstTimeReviewed,
        meetsTarget:
          firstTimeReviewed > 0
            ? (firstTimeApprovedWithoutRevision / firstTimeReviewed) * 100 >= 80
            : null,
      },
      {
        key: 'review_sla_2_days',
        label: 'Waktu Respons Keputusan (<= 2 hari)',
        target: '>= 90%',
        owner: 'Verifikasi',
        value: pct(slaNum, slaDenom),
        unit: 'percent',
        sampleSize: slaDenom,
        numerator: slaNum,
        denominator: slaDenom,
        meetsTarget: slaDenom > 0 ? (slaNum / slaDenom) * 100 >= 90 : null,
      },
      {
        key: 'fund_accuracy_anomalies',
        label: 'Akurasi Dana (Kredit Ganda / Anomali)',
        target: '0 kasus',
        owner: 'Keuangan',
        value: fundAnomalies,
        unit: 'cases',
        sampleSize: fundAnomalies,
        numerator: fundAnomalies,
        denominator: 0,
        meetsTarget: fundAnomalies === 0,
      },
      {
        key: 'transparency_24h',
        label: 'Transparansi Penggunaan (<= 24 jam)',
        target: '>= 95%',
        owner: 'Operasional',
        value: pct(transNum, transDenom),
        unit: 'percent',
        sampleSize: transDenom,
        numerator: transNum,
        denominator: transDenom,
        meetsTarget: transDenom > 0 ? (transNum / transDenom) * 100 >= 95 : null,
      },
    ];

    return {
      generatedAt: new Date().toISOString(),
      byPlatform: platformAgg.map((row) => ({
        platform: row._id,
        eventCount: row.count,
      })),
      kpis,
    };
  }
}
