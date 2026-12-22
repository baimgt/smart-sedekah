import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import {
  requestDocumentUploadUrlSchema,
  type RequestDocumentUploadUrlInput,
} from '@smart-sedekah/shared';
import { UserAuthGuard } from '../auth/user-auth.guard';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DocumentsService } from './documents.service';

@ApiTags('U06 - Dokumen Verifikasi Privat & Foto Publik')
@ApiBearerAuth('user-bearer')
@Controller('documents')
@UseGuards(UserAuthGuard)
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Post('upload-url')
  @ApiOperation({
    summary:
      'Terbitkan tautan unggah 1 objek berumur 5 menit terikat ke draf milik pemohon',
  })
  requestUploadUrl(
    @Body(new ZodValidationPipe(requestDocumentUploadUrlSchema))
    body: RequestDocumentUploadUrlInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.documentsService.requestUploadUrl(
      req.userPrincipal!.id,
      body,
      req.requestId,
    );
  }

  @Put(':id/upload')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Unggah biner berkas (maks 5 MB, cek magic bytes/PDF lock, karantina, scan malware, enkripsi privat)',
  })
  uploadBinary(
    @Param('id') documentId: string,
    @Query('token') token: string,
    @Req() req: RequestWithMeta,
  ) {
    const rawBody = req.body;
    if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
      throw new BadRequestException({
        code: 'FILE_EMPTY',
        message: 'Isi biner berkas wajib dikirim pada badan permintaan PUT',
      });
    }

    return this.documentsService.uploadDocumentBinary({
      documentId,
      token,
      ownerId: req.userPrincipal!.id,
      buffer: rawBody,
      requestId: req.requestId,
    });
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Lepas berkas dari versi draf yang belum terkunci' })
  detachDocument(@Param('id') documentId: string, @Req() req: RequestWithMeta) {
    return this.documentsService.detachDocumentFromDraft(
      documentId,
      req.userPrincipal!.id,
      req.requestId,
    );
  }

  @Get(':id/owner-photo')
  @ApiOperation({
    summary: 'Pratinjau foto publik milik draf pemohon sebelum disetujui',
  })
  async getOwnerDraftPhoto(
    @Param('id') documentId: string,
    @Req() req: RequestWithMeta,
    @Res() res: Response,
  ) {
    const { buffer, mimeType } =
      await this.documentsService.readOwnerDraftPhoto(
        documentId,
        req.userPrincipal!.id,
      );
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.send(buffer);
  }
}
