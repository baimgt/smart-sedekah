import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import express from 'express';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { configureNestApp } from './app.factory';
import { AppModule } from './app.module';
import { loadAppConfig } from './config/env';
import { ensureMongoSrvDnsResolvable } from './database/mongo-dns.util';
import {
  startMemoryReplSet,
  stopMemoryReplSet,
} from './database/mongo-memory.util';

type NextAppFactory = (options: {
  dev: boolean;
  dir: string;
  hostname?: string;
  port?: number;
}) => {
  prepare(): Promise<void>;
  getRequestHandler(): (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => Promise<void>;
  close?(): Promise<void>;
};

function createAdminStaticHost(adminOutDir: string): express.Express {
  const host = express();
  host.disable('x-powered-by');
  host.set('trust proxy', 1);

  host.use('/admin', (_req, res, next) => {
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Aset statis hashed Next.js (_next/static) bisa di-cache lama
  host.use(
    '/admin/_next/static',
    express.static(path.join(adminOutDir, '_next', 'static'), {
      immutable: true,
      maxAge: '365d',
    }),
  );

  // Layani halaman & file statis hasil output: 'export' (/admin -> index.html, /admin/masuk -> masuk.html)
  host.use(
    '/admin',
    express.static(adminOutDir, {
      extensions: ['html'],
      index: 'index.html',
      maxAge: 0,
    }),
  );

  // Fallback SPA/App Router untuk sub-rute admin
  host.use('/admin', (_req, res) => {
    const indexPath = path.join(adminOutDir, 'index.html');
    if (fs.existsSync(indexPath)) {
      res.sendFile(indexPath);
      return;
    }
    res.status(503).send(
      'Admin console belum dibangun. Jalankan "npm run build:unified" terlebih dahulu.',
    );
  });

  return host;
}

async function bootstrapUnified(): Promise<void> {
  const logger = new Logger('UnifiedServer');
  const config = loadAppConfig();

  if (!config.useMemoryMongo) {
    await ensureMongoSrvDnsResolvable(config.mongoUri);
  }
  const mongoUri = config.useMemoryMongo
    ? await startMemoryReplSet({ persistent: config.nodeEnv !== 'test' })
    : config.mongoUri;

  const port = config.apiPort || 10000;
  const repoRoot = path.resolve(__dirname, '../../..');
  const webDir = path.join(repoRoot, 'apps', 'web');
  const adminOutDir = path.join(repoRoot, 'apps', 'admin', 'out');

  if (!fs.existsSync(path.join(webDir, '.next'))) {
    throw new Error(
      `Build Next.js Web tidak ditemukan di ${path.join(webDir, '.next')}. Jalankan "npm run build:unified" terlebih dahulu.`,
    );
  }
  if (!fs.existsSync(path.join(adminOutDir, 'index.html'))) {
    throw new Error(
      `Build statis Admin tidak ditemukan di ${adminOutDir}. Jalankan "npm run build:unified" terlebih dahulu.`,
    );
  }

  // 1. Inisialisasi NestJS API tanpa membuka port terpisah
  const nestApp = await NestFactory.create(AppModule.register(mongoUri));
  configureNestApp(nestApp, config);
  await nestApp.init();
  const apiHandler = nestApp
    .getHttpAdapter()
    .getInstance() as (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => void;

  // 2. Siapkan Next.js Web (apps/web) dalam proses Node yang sama
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const nextFactory = require('next') as NextAppFactory;
  const webApp = nextFactory({
    dev: false,
    dir: webDir,
    hostname: '0.0.0.0',
    port,
  });
  await webApp.prepare();
  const webHandler = webApp.getRequestHandler();

  // 3. Siapkan host statis Admin Console pada prefiks /admin
  const adminHandler = createAdminStaticHost(adminOutDir);

  // 4. Satu server HTTP terpadu untuk Web (/), Admin (/admin), dan API (/v1)
  const server = http.createServer((req, res) => {
    const rawUrl = req.url || '/';
    const pathname = rawUrl.split('?')[0] || '/';

    if (pathname === '/v1' || pathname.startsWith('/v1/')) {
      apiHandler(req, res);
      return;
    }

    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      adminHandler(req, res);
      return;
    }

    webHandler(req, res).catch((err) => {
      logger.error(
        `Web handler error pada ${rawUrl}: ${err instanceof Error ? err.message : String(err)}`,
      );
      if (!res.headersSent) {
        res.statusCode = 500;
        res.end('Internal Server Error');
      }
    });
  });

  await new Promise<void>((resolve) => {
    server.listen(port, '0.0.0.0', () => resolve());
  });

  logger.log(
    `Smart Sedekah Unified Server aktif di http://0.0.0.0:${port}`,
  );
  logger.log(`  - Web Publik  : ${config.webOrigin}/`);
  logger.log(`  - Admin Portal: ${config.adminOrigin}/admin/masuk`);
  logger.log(`  - REST API v1 : ${config.webOrigin}/v1/health`);

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.log('Menutup Smart Sedekah Unified Server dengan aman...');
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (typeof webApp.close === 'function') {
      await webApp.close().catch(() => undefined);
    }
    await nestApp.close();
    await stopMemoryReplSet();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.on('SIGBREAK', shutdown);
}

bootstrapUnified().catch((err) => {
  console.error('Gagal memulai Smart Sedekah Unified Server:', err);
  process.exit(1);
});
