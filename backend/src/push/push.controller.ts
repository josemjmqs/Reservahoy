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
  DeletePushSubscriptionDto,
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

  @Delete('subscriptions')
  unsubscribe(
    @Request() req: AuthenticatedRequest,
    @Body() dto: DeletePushSubscriptionDto,
  ) {
    return this.push.unsubscribe(req.user.userId, dto.endpoint);
  }
}
