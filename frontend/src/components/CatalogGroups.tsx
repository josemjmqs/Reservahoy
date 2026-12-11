import type { ReactNode } from "react";
import { categoryTree, flattenTree } from "@/lib/services";

// Lista del panel de servicios o productos: una por categoría o subcategoría
// con algo adentro, cada una antes que sus subcategorías y con su camino
// completo (Cortes › Hombre) y cuántos trae. Sin ninguna categoría, una sola
// lista sin encabezados
export function CatalogGroups<
  T extends { id: string; category: string | null; subcategories?: string[] },
>({
  items,
  fallback,
  noun,
  renderRow,
}: {
  items: T[];
  fallback: string; // nombre del grupo de los sin categoría (al final)
  noun: [one: string, many: string]; // ["servicio", "servicios"]
  renderRow: (item: T) => ReactNode;
}) {
  const groups = flattenTree(categoryTree(items, fallback));
  const showHeaders = items.some((i) => i.category);
  return groups.map(({ path, services: group }) => (
    <section key={path.join(" › ")} className="mb-6">
      {showHeaders && (
        <h2 className="mb-2 flex flex-wrap items-baseline gap-x-2 text-sm font-semibold text-gray-900">
          <span className="min-w-0 break-words">
            {/* las categorías de arriba, más suaves */}
            {path.slice(0, -1).map((name, i) => (
              <span key={i} className="font-normal text-gray-500">
                {name} ›{" "}
              </span>
            ))}
            {path.at(-1)}
          </span>
          <span className="text-xs font-normal text-gray-500">
            {group.length} {group.length === 1 ? noun[0] : noun[1]}
          </span>
        </h2>
      )}
      <ul className="divide-y divide-gray-200 rounded-card border border-line bg-white">
        {group.map(renderRow)}
      </ul>
    </section>
  ));
}
