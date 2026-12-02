import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  PushEndpointDto,
  PushSubscriptionDto,
} from './dto/push-subscription.dto';
import { PushService } from './push.service';

interface AuthenticatedRequest {
  user: { userId: string; email: string };
}

// Avisos en el teléfono: cada miembro activa o quita los de sus equipos. Qué
// reservas le llegan sigue a su preferencia de correo (newBookingsScope)
@UseGuards(JwtAuthGuard)
@Controller('push')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get('key')
  key() {
    return this.push.publicKey();
  }

  @Post('subscriptions')
  @HttpCode(200)
  subscribe(
    @Request() req: AuthenticatedRequest,
    @Body() dto: PushSubscriptionDto,
  ) {
    return this.push.subscribe(req.user.userId, dto);
  }

  // El panel la llama al abrirse con los avisos activos en ese equipo
  @Post('subscriptions/renew')
  @HttpCode(200)
  renew(@Request() req: AuthenticatedRequest, @Body() dto: PushEndpointDto) {
    return this.push.renew(req.user.userId, dto.endpoint);
  }

  @Delete('subscriptions')
  unsubscribe(
    @Request() req: AuthenticatedRequest,
    @Body() dto: PushEndpointDto,
  ) {
    return this.push.unsubscribe(req.user.userId, dto.endpoint);
  }
}
