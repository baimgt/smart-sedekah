import { ClientSession, Model, Types } from 'mongoose';
import {
  computeAvailableBalanceIdr,
  formatIdrDecimalString,
  type CampaignBalanceBreakdownDto,
} from '@smart-sedekah/shared';
import {
  Campaign,
  DonationDocument,
  LedgerEntryDocument,
  ReportDocument,
} from '../database/schemas';
import { toBigIntSafe } from '../payments/midtrans.util';

export interface ComputedCampaignBalance {
  collectedPrincipalIdr: bigint;
  reconciledPrincipalIdr: bigint;
  unreconciledPrincipalIdr: bigint;
  refundsIdr: bigint;
  actualFeesIdr: bigint;
  completedPayoutsIdr: bigint;
  reservedHoldsIdr: bigint;
  availableBalanceIdr: bigint;
  approvedUsageIdr: bigint;
}

/**
 * Menghitung saldo tersedia kampanye dari buku transaksi (ledger_entries) dan status rekonsiliasi donasi.
 * Sesuai PRD 4.2 & 6.3:
 * Tersedia = pokok cocok laporan penerimaan - pengembalian - biaya aktual - transfer selesai - dana ditahan.
 * Tidak boleh ada tumpang tindih antara dana ditahan (HOLD_PAYOUT - RELEASE_HOLD) dan transfer selesai (DEBIT_PAYOUT).
 */
export async function computeCampaignBalanceFromDb(params: {
  campaignId: Types.ObjectId;
  donationModel: Model<DonationDocument>;
  ledgerModel: Model<LedgerEntryDocument>;
  reportModel: Model<ReportDocument>;
  session?: ClientSession;
}): Promise<ComputedCampaignBalance> {
  const { campaignId, donationModel, ledgerModel, reportModel, session } = params;

  const ledgerQuery = ledgerModel.find({ campaignId }).lean();
  const donationQuery = donationModel
    .find({
      campaignId,
      status: { $in: ['SETTLEMENT', 'PARTIAL_REFUND', 'REFUND', 'REVERSAL'] },
    })
    .select('amountIdr reconciledAt payoutHoldFlag')
    .lean();
  const reportQuery = reportModel
    .find({
      campaignId,
      type: 'USAGE_REPORT',
      publicApproved: true,
      status: 'APPROVED',
    })
    .select('amountIdr')
    .lean();

  if (session) {
    ledgerQuery.session(session);
    donationQuery.session(session);
    reportQuery.session(session);
  }

  const [ledgerEntries, settledDonations, approvedReports] = await Promise.all([
    ledgerQuery,
    donationQuery,
    reportQuery,
  ]);

  let collectedPrincipalIdr = 0n;
  let refundsIdr = 0n;
  let actualFeesIdr = 0n;
  let completedPayoutsIdr = 0n;
  let holdsPlaced = 0n;
  let holdsReleased = 0n;

  for (const entry of ledgerEntries) {
    const amt = toBigIntSafe(entry.amountIdr);
    switch (entry.entryType) {
      case 'CREDIT_DONATION':
        collectedPrincipalIdr += amt;
        break;
      case 'DEBIT_REFUND':
        refundsIdr += amt;
        break;
      case 'DEBIT_FEE':
        actualFeesIdr += amt;
        break;
      case 'DEBIT_PAYOUT':
        completedPayoutsIdr += amt;
        break;
      case 'HOLD_PAYOUT':
        holdsPlaced += amt;
        break;
      case 'RELEASE_HOLD':
        holdsReleased += amt;
        break;
      default:
        break;
    }
  }

  let reconciledPrincipalIdr = 0n;
  let payoutHeldDonationPrincipal = 0n;
  for (const d of settledDonations) {
    const amt = toBigIntSafe(d.amountIdr);
    if (d.reconciledAt) {
      reconciledPrincipalIdr += amt;
    }
    if (d.reconciledAt && d.payoutHoldFlag) {
      payoutHeldDonationPrincipal += amt;
    }
  }

  const payoutReservedHolds =
    holdsPlaced > holdsReleased ? holdsPlaced - holdsReleased : 0n;
  const reservedHoldsIdr = payoutReservedHolds + payoutHeldDonationPrincipal;
  const unreconciledPrincipalIdr =
    collectedPrincipalIdr > reconciledPrincipalIdr
      ? collectedPrincipalIdr - reconciledPrincipalIdr
      : 0n;

  const availableBalanceIdr = computeAvailableBalanceIdr({
    reconciledPrincipalIdr,
    refundsIdr,
    actualFeesIdr,
    completedPayoutsIdr,
    reservedHoldsIdr,
  });

  const approvedUsageIdr = approvedReports.reduce(
    (sum, r) => sum + toBigIntSafe(r.amountIdr),
    0n,
  );

  return {
    collectedPrincipalIdr,
    reconciledPrincipalIdr,
    unreconciledPrincipalIdr,
    refundsIdr,
    actualFeesIdr,
    completedPayoutsIdr,
    reservedHoldsIdr,
    availableBalanceIdr,
    approvedUsageIdr,
  };
}

export function toBalanceBreakdownDto(
  campaign: Campaign & { _id: Types.ObjectId },
  bal: ComputedCampaignBalance,
): CampaignBalanceBreakdownDto {
  return {
    campaignId: String(campaign._id),
    campaignTitle: campaign.title || '',
    campaignStatus: campaign.status,
    collectedPrincipalIdr: formatIdrDecimalString(bal.collectedPrincipalIdr),
    reconciledPrincipalIdr: formatIdrDecimalString(bal.reconciledPrincipalIdr),
    unreconciledPrincipalIdr: formatIdrDecimalString(bal.unreconciledPrincipalIdr),
    refundsIdr: formatIdrDecimalString(bal.refundsIdr),
    actualFeesIdr: formatIdrDecimalString(bal.actualFeesIdr),
    completedPayoutsIdr: formatIdrDecimalString(bal.completedPayoutsIdr),
    reservedHoldsIdr: formatIdrDecimalString(bal.reservedHoldsIdr),
    availableBalanceIdr: formatIdrDecimalString(bal.availableBalanceIdr),
    approvedUsageIdr: formatIdrDecimalString(bal.approvedUsageIdr),
    payoutFrozen: Boolean(campaign.payoutFrozen),
    payoutFreezeReason: campaign.payoutFreezeReason ?? null,
    pausedReason: campaign.pausedReason ?? null,
  };
}
