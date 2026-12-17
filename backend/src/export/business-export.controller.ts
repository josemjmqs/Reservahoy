import {
  Controller,
  Get,
  Request,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BusinessExportService, type CsvFile } from './business-export.service';

interface AuthenticatedRequest {
  user: { userId: string; email: string };
}

const download = ({ filename, csv }: CsvFile) =>
  new StreamableFile(Buffer.from(csv, 'utf8'), {
    type: 'text/csv; charset=utf-8',
    disposition: `attachment; filename="${filename}"`,
  });

@UseGuards(JwtAuthGuard)
@Controller('business/export')
export class BusinessExportController {
  constructor(private readonly exports: BusinessExportService) {}

  @Get('customers.csv')
  async customers(@Request() req: AuthenticatedRequest) {
    return download(await this.exports.customers(req.user.userId));
  }

  @Get('bookings.csv')
  async bookings(@Request() req: AuthenticatedRequest) {
    return download(await this.exports.bookings(req.user.userId));
  }

  @Get('orders.csv')
  async orders(@Request() req: AuthenticatedRequest) {
    return download(await this.exports.orders(req.user.userId));
  }
}
