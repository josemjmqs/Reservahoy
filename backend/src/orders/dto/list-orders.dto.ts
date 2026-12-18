import type { OrderStatus } from '@prisma/client';
import { IsIn, IsOptional } from 'class-validator';
import { PANEL_ORDER_STATUSES } from '../order-status';

export class ListOrdersDto {
  // Sin estado: los abiertos (recibidos y listos para retirar)
  @IsOptional()
  @IsIn(PANEL_ORDER_STATUSES)
  status?: OrderStatus;
}
