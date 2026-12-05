type Categorized = {
  category: string | null;
  // opcional: un backend anterior a las subcategorías no lo manda
  subcategories?: string[];
};

// Una categoría con sus servicios directos y sus subcategorías
export type CategoryNode<T> = {
  name: string;
  path: string[]; // desde la categoría de arriba hasta esta
  services: T[];
  children: CategoryNode<T>[];
};

// Categoría y subcategorías de un servicio, en orden; vacío si no tiene
export const categoryPath = (s: Categorized): string[] =>
  s.category ? [s.category, ...(s.subcategories ?? [])] : [];

// Arma el árbol de categorías en el orden en que aparece cada una (en cada
// nivel); los servicios sin categoría van al final, bajo `fallback` (ej.
// "Otros")
export function categoryTree<T extends Categorized>(
  services: T[],
  fallback: string,
): CategoryNode<T>[] {
  const root: CategoryNode<T> = {
    name: "",
    path: [],
    services: [],
    children: [],
  };
  const childOf = (node: CategoryNode<T>, name: string) => {
    let child = node.children.find((c) => c.name === name);
    if (!child) {
      child = { name, path: [...node.path, name], services: [], children: [] };
      node.children.push(child);
    }
    return child;
  };
  const uncategorized: T[] = [];
  for (const s of services) {
    const path = categoryPath(s);
    if (path.length === 0) uncategorized.push(s);
    else path.reduce(childOf, root).services.push(s);
  }
  // si un negocio tiene una categoría llamada igual que `fallback`, se juntan
  if (uncategorized.length)
    childOf(root, fallback).services.push(...uncategorized);
  return root.children;
}

// Todos los servicios de una categoría, también los de sus subcategorías
export const allServices = <T>(node: CategoryNode<T>): T[] => [
  ...node.services,
  ...node.children.flatMap(allServices),
];

// Las categorías con servicios propios, en orden (cada una antes que sus
// subcategorías): para listarlas una tras otra con su camino completo
export const flattenTree = <T>(nodes: CategoryNode<T>[]): CategoryNode<T>[] =>
  nodes.flatMap((n) => [
    ...(n.services.length ? [n] : []),
    ...flattenTree(n.children),
  ]);

// Los servicios en el orden del árbol: cada categoría con sus servicios y
// después sus subcategorías. Armar el árbol de nuevo con esta lista lo deja
// igual, así que mover algo en el árbol y aplanarlo da el orden a guardar
export const treeOrder = <T>(nodes: CategoryNode<T>[]): T[] =>
  nodes.flatMap(allServices);

// Mueve un servicio (`kind` "service") o una subcategoría ("category") un
// lugar dentro de la categoría `path` ([] = las categorías de arriba) y
// devuelve la lista de servicios en el orden nuevo. La de `fallback` (los sin
// categoría) siempre queda al final: categoryTree la pone ahí
export function moveInTree<T extends Categorized>(
  services: T[],
  fallback: string,
  path: string[],
  kind: "service" | "category",
  index: number,
  delta: -1 | 1,
): T[] {
  const root: CategoryNode<T> = {
    name: "",
    path: [],
    services: [],
    children: categoryTree(services, fallback),
  };
  const node = path.reduce<CategoryNode<T> | undefined>(
    (n, name) => n?.children.find((c) => c.name === name),
    root,
  );
  if (!node) return services;
  const list: unknown[] = kind === "service" ? node.services : node.children;
  // la de los sin categoría no se mueve ni se pasa
  const fixed =
    path.length === 0 &&
    kind === "category" &&
    services.some((s) => !s.category)
      ? 1
      : 0;
  const target = index + delta;
  const end = list.length - fixed;
  if (index < 0 || index >= end || target < 0 || target >= end) return services;
  [list[index], list[target]] = [list[target], list[index]];
  return treeOrder(root.children);
}
