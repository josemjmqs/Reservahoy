import { OmitType, PartialType } from '@nestjs/mapped-types';
import { IsBoolean, IsOptional, ValidateIf } from 'class-validator';
import { CreateProductDto, NameRules, PriceRules } from './create-product.dto';

// Todo es opcional. El nombre y el precio pueden no venir, pero no pueden ser
// null (la columna lo exige): PartialType los dejaría pasar con IsOptional,
// que también acepta null, y la base respondería 500 en vez de 400
const present = (_: object, value: unknown) => value !== undefined;

export class UpdateProductDto extends PartialType(
  OmitType(CreateProductDto, ['name', 'price'] as const),
) {
  @ValidateIf(present)
  @NameRules()
  name?: string;

  @ValidateIf(present)
  @PriceRules()
  price?: number;

  // Un producto no se borra (lo usarán reservas y pedidos): se desactiva con
  // active: false
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
