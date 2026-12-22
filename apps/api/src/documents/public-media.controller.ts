import { Controller, Get, NotFoundException, Req, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import * as path from 'node:path';
import { ObjectStorageService } from '../storage/object-storage.service';

const EXT_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

@ApiTags('Media Publik (Hanya Turunan Disetujui)')
@Controller('public/media')
export class PublicMediaController {
  constructor(private readonly storageService: ObjectStorageService) {}

  @Get('*path')
  @ApiOperation({
    summary:
      'Sajikan turunan foto publik kampanye yang telah disetujui Admin (tidak pernah mengakses penyimpanan privat)',
  })
  async serveApprovedPublicMedia(@Req() req: Request, @Res() res: Response) {
    const prefix = '/v1/public/media/';
    const idx = req.path.indexOf(prefix);
    const key =
      idx >= 0 ? decodeURIComponent(req.path.slice(idx + prefix.length)) : '';

    if (!key || !key.startsWith('approved/') || key.includes('..')) {
      throw new NotFoundException({
        code: 'PUBLIC_MEDIA_NOT_FOUND',
        message: 'Media publik tidak ditemukan',
      });
    }

    const buffer = await this.storageService.readPublicDerivative(key);
    if (!buffer) {
      throw new NotFoundException({
        code: 'PUBLIC_MEDIA_NOT_FOUND',
        message: 'Media publik tidak ditemukan',
      });
    }

    const ext = path.extname(key).toLowerCase();
    res.setHeader('Content-Type', EXT_MIME[ext] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(buffer);
  }
}
