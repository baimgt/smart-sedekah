import 'reflect-metadata';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { NestFactory } from '@nestjs/core';
import { configureNestApp } from './app.factory';
import { AppModule } from './app.module';
import { loadAppConfig } from './config/env';
import {
  startMemoryReplSet,
  stopMemoryReplSet,
} from './database/mongo-memory.util';

async function exportOpenApi(): Promise<void> {
  process.env.NODE_ENV = 'test';
  process.env.SEED_DEV_STAFF = 'false';
  const config = loadAppConfig();
  const uri = await startMemoryReplSet();
  const app = await NestFactory.create(AppModule.register(uri), {
    logger: false,
  });
  const doc = configureNestApp(app, config);
  const outPath = path.resolve(process.cwd(), '../../docs/openapi.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(doc, null, 2), 'utf8');
  await app.close();
  await stopMemoryReplSet();
  console.log(`OpenAPI 3.0 diekspor ke ${outPath}`);
}

exportOpenApi().catch((err) => {
  console.error('Gagal mengekspor OpenAPI:', err);
  process.exit(1);
});
