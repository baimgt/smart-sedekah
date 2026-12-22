import { Controller, Get, Inject } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Connection } from 'mongoose';
import type { PublicSystemStatusDto } from '@smart-sedekah/shared';
import { APP_CONFIG } from '../config/app-config.module';
import type { AppConfig } from '../config/env';
import { ObjectStorageService } from '../storage/object-storage.service';
import { SystemControlsService } from '../system/system-controls.service';

@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly controlsService: SystemControlsService,
    private readonly storageService: ObjectStorageService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'Pemeriksaan kesehatan sintetis API, MongoDB, provider pembayaran, dan status penghentian pesanan (PRD 7.1)',
  })
  async check(): Promise<PublicSystemStatusDto & { uptimeSeconds: number }> {
    const dbReady = this.connection.readyState === 1;
    const controls = dbReady
      ? await this.controlsService.getControls().catch(() => null)
      : null;

    return {
      status: dbReady ? 'ok' : 'degraded',
      database: dbReady ? 'connected' : 'disconnected',
      ordersPaused: Boolean(controls?.ordersPaused.paused),
      ordersPausedReason: controls?.ordersPaused.reason ?? null,
      paymentProvider: this.config.paymentProvider,
      mediaStorageProvider: this.storageService.publicMediaDriver,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    };
  }
}
