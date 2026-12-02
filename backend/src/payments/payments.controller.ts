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
import { ConnectDto } from './dto/connect.dto';
import { PaymentsService } from './payments.service';

interface AuthenticatedRequest {
  user: { userId: string; email: string };
}

// Cuenta de Mercado Pago del negocio (solo un dueño). Terminar la conexión es
// un POST que hace el panel, nunca un GET al que Mercado Pago vuelva directo:
// la demo es de solo lectura porque solo deja pasar los GET
@UseGuards(JwtAuthGuard)
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Get('account')
  account(@Request() req: AuthenticatedRequest) {
    return this.payments.account(req.user.userId);
  }

  @Post('connect/start')
  @HttpCode(200)
  start(@Request() req: AuthenticatedRequest) {
    return this.payments.start(req.user.userId);
  }

  @Post('connect')
  @HttpCode(200)
  connect(@Request() req: AuthenticatedRequest, @Body() dto: ConnectDto) {
    return this.payments.connect(req.user.userId, dto.code, dto.state);
  }

  @Delete('account')
  disconnect(@Request() req: AuthenticatedRequest) {
    return this.payments.disconnect(req.user.userId);
  }
}
