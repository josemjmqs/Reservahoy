import { ArrayMaxSize, IsArray, IsString } from 'class-validator';

// Tope holgado para que una lista enorme no llegue a la base
export const SERVICES_ORDER_MAX = 1000;

export class ReorderServicesDto {
  // Todos los servicios del negocio (también los desactivados), en el orden
  // en que deben aparecer
  @IsArray()
  @ArrayMaxSize(SERVICES_ORDER_MAX)
  @IsString({ each: true })
  ids: string[];
}
