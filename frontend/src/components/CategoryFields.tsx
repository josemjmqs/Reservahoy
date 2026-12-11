"use client";

import { Field } from "@/components/ui";
import { CategoryInput } from "@/components/CategoryInput";

// Iguales que en el backend (create-service.dto.ts; los productos usan los mismos)
export const CATEGORY_MAX = 40; // también cada subcategoría
export const SUBCATEGORIES_MAX = 4;

export type CategoryValue = {
  category: string;
  subcategories: string[]; // puede terminar en vacías: se cortan al guardar
};

// Categoría y subcategorías hasta la primera vacía (lo que viene después de
// una vacía no se ve en el formulario)
export function formPath(value: CategoryValue): string[] {
  const path: string[] = [];
  for (const name of [value.category, ...value.subcategories]) {
    if (!name.trim()) break;
    path.push(name.trim());
  }
  return path;
}

// Categoría y subcategorías de un servicio o un producto, para ir dentro de
// una grilla de 3 columnas desde `sm` (la del formulario). Cada subcategoría
// aparece cuando se escribió la anterior, con las que ya existen en ese nivel
// como sugerencias
export function CategoryFields({
  value,
  onChange,
  paths,
  hint,
  placeholder,
  subPlaceholder,
}: {
  value: CategoryValue;
  onChange: (patch: Partial<CategoryValue>) => void;
  paths: string[][]; // categoría y subcategorías de los que ya existen
  hint: string;
  placeholder: string;
  subPlaceholder: string; // la primera subcategoría
}) {
  // Sugerencias de un nivel: las que ya existen dentro de `parent`
  const optionsIn = (parent: string[]) => [
    ...new Set(
      paths
        .filter(
          (p) => p.length > parent.length && parent.every((n, i) => p[i] === n),
        )
        .map((p) => p[parent.length]),
    ),
  ];
  const path = [value.category, ...value.subcategories].map((n) => n.trim());
  const levels: number[] = [];
  for (let i = 0; i < SUBCATEGORIES_MAX && path[i]; i++) levels.push(i);
  const setSub = (i: number, name: string) => {
    const subcategories = [...value.subcategories];
    subcategories[i] = name;
    onChange({ subcategories });
  };
  return (
    <>
      <Field label="Categoría" hint={hint}>
        <CategoryInput
          value={value.category}
          onChange={(category) => onChange({ category })}
          options={optionsIn([])}
          placeholder={placeholder}
          maxLength={CATEGORY_MAX}
        />
      </Field>
      {levels.length > 0 && (
        // en su propia fila: la de la categoría ya está llena
        <div className="grid grid-cols-1 gap-3 sm:col-span-3 sm:grid-cols-3">
          {levels.map((i) => (
            <Field
              key={i}
              label="Subcategoría"
              hint={`Opcional, dentro de ${path.slice(0, i + 1).join(" › ")}`}
            >
              <CategoryInput
                value={value.subcategories[i] ?? ""}
                onChange={(name) => setSub(i, name)}
                options={optionsIn(path.slice(0, i + 1))}
                placeholder={i === 0 ? subPlaceholder : undefined}
                maxLength={CATEGORY_MAX}
              />
            </Field>
          ))}
        </div>
      )}
    </>
  );
}
