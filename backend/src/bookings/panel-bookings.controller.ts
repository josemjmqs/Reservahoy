import { Body, Controller, Post, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { BookingsService } from './bookings.service';
import { CreatePanelBookingDto } from './dto/create-panel-booking.dto';

interface AuthenticatedRequest {
  user: { userId: string; email: string };
}

// Crear una reserva desde la Agenda (docs/plan-reservas-panel.md). Va aquí y
// no en AgendaModule porque la crea BookingsService, como las de la página
// pública
@UseGuards(JwtAuthGuard)
@Controller('agenda/bookings')
export class PanelBookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post()
  create(
    @Request() req: AuthenticatedRequest,
    @Body() dto: CreatePanelBookingDto,
  ) {
    return this.bookings.createFromPanel(req.user.userId, dto);
  }
}
