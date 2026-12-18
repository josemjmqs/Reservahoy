import type { OrderStatus } from '@prisma/client';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PANEL_ORDER_STATUSES } from '../order-status';

export class UpdateOrderStatusDto {
  @IsIn(PANEL_ORDER_STATUSES)
  status: OrderStatus;

  // Motivo opcional al cancelar (se ignora en los demás); el aviso al cliente
  // lo llevará (PR 3b)
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}
