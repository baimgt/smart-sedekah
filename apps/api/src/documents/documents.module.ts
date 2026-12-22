import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthModule } from '../auth/auth.module';
import { DocumentsController } from './documents.controller';
import { DocumentsService } from './documents.service';
import { PublicMediaController } from './public-media.controller';

@Module({
  imports: [JwtModule.register({}), AuthModule],
  controllers: [DocumentsController, PublicMediaController],
  providers: [DocumentsService],
  exports: [DocumentsService],
})
export class DocumentsModule {}
