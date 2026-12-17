import { Body, Controller, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CreateOrderDto } from './dto/create-order.dto';
import { PublicOrdersService } from './public-orders.service';

// Pedir desde la página pública (sin sesión)
@Controller('public')
export class PublicOrdersController {
  constructor(private readonly orders: PublicOrdersService) {}

  // El mismo límite que reservar: 20 por minuto por IP (las pruebas e2e lo
  // suben con THROTTLE_LIMIT)
  @Throttle({
    default: {
      limit: () => Number(process.env.THROTTLE_LIMIT) || 20,
      ttl: 60000,
    },
  })
  @Post(':slug/orders')
  create(@Param('slug') slug: string, @Body() dto: CreateOrderDto) {
    return this.orders.create(slug, dto);
  }
}
