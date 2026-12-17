import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { MAX_PRODUCT_LINES } from '../../availability/booking-limits';
import { ProductLineDto } from '../../products/dto/product-line.dto';

// Un pedido solo de productos desde la página pública (docs/plan-productos.md,
// PR 3a-2): los mismos datos del cliente que una reserva, sin hora
export class CreateOrderDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Elige al menos un producto' })
  @ArrayMaxSize(MAX_PRODUCT_LINES, {
    message: `Puedes pedir hasta ${MAX_PRODUCT_LINES} productos distintos`,
  })
  @ValidateNested({ each: true })
  @Type(() => ProductLineDto)
  products: ProductLineDto[];

  @IsString()
  @MinLength(2)
  name: string;

  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  email: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
