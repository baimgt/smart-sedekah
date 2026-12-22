import { Global, Module } from '@nestjs/common';
import { CloudinaryService } from './cloudinary.service';
import { MalwareScannerService } from './malware-scanner.service';
import { ObjectStorageService } from './object-storage.service';

@Global()
@Module({
  providers: [CloudinaryService, ObjectStorageService, MalwareScannerService],
  exports: [CloudinaryService, ObjectStorageService, MalwareScannerService],
})
export class StorageModule {}
