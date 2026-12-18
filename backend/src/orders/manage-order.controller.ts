import { Controller, Get, Param, Post } from '@nestjs/common';
import { PublicOrdersService } from './public-orders.service';

// El enlace del pedido (/pedido/[token]): verlo, revisar su pago y cancelarlo
@Controller('public/orders')
export class ManageOrderController {
  constructor(private readonly orders: PublicOrdersService) {}

  @Get(':token')
  get(@Param('token') token: string) {
    return this.orders.get(token);
  }

  @Post(':token/payment')
  syncPayment(@Param('token') token: string) {
    return this.orders.syncPayment(token);
  }

  @Post(':token/cancel')
  cancel(@Param('token') token: string) {
    return this.orders.cancel(token);
  }
}
