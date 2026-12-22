import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  midtransWebhookSchema,
  type MidtransWebhookInput,
} from '@smart-sedekah/shared';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { DonationsService } from './donations.service';

@ApiTags('Webhook Pembayaran Midtrans')
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly donationsService: DonationsService) {}

  @Post('midtrans')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Terima notifikasi HTTPS Midtrans, validasi signature_key SHA-512, simpan tahan lama, dan verifikasi via GET Status',
  })
  handleMidtrans(
    @Body(new ZodValidationPipe(midtransWebhookSchema))
    body: MidtransWebhookInput,
    @Req() req: RequestWithMeta,
  ) {
    return this.donationsService.handleMidtransWebhook(body, req.requestId);
  }
}
