import { allServices, categoryTree, type CategoryNode } from "@/lib/services";
import type { PublicBusiness } from "@/lib/types";

// El árbol de categorías de la página pública y cuántas columnas ocupa: lo
// arma ServicePicker. Sus hojas son servicios o productos (solo en una demo,
// para ver, hasta el 2e de docs/plan-productos.md); una categoría trae solo de
// una clase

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
// Una que se llame "Otros" se junta con ella, como arriba
const OTHERS = "Otros";
type ServiceNode = CategoryNode<PublicService>;
function serviceTree(services: PublicService[]): ServiceNode[] {
  const fold = (node: ServiceNode): ServiceNode => {
    if (!node.services.length || !node.children.length)
      return { ...node, children: node.children.map(fold) };
    const own = node.children.find((c) => c.name === OTHERS);
    const others: ServiceNode = own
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
  return categoryTree(services, OTHERS).map(fold);
}

// Las hojas de un árbol de servicios, con su tipo
const withServices = (node: ServiceNode): Node => ({
  ...node,
  services: node.services.map((item) => ({ kind: "service", item })),
  children: node.children.map(withServices),
});

// Productos para ver (solo en una demo, mientras los clientes no puedan
// sumarlos a la reserva: docs/plan-productos.md, 2e): una categoría principal
// por cada categoría de los productos, después de las de servicios, sin
// subcategorías (los sin categoría, en "Productos"). Su camino lleva una marca
// para no juntarse con una categoría de servicios del mismo nombre
const PRODUCTS = "Productos";
function productNodes(products: PublicProduct[]): Node[] {
  const groups = new Map<string, PublicProduct[]>();
  for (const p of products) {
    const name = p.category ?? PRODUCTS;
    groups.set(name, [...(groups.get(name) ?? []), p]);
  }
  return [...groups].map(([name, items]) => ({
    name,
    path: [`\u0000${name}`],
    services: items.map((item) => ({ kind: "product", item })),
    children: [],
  }));
}

// Las categorías principales: las de servicios y después las de productos
export function publicTree(
  services: PublicService[],
  products: PublicProduct[] = [],
): Node[] {
  return [
    ...serviceTree(services).map(withServices),
    ...productNodes(products),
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
