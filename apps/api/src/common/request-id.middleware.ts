import { Injectable, NestMiddleware } from '@nestjs/common';
import * as crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface RequestWithMeta extends Request {
  requestId: string;
  userPrincipal?: {
    id: string;
    email: string;
    roles: string[];
    sessionVersion: number;
  };
  staffPrincipal?: {
    id: string;
    email: string;
    displayName: string;
    roles: string[];
    sessionVersion: number;
  };
}

@Injectable()
export class RequestIdMiddleware implements NestMiddleware {
  use(req: RequestWithMeta, res: Response, next: NextFunction): void {
    const incoming = req.header('x-request-id');
    const requestId =
      incoming && incoming.length <= 128 ? incoming : crypto.randomUUID();
    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Server-Time', new Date().toISOString());
    next();
  }
}
