import { BadRequestException } from '@nestjs/common';

// Reglas que comparten servicios y productos (los dos se ordenan en
// categorías y subcategorías y tienen descripción)

// Las subcategorías van dentro de una categoría: sin ella no hay dónde
// ponerlas. `item` es lo que se edita, para el mensaje ("el servicio")
export function categoryPath(
  category: string | null,
  subcategories: string[],
  item: string,
) {
  if (category === null && subcategories.length > 0) {
    throw new BadRequestException(
      `Para usar subcategorías, ${item} necesita una categoría`,
    );
  }
  return { category, subcategories };
}

// undefined = no se modifica; vacío o solo espacios = se borra (null)
export function normalizeText(value: string | null | undefined) {
  if (value === undefined) return undefined;
  return value?.trim() || null;
}

// Al editar: lo que no viene se toma de lo guardado, y quitar la categoría
// quita también las subcategorías. Sin cambios de categoría, {}
export function updatedCategoryPath(
  current: { category: string | null; subcategories: string[] },
  category: string | null | undefined,
  subcategories: string[] | null | undefined,
  item: string,
) {
  if (category === undefined && subcategories === undefined) return {};
  const newCategory =
    category === undefined
      ? current.category
      : (normalizeText(category) ?? null);
  return categoryPath(
    newCategory,
    subcategories !== undefined
      ? (subcategories ?? [])
      : newCategory === null
        ? []
        : current.subcategories,
    item,
  );
}
