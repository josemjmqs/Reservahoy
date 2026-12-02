import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  SERVICE_CATEGORY_MAX,
  SERVICE_SUBCATEGORIES_MAX,
} from './create-service.dto';

const trimEach = ({ value }: { value: unknown }) =>
  Array.isArray(value)
    ? value.map((v) => (typeof v === 'string' ? v.trim() : v))
    : value;

// Un camino de categorías: la categoría y sus subcategorías, en orden
function CategoryPath() {
  const levels = SERVICE_SUBCATEGORIES_MAX + 1;
  return (target: object, property: string) => {
    for (const decorator of [
      Transform(trimEach),
      IsArray(),
      ArrayMinSize(1, { message: 'Falta la categoría' }),
      ArrayMaxSize(levels, {
        message: `Una categoría puede tener hasta ${levels} niveles`,
      }),
      IsString({ each: true }),
      MinLength(1, {
        each: true,
        message: 'El nombre de la categoría no puede quedar vacío',
      }),
      MaxLength(SERVICE_CATEGORY_MAX, {
        each: true,
        message: `La categoría puede tener hasta ${SERVICE_CATEGORY_MAX} caracteres`,
      }),
    ]) {
      decorator(target, property);
    }
  };
}

// Renombrar categorías: `path` es la categoría (o subcategoría) como está hoy
// y `newPath` el mismo camino con los nombres nuevos (mismo largo: lo revisa
// ServicesService). Ej. ["Cortes", "Hombre"] -> ["Cortes", "Caballero"]
export class RenameCategoryDto {
  @CategoryPath()
  path: string[];

  @CategoryPath()
  newPath: string[];
}
