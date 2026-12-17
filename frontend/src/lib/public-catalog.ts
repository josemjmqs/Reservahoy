import { categoryTree, type CategoryNode } from "@/lib/services";
import type { PublicBusiness } from "@/lib/types";

// El árbol de categorías de la página pública (servicios y, en una demo,
// productos para ver) y cuántas columnas ocupa: lo arma ServicePicker

export type PublicService = PublicBusiness["services"][number];
export type PublicProduct = NonNullable<PublicBusiness["products"]>[number];
export type PublicNode = CategoryNode<PublicService>;
type Node = PublicNode;

// Los servicios sin categoría van en "Otros", al final de las categorías. En
// cualquier nivel pasa lo mismo: si una categoría tiene servicios propios y
// además subcategorías, los suyos van en una subcategoría "Otros", al final
// de sus botones (así un nivel muestra servicios o botones, no las dos cosas).
// Una que se llame "Otros" se junta con ella, como arriba
const OTHERS = "Otros";
export function publicTree(services: PublicService[]): Node[] {
  const fold = (node: Node): Node => {
    if (!node.services.length || !node.children.length)
      return { ...node, children: node.children.map(fold) };
    const own = node.children.find((c) => c.name === OTHERS);
    const others: Node = own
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

// Productos para ver (solo en una demo, mientras los clientes no puedan
// sumarlos a la reserva: docs/plan-productos.md, 2e): una categoría principal
// por cada categoría de los productos, después de las de servicios, sin
// subcategorías (los sin categoría, en "Productos"). Su camino lleva una marca
// para no juntarse con una categoría de servicios del mismo nombre
const PRODUCTS = "Productos";
export type ProductGroup = {
  name: string;
  path: string[];
  products: PublicProduct[];
};
export function productGroups(products: PublicProduct[]): ProductGroup[] {
  const groups = new Map<string, PublicProduct[]>();
  for (const p of products) {
    const name = p.category ?? PRODUCTS;
    groups.set(name, [...(groups.get(name) ?? []), p]);
  }
  return [...groups].map(([name, items]) => ({
    name,
    path: [`\u0000${name}`],
    products: items,
  }));
}

// Columnas de los servicios en una pantalla grande: hasta tres, según la lista
// más larga (como mínimo dos); 0 si no hay botones de categorías (una sola
// categoría sin subcategorías, o ninguna): ahí va en la columna angosta
export function serviceColumns(
  services: PublicService[],
  products: PublicProduct[] = [],
) {
  const tree = publicTree(services);
  const groups = productGroups(products);
  if (
    tree.length + groups.length < 2 &&
    !tree.some((node) => node.children.length > 0)
  )
    return 0;
  const longest = (nodes: Node[]): number =>
    Math.max(
      0,
      ...nodes.map((n) => Math.max(n.services.length, longest(n.children))),
    );
  const longestGroup = Math.max(0, ...groups.map((g) => g.products.length));
  return Math.min(Math.max(longest(tree), longestGroup, 2), 3);
}
