import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Model, Types } from 'mongoose';
import type {
  NotificationDto,
  NotificationListResponseDto,
} from '@smart-sedekah/shared';
import { UserAuthGuard } from '../auth/user-auth.guard';
import type { RequestWithMeta } from '../common/request-id.middleware';
import { Notification, NotificationDocument } from '../database/schemas';

@ApiTags('U07 - Notifikasi Dalam Aplikasi')
@ApiBearerAuth('user-bearer')
@Controller('notifications')
@UseGuards(UserAuthGuard)
export class NotificationsController {
  constructor(
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Daftar notifikasi dalam aplikasi milik pengguna' })
  async listMyNotifications(
    @Req() req: RequestWithMeta,
  ): Promise<NotificationListResponseDto> {
    const userId = new Types.ObjectId(req.userPrincipal!.id);
    const [docs, unreadCount] = await Promise.all([
      this.notificationModel
        .find({ userId })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean(),
      this.notificationModel.countDocuments({ userId, readAt: null }),
    ]);

    const items: NotificationDto[] = docs.map((doc) => ({
      id: String(doc._id),
      type: doc.type,
      title: doc.title,
      message: doc.message,
      campaignId: doc.campaignId ? String(doc.campaignId) : null,
      donationId: doc.donationId ? String(doc.donationId) : null,
      campaignVersion: doc.campaignVersion ?? null,
      readAt: doc.readAt ? new Date(doc.readAt).toISOString() : null,
      createdAt: new Date(doc.createdAt).toISOString(),
    }));

    return { items, unreadCount };
  }

  @Post(':id/read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Tandai satu notifikasi sebagai sudah dibaca' })
  async markRead(
    @Param('id') id: string,
    @Req() req: RequestWithMeta,
  ): Promise<{ message: string }> {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException({
        code: 'NOTIFICATION_NOT_FOUND',
        message: 'Notifikasi tidak ditemukan',
      });
    }
    const updated = await this.notificationModel.findOneAndUpdate(
      {
        _id: new Types.ObjectId(id),
        userId: new Types.ObjectId(req.userPrincipal!.id),
      },
      { $set: { readAt: new Date() } },
      { new: true },
    );
    if (!updated) {
      throw new NotFoundException({
        code: 'NOTIFICATION_NOT_FOUND',
        message: 'Notifikasi tidak ditemukan',
      });
    }
    return { message: 'Notifikasi ditandai sudah dibaca' };
  }

  @Post('read-all')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Tandai seluruh notifikasi pengguna sebagai sudah dibaca' })
  async markAllRead(
    @Req() req: RequestWithMeta,
  ): Promise<{ message: string }> {
    await this.notificationModel.updateMany(
      {
        userId: new Types.ObjectId(req.userPrincipal!.id),
        readAt: null,
      },
      { $set: { readAt: new Date() } },
    );
    return { message: 'Seluruh notifikasi ditandai sudah dibaca' };
  }
}
