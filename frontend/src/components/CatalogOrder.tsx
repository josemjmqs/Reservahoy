"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { Button } from "@/components/ui";
import { ArrowDownIcon, ArrowUpIcon } from "@/components/icons";
import {
  allServices,
  categoryTree,
  moveInTree,
  type CategoryNode,
} from "@/lib/services";

// Lo que se puede ordenar: servicios o productos
type Orderable = {
  id: string;
  name: string;
  active: boolean;
  category: string | null;
  subcategories?: string[];
};

type Move = {
  path: string[]; // categoría que contiene lo que se mueve ([] = arriba)
  kind: "service" | "category";
  index: number;
  count: number; // cuántos se pueden mover en esa lista
};

// Ordenar servicios (o productos) y sus categorías con flechas (sin
// arrastrar: en el celular arrastrar choca con el desplazamiento y con un
// lector de pantalla no se puede). Las categorías salen en el orden de su
// primer servicio, así que moverlas es mover sus servicios; se guarda todo
// junto con "Guardar orden"
export function CatalogOrder<T extends Orderable>({
  items,
  endpoint,
  noun,
  note,
  fallback,
  onDone,
}: {
  items: T[];
  endpoint: "/services/order" | "/products/order";
  noun: [one: string, many: string]; // "servicio", "servicios"
  note: string; // dónde se verá el orden
  fallback: string; // nombre del grupo de los sin categoría (siempre al final)
  onDone: (saved: T[] | null) => void; // null = cancelado
}) {
  const [order, setOrder] = useState(items);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  // Tras mover, el foco sigue en la misma flecha (o en la otra si llegó al borde)
  const focusAfterMove = useRef<{ key: string; dir: "up" | "down" } | null>(
    null,
  );

  useEffect(() => {
    const next = focusAfterMove.current;
    if (!next) return;
    focusAfterMove.current = null;
    const button = (dir: string) =>
      listRef.current?.querySelector<HTMLButtonElement>(
        `[data-move="${CSS.escape(`${next.key}|${dir}`)}"]`,
      );
    const same = button(next.dir);
    (same && !same.disabled
      ? same
      : button(next.dir === "up" ? "down" : "up")
    )?.focus();
  }, [order]);

  const tree = categoryTree(order, fallback);
  const hasCategories = order.some((s) => s.category);
  const hasUncategorized = order.some((s) => !s.category);
  const changed = order.some((s, i) => s.id !== items[i]?.id);

  function move(m: Move, key: string, delta: -1 | 1) {
    focusAfterMove.current = { key, dir: delta < 0 ? "up" : "down" };
    setOrder((o) => moveInTree(o, fallback, m.path, m.kind, m.index, delta));
  }

  async function save() {
    if (!changed) return onDone(null);
    setError("");
    setSaving(true);
    try {
      const saved = await api<T[]>(endpoint, {
        method: "PUT",
        body: JSON.stringify({ ids: order.map((s) => s.id) }),
      });
      onDone(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
      setSaving(false);
    }
  }

  const arrows = (m: Move, key: string, label: string) =>
    m.count > 1 && (
      <div className="flex shrink-0 gap-1">
        {(["up", "down"] as const).map((dir) => {
          const delta = dir === "up" ? -1 : 1;
          const Icon = dir === "up" ? ArrowUpIcon : ArrowDownIcon;
          return (
            <Button
              key={dir}
              type="button"
              variant="secondary"
              data-move={`${key}|${dir}`}
              aria-label={`${dir === "up" ? "Subir" : "Bajar"} ${label}`}
              title={dir === "up" ? "Subir" : "Bajar"}
              disabled={
                saving ||
                (dir === "up" ? m.index === 0 : m.index === m.count - 1)
              }
              onClick={() => move(m, key, delta)}
              className="flex h-10 w-10 items-center justify-center p-0 sm:h-8 sm:w-8"
            >
              <Icon className="h-5 w-5 sm:h-4 sm:w-4" />
            </Button>
          );
        })}
      </div>
    );

  const serviceRows = (node: CategoryNode<T>) =>
    node.services.map((s, index) => (
      <li key={s.id} className="flex min-w-0 items-center gap-2 py-1.5">
        <span className="min-w-0 flex-1 break-words text-sm">
          {s.name}
          {!s.active && (
            <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-amber-800">
              Desactivado
            </span>
          )}
        </span>
        {arrows(
          {
            path: node.path,
            kind: "service",
            index,
            count: node.services.length,
          },
          `s:${s.id}`,
          s.name,
        )}
      </li>
    ));

  // Una categoría: su nombre con flechas y, debajo, sus servicios y después
  // sus subcategorías (como en la página pública)
  const categoryItem = (
    node: CategoryNode<T>,
    index: number,
    count: number,
    parent: string[],
  ) => {
    const isFallback =
      parent.length === 0 && hasUncategorized && index === count;
    const total = allServices(node).length;
    return (
      <li key={node.path.join("\u0000")} className="min-w-0">
        <div className="flex min-w-0 items-center gap-2 py-1.5">
          <p className="min-w-0 flex-1 break-words text-sm font-semibold text-ink">
            {node.name}{" "}
            <span className="text-xs font-normal whitespace-nowrap text-muted">
              {total} {total === 1 ? noun[0] : noun[1]}
            </span>
          </p>
          {!isFallback &&
            arrows(
              { path: parent, kind: "category", index, count },
              `c:${node.path.join("\u0000")}`,
              `la categoría ${node.name}`,
            )}
        </div>
        <ul className="ml-1.5 min-w-0 border-l border-line pl-2.5 sm:ml-2 sm:pl-4">
          {serviceRows(node)}
          {categoryItems(node.children, node.path)}
        </ul>
      </li>
    );
  };

  const categoryItems = (nodes: CategoryNode<T>[], parent: string[]) => {
    // los sin categoría van siempre al final y no cuentan para mover
    const count =
      parent.length === 0 && hasUncategorized ? nodes.length - 1 : nodes.length;
    return nodes.map((n, i) => categoryItem(n, i, count, parent));
  };

  return (
    <div>
      <p className="mb-3 text-sm text-muted">
        Usa las flechas para cambiar el orden
        {hasCategories ? ` de las categorías y de los ${noun[1]}` : ""}. {note}
        {hasCategories && hasUncategorized
          ? ` Los ${noun[1]} sin categoría van al final, en "${fallback}".`
          : ""}
      </p>
      <div
        ref={listRef}
        className="rounded-card border border-line bg-white px-3 py-2 sm:px-4"
      >
        <ul className="min-w-0">
          {hasCategories
            ? categoryItems(tree, [])
            : serviceRows(
                tree[0] ?? { name: "", path: [], services: [], children: [] },
              )}
        </ul>
      </div>

      {/* En el celular, los botones quedan fijos sobre la barra de navegación,
          como "Guardar horario": la lista puede ser más larga que la pantalla */}
      <div className="h-16 sm:hidden" />
      <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom,0px)+var(--tabbar-h))] z-10 border-t border-gray-200 bg-white px-4 py-3 sm:static sm:mt-4 sm:border-0 sm:bg-transparent sm:p-0">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-3 gap-y-2">
          <Button type="button" onClick={save} disabled={saving}>
            {saving ? "Guardando..." : "Guardar orden"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => onDone(null)}
            disabled={saving}
          >
            Cancelar
          </Button>
          {error && <p className="text-sm text-red-600">{error}</p>}
        </div>
      </div>
    </div>
  );
}
