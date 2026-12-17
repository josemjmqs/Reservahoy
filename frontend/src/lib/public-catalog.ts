import { allServices, categoryTree, type CategoryNode } from "@/lib/services";
import type { PublicBusiness } from "@/lib/types";

// El árbol de categorías de la página pública y cuántas columnas ocupa: lo
// arma ServicePicker. Sus hojas son servicios o productos (solo en una demo,
// hasta el 2e-3 de docs/plan-productos.md); una categoría trae solo de una
// clase

export type PublicService = PublicBusiness["services"][number];
export type PublicProduct = NonNullable<PublicBusiness["products"]>[number];
// Lo que va en una categoría: un servicio o un producto, con su tipo
export type PublicEntry =
  | { kind: "service"; item: PublicService }
  | { kind: "product"; item: PublicProduct };
export type PublicNode = CategoryNode<PublicEntry>;
type Node = PublicNode;

// Los servicios sin categoría van en "Otros", al final de las categorías. En
// cualquier nivel pasa lo mismo: si una categoría tiene servicios propios y
// además subcategorías, los suyos van en una subcategoría "Otros", al final
// de sus botones (así un nivel muestra servicios o botones, no las dos cosas).
// Una que se llame "Otros" se junta con ella, como arriba. Los productos se
// arman igual, con los sin categoría en "Productos"
const OTHERS = "Otros";
const PRODUCTS = "Productos";
function catalogTree<T extends PublicService | PublicProduct>(
  items: T[],
  fallback: string,
): CategoryNode<T>[] {
  const fold = (node: CategoryNode<T>): CategoryNode<T> => {
    if (!node.services.length || !node.children.length)
      return { ...node, children: node.children.map(fold) };
    const own = node.children.find((c) => c.name === OTHERS);
    const others: CategoryNode<T> = own
      ? { ...own, services: [...node.services, ...own.services] }
      : {
          name: OTHERS,
          path: [...node.path, OTHERS],
          services: node.services,
          children: [],
        };
    const children = own
      ? node.children.map((c) => (c === own ? others : c))
      : [...node.children, others];
    return { ...node, services: [], children: children.map(fold) };
  };
  return categoryTree(items, fallback).map(fold);
}

// Las hojas de un árbol, con su tipo. Los caminos de los productos llevan una
// marca al comienzo, para no juntarse con una categoría de servicios del mismo
// nombre (los botones y los paneles se identifican por su camino; el camino
// que se muestra empieza en el segundo nivel, sin la marca)
const PRODUCT_MARK = "\u0000";
function tagged<T>(
  node: CategoryNode<T>,
  entry: (item: T) => PublicEntry,
  mark = "",
): Node {
  const [first, ...rest] = node.path;
  return {
    name: node.name,
    path: [`${mark}${first}`, ...rest],
    services: node.services.map(entry),
    children: node.children.map((c) => tagged(c, entry, mark)),
  };
}

// Las categorías principales: las de servicios y después las de productos
export function publicTree(
  services: PublicService[],
  products: PublicProduct[] = [],
): Node[] {
  return [
    ...catalogTree(services, OTHERS).map((n) =>
      tagged(n, (item) => ({ kind: "service", item })),
    ),
    ...catalogTree(products, PRODUCTS).map((n) =>
      tagged(n, (item) => ({ kind: "product", item }), PRODUCT_MARK),
    ),
  ];
}

// Qué trae una categoría (todas sus hojas, a cualquier profundidad, son de la
// misma clase)
export const nodeKind = (node: Node): PublicEntry["kind"] =>
  allServices(node)[0]?.kind ?? "service";

// Columnas de los servicios en una pantalla grande: hasta tres, según la lista
// más larga (como mínimo dos); 0 si no hay botones de categorías (una sola
// categoría sin subcategorías, o ninguna): ahí va en la columna angosta
export function serviceColumns(
  services: PublicService[],
  products: PublicProduct[] = [],
) {
  const tree = publicTree(services, products);
  if (tree.length < 2 && !tree.some((node) => node.children.length > 0))
    return 0;
  const longest = (nodes: Node[]): number =>
    Math.max(
      0,
      ...nodes.map((n) => Math.max(n.services.length, longest(n.children))),
    );
  return Math.min(Math.max(longest(tree), 2), 3);
}
