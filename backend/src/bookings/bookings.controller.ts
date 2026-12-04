import { Body, Controller, Param, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { BookingsService } from './bookings.service';
import { CreateBookingDto } from './dto/create-booking.dto';

@Controller('public')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  // 20 por minuto por IP, menos que el límite general (60): una reserva con
  // cobro crea una order en Mercado Pago y retiene la hora 20 minutos. Las
  // pruebas e2e, que reservan muchas veces seguidas, suben THROTTLE_LIMIT y
  // con él este (se lee al llamar: al cargar este archivo aún no hay .env)
  @Throttle({
    default: {
      limit: () => Number(process.env.THROTTLE_LIMIT) || 20,
      ttl: 60000,
    },
  })
  @Post(':slug/bookings')
  create(@Param('slug') slug: string, @Body() dto: CreateBookingDto) {
    return this.bookings.create(slug, dto);
  }
}
