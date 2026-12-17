import { OrderStatus } from '@prisma/client';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateOrderStatusDto {
  @IsIn(Object.values(OrderStatus))
  status: OrderStatus;

  // Motivo opcional al cancelar (se ignora en los demás); el aviso al cliente
  // lo llevará (PR 3b)
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}
