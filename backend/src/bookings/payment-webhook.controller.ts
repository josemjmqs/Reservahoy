import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  Query,
} from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ChargesService } from './charges.service';

// Aviso de Mercado Pago de un cobro (docs/plan-pagos.md). Llega a la
// aplicación de Reservahoy por los cobros de todos los negocios, con
// `?data.id=<order>&type=order` en la dirección y la firma en x-signature.
// Sin DTO: el ValidationPipe rechazaría los campos que no conoce, y Mercado
// Pago manda varios. Sin límite por IP: los avisos llegan desde pocas
// direcciones de Mercado Pago, y la firma basta
@Controller('payments')
export class PaymentWebhookController {
  constructor(private readonly charges: ChargesService) {}

  @Post('webhook')
  @HttpCode(200)
  @SkipThrottle()
  async webhook(
    @Query() query: Record<string, unknown>,
    @Body() body: unknown,
    @Headers('x-signature') signature?: string,
    @Headers('x-request-id') requestId?: string,
  ) {
    const data = (body as { data?: { id?: unknown } } | null)?.data;
    const type = (body as { type?: unknown } | null)?.type;
    await this.charges.webhook(text(query.type) ?? text(type), {
      signature,
      requestId,
      dataId: text(query['data.id']) ?? text(data?.id),
    });
    return { ok: true };
  }
}

const text = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
