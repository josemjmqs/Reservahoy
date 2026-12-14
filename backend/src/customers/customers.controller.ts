import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { CustomersService } from './customers.service';
import { LookupCustomerByPhoneDto } from './dto/lookup-customer-by-phone.dto';
import { LookupCustomerDto } from './dto/lookup-customer.dto';

interface AuthenticatedRequest {
  user: { userId: string; email: string };
}

@UseGuards(JwtAuthGuard)
@Controller('customers')
export class CustomersController {
  constructor(private readonly customers: CustomersService) {}

  @Get('lookup')
  lookup(
    @Request() req: AuthenticatedRequest,
    @Query() query: LookupCustomerDto,
  ) {
    return this.customers.lookup(req.user.userId, query.email);
  }

  // Por teléfono puede haber varios: responde una lista (docs/plan-reservas-panel.md, PR 3a)
  @Get('lookup-by-phone')
  lookupByPhone(
    @Request() req: AuthenticatedRequest,
    @Query() query: LookupCustomerByPhoneDto,
  ) {
    return this.customers.lookupByPhone(req.user.userId, query.phone);
  }

  @Post(':id/erase')
  @HttpCode(200)
  erase(@Request() req: AuthenticatedRequest, @Param('id') id: string) {
    return this.customers.erase(req.user.userId, id);
  }
}
