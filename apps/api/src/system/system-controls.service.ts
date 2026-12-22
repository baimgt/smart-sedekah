import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  KILL_SWITCH_KEYS,
  type KillSwitchKey,
  type KillSwitchStateDto,
  type LaunchReadinessGateDto,
  type LaunchReadinessSummaryDto,
  type ReadinessGateKey,
  type SystemControlsDto,
  type UpdateKillSwitchInput,
  type UpdateReadinessGateInput,
} from '@smart-sedekah/shared';
import { AuditService } from '../audit/audit.service';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import {
  LaunchReadinessGate,
  LaunchReadinessGateDocument,
  PlatformControl,
  PlatformControlDocument,
} from '../database/schemas';

const GATE_DEFINITIONS: Record<
  ReadinessGateKey,
  { title: string; description: string }
> = {
  LEGAL_PUB: {
    title: '1. Legal & Operasional (Perizinan PUB)',
    description:
      'Badan penyelenggara, peran pemohon perorangan, cakupan wilayah, perizinan/pengecualian PUB (Permensos 8/2021 & 8/2024), dan bukti keputusan legal.',
  },
  PRIVACY_PDP: {
    title: '2. Privasi & Keamanan (UU PDP 27/2022)',
    description:
      'Jadwal retensi per kategori data, penghapusan terjadwal & pengecualian sengketa, respons insiden, dan prosedur pemberitahuan kebocoran data.',
  },
  FINANCE_MERCHANT: {
    title: '3. Keuangan & Produk (Merchant Produksi)',
    description:
      'Persetujuan merchant Midtrans produksi, pemegang dana, beban biaya, tenggat penyaluran, kebijakan target tak tercapai, kelebihan dana, refund, dan sengketa.',
  },
  OPS_QA_DRILLS: {
    title: '4. Operasional & QA (Simulasi & Kill Switch)',
    description:
      'Simulasi dokumen palsu, akun staf dicabut, donasi ganda, koreksi pasca-transfer, gangguan penyedia, serta uji tombol penghentian terpisah.',
  },
};

const PAUSE_MESSAGES: Record<KillSwitchKey, { code: string; message: string }> = {
  ordersPaused: {
    code: 'SERVICE_PAUSED_ORDERS',
    message:
      'Penerimaan pesanan donasi baru sedang dihentikan sementara oleh tim operasional. Notifikasi webhook pembayaran yang sedang berjalan tetap diproses.',
  },
  publicationsPaused: {
    code: 'SERVICE_PAUSED_PUBLICATIONS',
    message:
      'Persetujuan dan publikasi kampanye baru sedang dihentikan sementara oleh tim operasional.',
  },
  payoutsPaused: {
    code: 'SERVICE_PAUSED_PAYOUTS',
    message:
      'Pengajuan, persetujuan, dan eksekusi pencairan dana sedang dihentikan sementara oleh tim operasional.',
  },
};

@Injectable()
export class SystemControlsService {
  constructor(
    @InjectModel(PlatformControl.name)
    private readonly controlModel: Model<PlatformControlDocument>,
    @InjectModel(LaunchReadinessGate.name)
    private readonly gateModel: Model<LaunchReadinessGateDocument>,
    private readonly auditService: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async getControls(): Promise<SystemControlsDto> {
    const docs = await this.controlModel.find({}).lean();
    const map = new Map(docs.map((d) => [d.key, d]));

    const toDto = (key: KillSwitchKey): KillSwitchStateDto => {
      const d = map.get(key);
      return {
        paused: Boolean(d?.paused),
        reason: d?.reason ?? null,
        updatedByStaffId: d?.updatedByStaffId ?? null,
        updatedAt: d?.updatedAtControl
          ? new Date(d.updatedAtControl).toISOString()
          : null,
      };
    };

    return {
      ordersPaused: toDto('ordersPaused'),
      publicationsPaused: toDto('publicationsPaused'),
      payoutsPaused: toDto('payoutsPaused'),
      webhooksAlwaysActive: true,
    };
  }

  async assertNotPaused(key: KillSwitchKey): Promise<void> {
    const doc = await this.controlModel.findOne({ key }).lean();
    if (doc?.paused) {
      const err = PAUSE_MESSAGES[key];
      throw new ServiceUnavailableException({
        code: err.code,
        message: doc.reason ? `${err.message} (Alasan: ${doc.reason})` : err.message,
      });
    }
  }

  async updateKillSwitch(
    input: UpdateKillSwitchInput,
    actor: { id: string; roles: string[] },
    requestId: string,
  ): Promise<SystemControlsDto> {
    const now = new Date();
    await this.controlModel.updateOne(
      { key: input.key },
      {
        $set: {
          paused: input.paused,
          reason: input.reason,
          updatedByStaffId: actor.id,
          updatedAtControl: now,
        },
      },
      { upsert: true },
    );

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: input.paused ? 'KILL_SWITCH_ENABLED' : 'KILL_SWITCH_DISABLED',
      resourceType: 'platform_control',
      resourceId: input.key,
      outcome: 'SUCCESS',
      reason: input.reason,
      requestId,
      changes: { key: input.key, paused: input.paused },
    });

    return this.getControls();
  }

  async getReadinessSummary(): Promise<LaunchReadinessSummaryDto> {
    const docs = await this.gateModel.find({}).lean();
    const map = new Map(docs.map((d) => [d.key, d]));

    const keys: ReadinessGateKey[] = [
      'LEGAL_PUB',
      'PRIVACY_PDP',
      'FINANCE_MERCHANT',
      'OPS_QA_DRILLS',
    ];

    const gates: LaunchReadinessGateDto[] = keys.map((key) => {
      const def = GATE_DEFINITIONS[key];
      const rec = map.get(key);
      return {
        key,
        title: def.title,
        description: def.description,
        status: rec?.status || 'PENDING',
        ownerName: rec?.ownerName ?? null,
        evidenceRef: rec?.evidenceRef ?? null,
        notes: rec?.notes ?? null,
        decidedByStaffId: rec?.decidedByStaffId ?? null,
        decidedAt: rec?.decidedAt ? new Date(rec.decidedAt).toISOString() : null,
      };
    });

    const approvedCount = gates.filter((g) => g.status === 'APPROVED').length;
    return {
      readyForPublicFunds: approvedCount === gates.length,
      approvedCount,
      totalCount: gates.length,
      gates,
    };
  }

  async updateReadinessGate(
    key: ReadinessGateKey,
    input: UpdateReadinessGateInput,
    actor: { id: string; roles: string[] },
    requestId: string,
  ): Promise<LaunchReadinessSummaryDto> {
    const now = new Date();
    await this.gateModel.updateOne(
      { key },
      {
        $set: {
          status: input.status,
          ownerName: input.ownerName,
          evidenceRef: input.evidenceRef?.trim() || null,
          notes: input.notes?.trim() || null,
          decidedByStaffId: actor.id,
          decidedAt: now,
        },
      },
      { upsert: true },
    );

    await this.auditService.record({
      actorId: actor.id,
      actorType: 'STAFF',
      actorRoles: actor.roles,
      action: 'LAUNCH_READINESS_GATE_UPDATED',
      resourceType: 'launch_readiness_gate',
      resourceId: key,
      outcome: 'SUCCESS',
      reason: input.notes || input.evidenceRef || null,
      requestId,
      changes: {
        status: input.status,
        ownerName: input.ownerName,
        evidenceRef: input.evidenceRef || null,
      },
    });

    return this.getReadinessSummary();
  }

  isProduction(): boolean {
    return this.config.nodeEnv === 'production';
  }
}

export { KILL_SWITCH_KEYS };
