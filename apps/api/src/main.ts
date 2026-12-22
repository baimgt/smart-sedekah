import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { configureNestApp } from './app.factory';
import { AppModule } from './app.module';
import { loadAppConfig } from './config/env';
import { ensureMongoSrvDnsResolvable } from './database/mongo-dns.util';
import {
  startMemoryReplSet,
  stopMemoryReplSet,
} from './database/mongo-memory.util';

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');
  const config = loadAppConfig();
  if (!config.useMemoryMongo) {
    await ensureMongoSrvDnsResolvable(config.mongoUri);
  }
  const mongoUri = config.useMemoryMongo
    ? await startMemoryReplSet({ persistent: config.nodeEnv !== 'test' })
    : config.mongoUri;

  const app = await NestFactory.create(AppModule.register(mongoUri));
  configureNestApp(app, config);

  await app.listen(config.apiPort);
  logger.log(
    `Smart Sedekah API aktif di http://localhost:${config.apiPort}/v1 (OpenAPI: /v1/docs)`,
  );

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.log('Menutup aplikasi dengan aman (menyimpan data MongoDB)...');
    await app.close();
    await stopMemoryReplSet();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGBREAK', shutdown);
}

bootstrap().catch((err) => {
  console.error('Gagal memulai Smart Sedekah API:', err);
  process.exit(1);
});
