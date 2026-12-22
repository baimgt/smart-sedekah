import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsController } from './notifications.controller';
import { OutboxProcessorService } from './outbox-processor.service';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [NotificationsController],
  providers: [OutboxProcessorService],
  exports: [OutboxProcessorService],
})
export class NotificationsModule {}
