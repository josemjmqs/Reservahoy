import { Module } from '@nestjs/common';
import { BusinessExportController } from './business-export.controller';
import { BusinessExportService } from './business-export.service';

@Module({
  controllers: [BusinessExportController],
  providers: [BusinessExportService],
})
export class ExportModule {}
