import { IsInt, IsString, Max, Min } from 'class-validator';
import { MAX_PRODUCT_QUANTITY } from '../../availability/booking-limits';

// Un producto con su cantidad, sumado a una reserva o en un pedido
export class ProductLineDto {
  @IsString()
  productId: string;

  @IsInt({ message: 'La cantidad debe ser un número entero' })
  @Min(1, { message: 'La cantidad debe ser al menos 1' })
  @Max(MAX_PRODUCT_QUANTITY, {
    message: `Puedes pedir hasta ${MAX_PRODUCT_QUANTITY} unidades de cada producto`,
  })
  quantity: number;
}
