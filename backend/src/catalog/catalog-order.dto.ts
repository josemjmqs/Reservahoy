import { ArrayMaxSize, IsArray, IsString } from 'class-validator';

// Tope holgado para que una lista enorme no llegue a la base
export const CATALOG_ORDER_MAX = 1000;

// PUT /services/order y PUT /products/order
export class CatalogOrderDto {
  // Todos los servicios (o productos) del negocio, también los desactivados,
  // en el orden en que deben aparecer
  @IsArray()
  @ArrayMaxSize(CATALOG_ORDER_MAX)
  @IsString({ each: true })
  ids: string[];
}
