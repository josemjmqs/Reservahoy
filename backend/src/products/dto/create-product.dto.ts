import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import {
  SERVICE_CATEGORY_MAX,
  SERVICE_DESCRIPTION_MAX,
  SERVICE_NAME_MAX,
  SERVICE_SUBCATEGORIES_MAX,
} from '../../services/dto/create-service.dto';

// Mismos largos y niveles que un servicio: los dos se muestran igual
export const PRODUCT_NAME_MAX = SERVICE_NAME_MAX;
export const PRODUCT_DESCRIPTION_MAX = SERVICE_DESCRIPTION_MAX;
// Bajo el máximo de un entero de PostgreSQL (si no, 500 en vez de 400)
export const PRODUCT_PRICE_MAX = 99_999_999;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// Reglas del nombre y del precio, también para editar (UpdateProductDto,
// donde no pueden quedar en null)
export const NameRules = () =>
  applyDecorators(
    // Se quitan los espacios antes de validar: "  " no es un nombre
    Transform(trim),
    IsString({ message: 'El nombre es obligatorio' }),
    MinLength(2, { message: 'El nombre debe tener al menos 2 caracteres' }),
    MaxLength(PRODUCT_NAME_MAX, {
      message: `El nombre puede tener hasta ${PRODUCT_NAME_MAX} caracteres`,
    }),
  );

// Obligatorio: un producto sin precio no se puede pedir (docs/plan-productos.md)
export const PriceRules = () =>
  applyDecorators(
    IsInt({ message: 'El precio debe ser un número entero de pesos' }),
    Min(1, { message: 'El precio debe ser mayor que $0' }),
    Max(PRODUCT_PRICE_MAX, { message: 'El precio es demasiado alto' }),
  );

export class CreateProductDto {
  @NameRules()
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(PRODUCT_DESCRIPTION_MAX, {
    message: `La descripción puede tener hasta ${PRODUCT_DESCRIPTION_MAX} caracteres`,
  })
  description?: string | null;

  @PriceRules()
  price: number;

  @IsOptional()
  @IsString()
  @MaxLength(SERVICE_CATEGORY_MAX, {
    message: `La categoría puede tener hasta ${SERVICE_CATEGORY_MAX} caracteres`,
  })
  category?: string | null;

  // Niveles bajo la categoría, como en un servicio. Solo con categoría: lo
  // revisa ProductsService (al editar puede venir solo uno de los dos)
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    Array.isArray(value)
      ? value.map((v) => (typeof v === 'string' ? v.trim() : v))
      : value,
  )
  @IsArray()
  @ArrayMaxSize(SERVICE_SUBCATEGORIES_MAX, {
    message: `Puede haber hasta ${SERVICE_SUBCATEGORIES_MAX} niveles de subcategorías`,
  })
  @IsString({ each: true })
  @MinLength(1, {
    each: true,
    message: 'Las subcategorías no pueden quedar vacías',
  })
  @MaxLength(SERVICE_CATEGORY_MAX, {
    each: true,
    message: `Cada subcategoría puede tener hasta ${SERVICE_CATEGORY_MAX} caracteres`,
  })
  subcategories?: string[] | null;
}
