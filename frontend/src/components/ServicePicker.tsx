"use client";

import { useEffect, useRef, useState } from "react";
import { ServiceThumb } from "@/components/ServiceThumb";
import {
  centerInView,
  revealInView,
  smoothScrollBy,
} from "@/lib/center-in-view";
import { publicDuration } from "@/lib/format";
import { allServices, categoryTree, type CategoryNode } from "@/lib/services";
import type { PublicBusiness } from "@/lib/types";
import { countLabel } from "@/lib/vocabulary";

type PublicService = PublicBusiness["services"][number];
type PublicProduct = NonNullable<PublicBusiness["products"]>[number];
type Node = CategoryNode<PublicService>;

// Los servicios sin categoría van en "Otros", al final de las categorías. En
// cualquier nivel pasa lo mismo: si una categoría tiene servicios propios y
// además subcategorías, los suyos van en una subcategoría "Otros", al final
// de sus botones (así un nivel muestra servicios o botones, no las dos cosas).
// Una que se llame "Otros" se junta con ella, como arriba
const OTHERS = "Otros";
function publicTree(services: PublicService[]): Node[] {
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
type ProductGroup = { name: string; path: string[]; products: PublicProduct[] };
function productGroups(products: PublicProduct[]): ProductGroup[] {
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

// Desde lg, lo que va con el ancho de la grilla de servicios (ella y lo que se
// alinea con su borde) sale de la columna angosta de la página. Necesita
// --cols (serviceColumns) en él o más arriba. --w: columnas de 24rem (como la
// página en el celular) con 0.75rem entre ellas, nunca más que la pantalla
// menos 2rem a cada lado (a 1024 px, tres columnas de unos 310 px). Centrado
// con el margen (no con translate, que puede dejar el texto borroso)
export const WIDE_SECTION =
  "lg:ml-[calc(50%-var(--w)/2)] lg:w-[var(--w)] lg:[--w:min(calc(var(--cols)*24rem+(var(--cols)-1)*0.75rem),calc(100vw-4rem))]";

// Foco del teclado dentro de la tarjeta (que recorta lo que sobresale)
const focusRing =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-ring";

// Servicios de la página pública. Las categorías son botones (en filas que se
// acomodan al ancho); al tocar uno, su contenido aparece debajo de los botones
// y el botón queda marcado (tocarlo de nuevo lo cierra). El contenido repite la
// idea: sus servicios o sus subcategorías como botones (los servicios propios
// de una categoría con subcategorías van en su "Otros": publicTree), y así a
// cualquier profundidad. Los botones de las categorías principales, ya
// elegidos, van rellenos con el color del negocio; los de las subcategorías,
// con un tinte, así se ve qué nivel es cuál. Un servicio no se parece a una
// categoría: es una fila que termina siempre en el "+" que lo elige (o el
// check que lo quita).
// Tocar una fila con foto o descripción abre su detalle (la miniatura o la
// primera línea de la descripción dicen que hay más); una sin nada más que ver
// no hace nada al tocarla.
// En una pantalla grande (desde lg) la sección (título incluido) se sale de la
// columna angosta de la página y los servicios van uno al lado de otro, hasta
// tres por fila. Cada columna mide como mucho lo que la página en el celular.
// Con una sola categoría no hay botones para ella: se ve su contenido directo.
// `products` (solo en una demo) suma sus categorías como principales, para ver:
// sin "+", con un aviso de que todavía no se pueden sumar.
// Con `cardSelects` (según el rubro: kindFeatures, como en canchas) la tarjeta
// entera es el botón que elige el servicio (o lo quita): no hay detalle que
// abrir, la descripción se lee entera en la tarjeta y la foto queda en
// miniatura
export function ServicePicker({
  services,
  products = [],
  selectedIds,
  onToggle,
  maxReached = false,
  cardSelects = false,
  title,
  emptyText,
  serviceNoun,
}: {
  services: PublicService[];
  products?: PublicProduct[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  maxReached?: boolean; // ya se eligió el máximo: no se pueden sumar más
  cardSelects?: boolean; // tocar la tarjeta elige el servicio (kindFeatures)
  title: React.ReactNode; // el título de la sección, que se ensancha con la grilla
  emptyText: string; // sin servicios (según el rubro: lib/vocabulary.ts)
  serviceNoun: [string, string]; // "servicio(s)", "arriendo(s)": el conteo del panel
}) {
  // Por lista: si alguno tiene foto, los que no la tienen dejan ese espacio
  // vacío, así el texto queda alineado. Una lista sin fotos va sin ese espacio
  // (solo sería un margen). Cada servicio es su propia tarjeta, separada de las
  // demás; desde lg (con la sección ancha) van en una grilla y al abrirse una
  // crece hacia abajo sin mover a las de al lado
  const rows = (items: PublicService[]) => {
    const withThumbs = items.some((s) => s.imageUrl);
    return (
      <ul
        className={`flex flex-col gap-2 ${
          wide
            ? "lg:grid lg:grid-cols-[repeat(var(--cols),minmax(0,1fr))] lg:items-start lg:gap-3"
            : ""
        }`}
      >
        {items.map((s) => (
          <li
            key={s.id}
            className="overflow-hidden rounded-card border border-gray-200 bg-white"
          >
            <ServiceRow
              service={s}
              withThumb={withThumbs}
              selected={selectedIds.includes(s.id)}
              disabled={maxReached && !selectedIds.includes(s.id)}
              open={openId === s.id}
              // cerrar solo cierra este: el cierre llega después de deslizar
              // la página y en ese rato pudo abrirse otro
              onOpenChange={(o) =>
                setOpenId((cur) => (o ? s.id : cur === s.id ? null : cur))
              }
              onToggle={onToggle}
              cardSelects={cardSelects}
            />
          </li>
        ))}
      </ul>
    );
  };

  // Productos para ver: tarjetas como las de los servicios, sin "+" ni detalle
  // (la descripción va completa). Con foto en alguno, los demás dejan el
  // espacio, como en los servicios
  const productRows = (items: PublicProduct[]) => {
    const withThumbs = items.some((p) => p.imageUrl);
    return (
      <ul
        className={`flex flex-col gap-2 ${
          wide
            ? "lg:grid lg:grid-cols-[repeat(var(--cols),minmax(0,1fr))] lg:items-start lg:gap-3"
            : ""
        }`}
      >
        {items.map((p) => (
          <li
            key={p.id}
            className="flex items-center gap-3 rounded-card border border-gray-200 bg-white px-4 py-3"
          >
            {withThumbs && (
              <ServiceThumb src={p.imageUrl} blank className="h-12 w-12" />
            )}
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 font-medium text-gray-900">
                  {p.name}
                </span>
                <span className="shrink-0 font-semibold tabular-nums text-gray-900">
                  ${p.price.toLocaleString("es-CL")}
                </span>
              </span>
              {p.description && (
                <span className="block text-sm text-gray-500">
                  {p.description}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
    );
  };

  // Un solo servicio abierto a la vez (en cualquier categoría): su detalle trae
  // la foto, la descripción y el botón para elegirlo
  const [openId, setOpenId] = useState<string | null>(null);

  const tree = publicTree(services);
  const groups = productGroups(products);
  const columns = serviceColumns(services, products);
  const wide = columns > 0;
  // La primera categoría parte abierta: al entrar ya se ven servicios, y los
  // botones de las demás dicen qué más hay (sus subcategorías parten cerradas).
  // No mueve la página: solo abrir una tocándola la desplaza. En cada nivel hay
  // una sola abierta: se guarda el camino de la abierta más adentro (ej.
  // ["Cortes", "Hombre"])
  const [openPath, setOpenPath] = useState<string[]>(() =>
    tree.length + groups.length > 1 ? (tree[0] ?? groups[0]).path : [],
  );
  const isOpen = (path: string[]) =>
    path.every((name, i) => openPath[i] === name);
  // La categoría que se acaba de abrir, para mostrar lo que trae (null si se
  // cerró una)
  const justOpened = useRef<string[] | null>(null);
  // cerrar una categoría cierra también las de adentro
  const toggle = (path: string[]) => {
    const closing = isOpen(path);
    justOpened.current = closing ? null : path;
    setOpenPath(closing ? path.slice(0, -1) : path);
  };
  // Al abrir una categoría la página baja lo necesario para que se vea lo que
  // trae, sin que sus botones salgan de la pantalla. Corre después de que se
  // cierra la que estaba abierta, con las posiciones ya al día
  useEffect(() => {
    const path = justOpened.current;
    justOpened.current = null;
    if (!path) return;
    // los botones de ese nivel y lo que se abrió
    const block = document.getElementById(panelId(path))?.parentElement;
    if (block) revealInView(block);
  }, [openPath]);

  if (services.length === 0)
    return (
      <>
        {title}
        <p className="text-sm text-gray-600">{emptyText}</p>
      </>
    );

  // Un nivel: sus servicios o los botones de sus subcategorías, con el
  // contenido de la abierta debajo de ellos (que es otro nivel). El contenido
  // de una categoría principal va en un panel con fondo propio y su nombre de
  // título: así los botones principales quedan afuera, separados de los de
  // las subcategorías. `path`: el camino de la categoría abierta; desde el
  // segundo nivel va sin la principal (ya es el título del panel) sobre los
  // botones de sus subcategorías ("Cortes › Mujer"), así se lee dónde se está
  const level = (
    items: PublicService[],
    children: Node[],
    depth: number,
    path: string[],
    inPanel: boolean, // dentro del panel de la principal abierta
    // categorías de productos (solo en las principales: depth 0)
    showcase: ProductGroup[] = [],
  ) => {
    const open = children.find((child) => isOpen(child.path));
    const openGroup = showcase.find((g) => isOpen(g.path));
    return (
      <div className="flex flex-col gap-3">
        {items.length > 0 && rows(items)}
        {children.length + showcase.length > 0 && (
          <div>
            {path.length > 1 && (
              <p className="mb-2 text-sm text-gray-500">
                {path.slice(1).join(" › ")}
              </p>
            )}
            <ChipRow className={inPanel ? PANEL_ROW : TOP_ROW}>
              {children.map((child) => (
                <CategoryButton
                  key={child.name}
                  node={child}
                  sub={depth > 0}
                  open={isOpen(child.path)}
                  selectedIds={selectedIds}
                  onToggle={() => toggle(child.path)}
                />
              ))}
              {showcase.map((g) => (
                <CategoryButton
                  key={g.path[0]}
                  node={{
                    name: g.name,
                    path: g.path,
                    services: [],
                    children: [],
                  }}
                  sub={false}
                  open={isOpen(g.path)}
                  selectedIds={selectedIds}
                  onToggle={() => toggle(g.path)}
                />
              ))}
            </ChipRow>
            {openGroup && (
              <div id={panelId(openGroup.path)} className={TOP_PANEL}>
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3">
                  <h3 className="text-xl font-bold tracking-[-0.01em] text-gray-900 [font-stretch:80%]">
                    {openGroup.name}
                  </h3>
                  <span className="text-sm text-gray-500">
                    {countLabel(openGroup.products.length, [
                      "producto",
                      "productos",
                    ])}
                  </span>
                </div>
                <p className="mb-3 text-sm text-gray-600">
                  Todavía no se pueden sumar a la reserva en línea: pídelos al
                  llegar.
                </p>
                {productRows(openGroup.products)}
              </div>
            )}
            {open && (
              <div
                id={panelId(open.path)}
                className={depth === 0 ? TOP_PANEL : "mt-3"}
              >
                {depth === 0 && (
                  <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3">
                    <h3 className="text-xl font-bold tracking-[-0.01em] text-gray-900 [font-stretch:80%]">
                      {open.name}
                    </h3>
                    <span className="text-sm text-gray-500">
                      {countLabel(allServices(open).length, serviceNoun)}
                    </span>
                  </div>
                )}
                {level(
                  open.services,
                  open.children,
                  depth + 1,
                  open.path,
                  inPanel || depth === 0,
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      style={wide ? ({ "--cols": columns } as React.CSSProperties) : undefined}
      className={wide ? WIDE_SECTION : undefined}
    >
      {title}
      {/* con una sola categoría no hace falta un botón para ella */}
      {tree.length === 1 && groups.length === 0
        ? level(tree[0].services, tree[0].children, 1, [], false)
        : level([], tree, 0, [], false, groups)}
    </div>
  );
}

// Fila de botones de categorías (en cualquier nivel). En una pantalla táctil es
// una sola fila que se desliza de lado, así muchas categorías no ocupan media
// pantalla: va de borde a borde (anula el relleno de lo que la contiene) y se
// desvanece en el borde del lado donde hay más botones (`ChipRow`), lo que dice
// que se puede deslizar aunque el borde caiga entre dos botones. No ensancha la
// página: lo que no cabe se desliza dentro de ella. Con mouse se acomodan en
// varias filas (deslizar de lado no se descubre). Va con `relative`: el texto
// para lectores de pantalla de un botón (`sr-only`, absoluto) toma de
// referencia la fila, así uno que queda fuera de la vista se recorta con ella;
// si no, ensanchaba la página
const ROW =
  "relative flex flex-wrap gap-2 pointer-coarse:flex-nowrap pointer-coarse:overflow-x-auto pointer-coarse:[scrollbar-width:none] pointer-coarse:*:shrink-0 pointer-coarse:[&::-webkit-scrollbar]:hidden data-[fade=end]:[mask-image:linear-gradient(to_right,#000_calc(100%-3rem),transparent)] data-[fade=start]:[mask-image:linear-gradient(to_left,#000_calc(100%-3rem),transparent)] data-[fade=both]:[mask-image:linear-gradient(to_right,transparent,#000_3rem,#000_calc(100%-3rem),transparent)]";

// Marca en `data-fade` de qué lado de la fila hay botones fuera de la vista
// (start, end, both; nada si caben todos, como con mouse, que se acomodan en
// varias filas). Escribe en el DOM, sin estado: cambia con cada deslizamiento
function markFade(row: HTMLElement) {
  const start = row.scrollLeft > 1;
  const end = row.scrollLeft + row.clientWidth < row.scrollWidth - 1;
  const fade = start && end ? "both" : start ? "start" : end ? "end" : "";
  if (fade) row.dataset.fade = fade;
  else delete row.dataset.fade;
}

function ChipRow({
  className,
  children,
}: {
  className: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    const update = () => markFade(row);
    update();
    row.addEventListener("scroll", update, { passive: true });
    // al girar el teléfono o cargar la letra cambia lo que cabe
    const resize = new ResizeObserver(update);
    resize.observe(row);
    // con la letra ya cargada los botones cambian de ancho
    void document.fonts?.ready.then(update);
    return () => {
      row.removeEventListener("scroll", update);
      resize.disconnect();
    };
  }, []);
  // un botón cambia de ancho al elegir algo adentro (el número)
  useEffect(() => {
    if (ref.current) markFade(ref.current);
  });
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
// En el <main> (las principales, o las subcategorías de un negocio con una
// sola categoría)
const TOP_ROW = `${ROW} pointer-coarse:-mx-6 pointer-coarse:px-6`;
// Dentro del panel de la principal abierta (TOP_PANEL), con su mismo relleno
const PANEL_ROW = `${ROW} pointer-coarse:-mx-6 pointer-coarse:px-6 sm:pointer-coarse:-mx-4 sm:pointer-coarse:px-4 lg:pointer-coarse:-mx-5 lg:pointer-coarse:px-5`;

// Panel con el contenido de la categoría principal abierta: en el celular, una
// franja de borde a borde (como la del encabezado, anulando el relleno del
// <main>), así los servicios no pierden ancho; desde sm, una tarjeta que se sale
// un poco de la columna, y desde lg, del ancho de la sección
const TOP_PANEL =
  "-mx-6 mt-4 border-y border-brand/15 bg-brand/[0.07] px-6 py-5 sm:-mx-4 sm:rounded-sheet sm:border sm:px-4 lg:mx-0 lg:p-5";

// En la fila que se desliza, el botón tocado queda entero a la vista (con el
// mismo aire que el borde de lo que la contiene: su relleno)
function showInRow(button: HTMLElement) {
  const row = button.parentElement;
  if (!row || row.scrollWidth <= row.clientWidth) return;
  const gap = parseFloat(getComputedStyle(row).paddingLeft) || 24;
  const b = button.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  const left =
    b.left < r.left + gap
      ? b.left - r.left - gap
      : b.right > r.right - gap
        ? b.right - r.right + gap
        : 0;
  if (left !== 0) row.scrollBy({ left, behavior: "smooth" });
}

const panelId = (path: string[]) =>
  `category-${path.join("-").replace(/\W+/g, "-")}`;

// Botón de una categoría: abre su contenido debajo de los botones. Abierto, el
// de una categoría principal va relleno con el color del negocio y el de una
// subcategoría (`sub`) con un tinte y el borde del color; con algo elegido
// adentro muestra cuántos
function CategoryButton({
  node,
  sub,
  open,
  selectedIds,
  onToggle,
}: {
  node: Node;
  sub: boolean;
  open: boolean;
  selectedIds: string[];
  onToggle: () => void;
}) {
  const chosen = allServices(node).filter((s) =>
    selectedIds.includes(s.id),
  ).length;
  const solid = open && !sub;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={panelId(node.path)}
      onClick={(e) => {
        showInRow(e.currentTarget);
        onToggle();
      }}
      className={`inline-flex h-10 max-w-full min-w-0 items-center gap-2 rounded-control border px-4 font-bold tracking-[-0.01em] [font-stretch:80%] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ring ${
        sub ? "text-[0.9375rem]" : "text-base"
      } ${
        solid
          ? "border-brand bg-brand text-brand-fg"
          : open
            ? // --brand-ring directo: la variable del tema se resuelve en :root
              "border-brand-ring bg-brand/10 text-gray-900 shadow-[inset_0_0_0_1px_var(--brand-ring,#4f39f6)]"
            : "border-gray-200 bg-white text-gray-900 hover:border-gray-300 hover:bg-gray-50"
      }`}
    >
      <span className="min-w-0 truncate">{node.name}</span>
      {chosen > 0 && (
        <span
          className={`shrink-0 rounded-full px-1.5 py-0.5 text-xs font-semibold leading-none tabular-nums [font-stretch:100%] ${
            solid ? "bg-brand-fg text-brand" : "bg-brand text-brand-fg"
          }`}
        >
          {chosen}
          <span className="sr-only">
            {chosen === 1 ? " elegido" : " elegidos"}
          </span>
        </span>
      )}
    </button>
  );
}

function ServiceRow({
  service: s,
  withThumb,
  selected,
  disabled,
  open,
  onOpenChange,
  onToggle,
  cardSelects,
}: {
  service: PublicService;
  withThumb: boolean;
  selected: boolean;
  disabled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onToggle: (id: string) => void;
  cardSelects: boolean;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLButtonElement>(null);
  const detailId = `service-${s.id}`;

  // Dónde estaba la fila en la pantalla al tocarla (antes de centrarla), para
  // devolverla ahí al cerrar. Si no, con los últimos servicios el centrado baja
  // la página y al contraerse el detalle queda a la vista lo de abajo
  // (profesional, día y hora) en vez de la lista
  const topBeforeOpen = useRef<number | null>(null);
  // Cerrándose (deslizando de vuelta): un segundo toque en el "+" no vuelve a
  // elegir ni deshace lo que se acaba de elegir
  const closing = useRef(false);

  // Al abrirse, el servicio (fila y detalle) queda centrado en la pantalla. Corre
  // después de que se cierra el que estaba abierto, con las posiciones ya al día
  useEffect(() => {
    if (open && rowRef.current) {
      closing.current = false;
      topBeforeOpen.current = rowRef.current.getBoundingClientRect().top;
      centerInView(rowRef.current);
    }
  }, [open]);

  // Cerrar desde esta fila (la fila, el detalle, el "+" o el check) es abrir
  // al revés: al abrir aparece el detalle y la página se
  // desliza; al cerrar la página se desliza de vuelta, con el detalle todavía
  // abierto, y recién ahí se cierra. Así lo de abajo no salta antes de tiempo.
  // Si la fila no quedó más arriba que donde estaba, se cierra al tiro (nunca
  // la baja). Si se cerró porque se abrió otro, manda el centrado de ese
  function closeHere() {
    if (closing.current) return;
    closing.current = true;
    const row = rowRef.current;
    const before = topBeforeOpen.current;
    const top =
      row && before !== null ? row.getBoundingClientRect().top - before : 0;
    if (top < -1) void smoothScrollBy(top).then(() => onOpenChange(false));
    else onOpenChange(false);
  }

  // El foco vuelve a la fila al cerrar, no se pierde
  function close() {
    closeHere();
    headerRef.current?.focus({ preventScroll: true });
  }

  function choose() {
    if (closing.current) return;
    onToggle(s.id);
    // elegido se cierra: la fila ya muestra el check y la lista queda corta
    // para seguir eligiendo
    close();
  }

  // Desde el check de la fila: si su detalle estaba abierto se cierra, pero no
  // toca otro detalle abierto. El check desaparece, así que
  // el foco pasa a la fila
  function unselect() {
    onToggle(s.id);
    if (open) closeHere();
    headerRef.current?.focus({ preventScroll: true });
  }

  // Sin foto ni descripción no hay detalle que ver: la fila no hace nada al
  // tocarla y el servicio se elige solo con el "+" de la derecha (que pasa a
  // check, y el check lo quita). Con el máximo elegido el "+" se atenúa y
  // tocarlo muestra por qué no se puede sumar. Con `cardSelects` tampoco hay
  // detalle: la tarjeta entera elige, y la descripción va entera en ella
  const hasDetail = !cardSelects && Boolean(s.imageUrl || s.description);
  // se ve abierto solo si hay algo abajo (el detalle, o el aviso del máximo)
  const isOpen = open && (hasDetail || disabled);

  const info = (
    <>
      {/* abierto, la foto se ve completa abajo: no se repite en miniatura
        (sin foto, el espacio vacío se queda: el texto no se corre) */}
      {withThumb && !(hasDetail && s.imageUrl && open) && (
        <ServiceThumb src={s.imageUrl} blank className="h-12 w-12" />
      )}
      {/* el precio va en la línea de la duración (alineado a la derecha, en
        columna con los demás): así el nombre tiene todo el ancho y en el
        celular no se parte en varias líneas */}
      <span className="min-w-0 flex-1">
        <span className="block font-medium text-gray-900">{s.name}</span>
        <span className="flex items-baseline justify-between gap-3">
          <span className="text-sm text-gray-500">{publicDuration(s)}</span>
          {s.price !== null && (
            <span className="shrink-0 font-semibold tabular-nums text-gray-900">
              ${s.price.toLocaleString("es-CL")}
            </span>
          )}
        </span>
        {/* cerrado, la primera línea de la descripción dice que hay más que
          ver (abierto se lee completa abajo). Sin detalle que abrir
          (cardSelects), se lee entera aquí */}
        {s.description && !hasDetail ? (
          <span className="block whitespace-pre-line text-sm text-gray-500">
            {s.description}
          </span>
        ) : (
          s.description &&
          !open && (
            <span className="block truncate text-sm text-gray-500">
              {s.description}
            </span>
          )
        )}
      </span>
    </>
  );

  return (
    <div
      ref={rowRef}
      // abierto (fila y detalle), un fondo apenas distinto lo separa de las
      // filas de al lado; elegido, el tinte de marca un poco más intenso
      className={
        selected
          ? // franja a la izquierda: se ve aunque el color de marca sea claro
            // (--brand-ring directo: la variable del tema se resuelve en :root)
            `${isOpen ? "bg-brand/15" : "bg-brand/10"} shadow-[inset_4px_0_0_var(--brand-ring,#4f39f6)]`
          : isOpen
            ? // gray-100: paper (gray-50) casi no se distingue del blanco y es
              // el mismo del hover
              "bg-gray-100"
            : ""
      }
    >
      {cardSelects ? (
        // la tarjeta entera es el botón: elige el servicio y, elegido, lo
        // quita. Con el máximo elegido abre el aviso, como el "+"
        <button
          ref={headerRef}
          type="button"
          aria-label={`${selected ? "Desmarcar" : "Seleccionar"} ${s.name}`}
          aria-expanded={disabled ? open : undefined}
          aria-controls={disabled ? detailId : undefined}
          onClick={() =>
            !disabled ? onToggle(s.id) : open ? closeHere() : onOpenChange(true)
          }
          className={`flex w-full items-center gap-3 px-4 py-3 text-left transition ${focusRing} ${
            disabled ? "cursor-not-allowed" : selected ? "" : "hover:bg-gray-50"
          }`}
        >
          {info}
          <span className="shrink-0">
            <CircleMark selected={selected} muted={disabled} />
          </span>
        </button>
      ) : !hasDetail ? (
        <div className="flex">
          <div className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-4">
            {info}
          </div>
          {/* el "+" es el único botón de la fila: pasa a check (el mismo
            botón, así el foco no se pierde). Ocupa todo el alto de la fila
            para que sea fácil de tocar en el celular */}
          <button
            ref={headerRef}
            type="button"
            aria-label={`${selected ? "Desmarcar" : "Seleccionar"} ${s.name}`}
            aria-expanded={disabled ? open : undefined}
            aria-controls={disabled ? detailId : undefined}
            onClick={() =>
              !disabled
                ? onToggle(s.id)
                : open
                  ? closeHere()
                  : onOpenChange(true)
            }
            className={`flex shrink-0 items-center pl-3 pr-4 ${focusRing}`}
          >
            <CircleMark selected={selected} muted={disabled} />
          </button>
        </div>
      ) : (
        <div className="flex">
          {/* tocar la fila solo abre (o cierra) el detalle; elegir es el "+" */}
          <button
            ref={headerRef}
            type="button"
            aria-expanded={open}
            aria-controls={detailId}
            onClick={() => (open ? closeHere() : onOpenChange(true))}
            className={`flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-left transition ${focusRing} ${
              selected ? "" : "hover:bg-gray-50"
            }`}
          >
            {info}
          </button>
          {selected ? (
            // el check es un botón aparte (no se anida en la fila): tocarlo
            // quita el servicio sin abrir el detalle. Ocupa todo el alto de la
            // fila para que sea fácil de tocar en el celular
            <button
              type="button"
              aria-label={`Desmarcar ${s.name}`}
              onClick={unselect}
              className={`flex shrink-0 items-center pl-3 pr-4 ${focusRing}`}
            >
              <CircleMark selected />
            </button>
          ) : (
            // el "+" elige el servicio con el detalle abierto o cerrado (abierto,
            // también lo cierra). Con el máximo elegido va atenuado y abre el
            // detalle, que explica por qué no se puede sumar
            <button
              type="button"
              aria-label={`Seleccionar ${s.name}`}
              onClick={() =>
                disabled
                  ? open
                    ? closeHere()
                    : onOpenChange(true)
                  : open
                    ? choose()
                    : onToggle(s.id)
              }
              className={`flex shrink-0 items-center pl-3 pr-4 ${disabled ? "cursor-not-allowed" : ""} ${focusRing}`}
            >
              <CircleMark selected={false} muted={disabled} />
            </button>
          )}
        </div>
      )}
      {isOpen && (
        // tocar cualquier parte del detalle (foto, descripción, aviso) lo
        // cierra, salvo sus botones. Con teclado se cierra desde la fila (o
        // desde el "+", en una fila sin detalle, que solo se abre para mostrar
        // el aviso del máximo)
        <div
          id={detailId}
          onClick={(e) => {
            if (!(e.target as HTMLElement).closest("button")) close();
          }}
          className="flex cursor-pointer flex-col gap-3 px-4 pb-4"
        >
          {hasDetail && s.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- la foto ya viene reducida; no usamos el optimizador de Vercel
            <img
              src={s.imageUrl}
              alt={s.name}
              // hasta que carga no se sabe su alto: al cargar el detalle crece
              // y se vuelve a centrar
              onLoad={() => rowRef.current && centerInView(rowRef.current)}
              // foto completa en su proporción; el alto máximo evita que una
              // foto vertical ocupe toda la pantalla del celular
              className="mx-auto h-auto max-h-[60vh] w-auto max-w-full rounded-media"
            />
          )}
          {hasDetail && s.description && (
            <p className="whitespace-pre-line text-sm text-gray-700">
              {s.description}
            </p>
          )}
          {/* sin botones: se elige con el "+" de la fila y se quita con el
            check */}
          {disabled && (
            <p className="text-center text-sm text-gray-600">
              Ya elegiste el máximo de servicios por reserva. Quita alguno para
              sumar este.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// Círculo de la derecha de todo servicio: check si está elegido; si no, "+".
// Atenuado, con el máximo ya elegido
// El "+" o el check de lo elegido; también lo usa MemberPicker
export function CircleMark({
  selected,
  muted = false,
}: {
  selected: boolean;
  muted?: boolean;
}) {
  return (
    <span
      aria-hidden
      // --brand-ring directo: la variable del tema se resuelve en :root
      className={`flex h-5 w-5 items-center justify-center rounded-full border border-brand-ring transition-colors ${
        selected
          ? "bg-brand text-brand-fg"
          : "bg-white text-[var(--brand-ring,#4f39f6)]"
      } ${muted ? "opacity-40" : ""}`}
    >
      <svg viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5">
        {selected ? (
          <path
            fillRule="evenodd"
            d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z"
            clipRule="evenodd"
          />
        ) : (
          <path d="M10.75 4.75a.75.75 0 0 0-1.5 0v4.5h-4.5a.75.75 0 0 0 0 1.5h4.5v4.5a.75.75 0 0 0 1.5 0v-4.5h4.5a.75.75 0 0 0 0-1.5h-4.5v-4.5Z" />
        )}
      </svg>
    </span>
  );
}
