import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import type { RequestWithMeta } from './request-id.middleware';

@Catch()
export class GlobalHttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalHttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<RequestWithMeta>();
    const requestId = req?.requestId || 'unknown';

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'object' && body !== null) {
        const record = body as Record<string, unknown>;
        const message = Array.isArray(record.message)
          ? record.message.join('; ')
          : typeof record.message === 'string'
            ? record.message
            : exception.message;
        res.status(status).json({
          code:
            typeof record.code === 'string'
              ? record.code
              : HttpStatus[status] || 'HTTP_ERROR',
          message,
          requestId,
          ...(record.details !== undefined ? { details: record.details } : {}),
        });
        return;
      }
      res.status(status).json({
        code: HttpStatus[status] || 'HTTP_ERROR',
        message: typeof body === 'string' ? body : exception.message,
        requestId,
      });
      return;
    }

    this.logger.error(
      `Unhandled error [${requestId}] ${req?.method || ''} ${req?.url || ''}: ${exception instanceof Error ? exception.message : String(exception)}`,
      exception instanceof Error ? exception.stack : undefined,
    );
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Terjadi kesalahan pada server. Silakan coba lagi.',
      requestId,
    });
  }
}
