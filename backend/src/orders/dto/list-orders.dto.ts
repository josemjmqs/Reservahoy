import { OrderStatus } from '@prisma/client';
import { IsIn, IsOptional } from 'class-validator';

export class ListOrdersDto {
  // Sin estado: los abiertos (recibidos y listos para retirar)
  @IsOptional()
  @IsIn(Object.values(OrderStatus))
  status?: OrderStatus;
}
