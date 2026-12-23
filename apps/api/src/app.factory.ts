import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import express from 'express';
import helmet from 'helmet';
import type { NextFunction, Request, Response } from 'express';
import type { AppConfig } from './config/env';

export function configureNestApp(
  app: INestApplication,
  config: AppConfig,
): ReturnType<typeof SwaggerModule.createDocument> {
  const expressApp = app.getHttpAdapter().getInstance() as express.Express;
  if (typeof expressApp?.set === 'function') {
    // Percayai reverse proxy HTTPS (Render.com / Cloudflare / Nginx)
    expressApp.set('trust proxy', 1);
  }

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(cookieParser());

  // Parser biner khusus endpoint unggah dokumen PUT /v1/documents/:id/upload
  // Batas parser 6 MB agar berkas > 5 MB dapat ditolak rapi dengan pesan FILE_TOO_LARGE (JSON)
  const rawDocumentParser = express.raw({
    type: '*/*',
    limit: '6mb',
  });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const isDocUpload =
      req.method.toUpperCase() === 'PUT' &&
      /^\/v1\/documents\/[^/]+\/upload\/?$/.test(req.path);
    const isPayoutProof =
      req.method.toUpperCase() === 'POST' &&
      /^\/v1\/admin\/payouts\/[^/]+\/proof\/?$/.test(req.path);
    const isUsageProof =
      req.method.toUpperCase() === 'POST' &&
      /^\/v1\/usage-reports\/[^/]+\/proof\/?$/.test(req.path);
    const isAdminCampaignPhoto =
      req.method.toUpperCase() === 'POST' &&
      /^\/v1\/admin\/campaigns\/[^/]+\/photos\/?$/.test(req.path);
    const isUserAvatarUpload =
      req.method.toUpperCase() === 'POST' &&
      /^\/v1\/auth\/me\/avatar\/?$/.test(req.path);

    if (
      isDocUpload ||
      isPayoutProof ||
      isUsageProof ||
      isAdminCampaignPhoto ||
      isUserAvatarUpload
    ) {
      rawDocumentParser(req, res, (err?: unknown) => {
        if (err) {
          const status =
            typeof (err as { status?: number }).status === 'number'
              ? (err as { status: number }).status
              : 400;
          if (status === 413) {
            res.status(413).json({
              code: 'FILE_TOO_LARGE',
              message: 'Ukuran berkas melebihi batas maksimal 5 MB',
              requestId: req.header('x-request-id') || 'unknown',
            });
            return;
          }
          next(err);
          return;
        }
        next();
      });
      return;
    }
    next();
  });

  app.setGlobalPrefix('v1');

  const allowedOrigins = Array.from(
    new Set(
      [config.webOrigin, config.adminOrigin, ...config.extraAllowedOrigins].filter(
        Boolean,
      ),
    ),
  );

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-CSRF-Token',
      'X-Request-Id',
      'X-Client-Platform',
      'Idempotency-Key',
    ],
    exposedHeaders: [
      'X-Request-Id',
      'X-Server-Time',
      'X-Watermark-Text',
      'Content-Type',
    ],
  });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Smart Sedekah API')
    .setDescription(
      'Kontrak API v1 Smart Sedekah (Sprint 1–5 MVP Lengkap: U01–U08, A01–A06, Midtrans, Dual-Control Payouts, Transparansi, Kill Switch, Analitik Non-PII & Kesiapan Pilot PRD 7.1)',
    )
    .setVersion('1.4.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'user-bearer',
    )
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'staff-bearer',
    )
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  if (config.nodeEnv !== 'production') {
    SwaggerModule.setup('v1/docs', app, document);
  }
  return document;
}
