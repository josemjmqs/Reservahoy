"use client";

import { useEffect, useRef, useState } from "react";
import { ServiceThumb } from "@/components/ServiceThumb";
import {
  centerInView,
  revealInView,
  smoothScrollBy,
} from "@/lib/center-in-view";
import { MAX_PRODUCT_QUANTITY } from "@/lib/booking-limits";
import { publicDuration } from "@/lib/format";
import { formatPrice } from "@/lib/payments";
import {
  nodeKind,
  publicTree,
  serviceColumns,
  type PublicEntry,
  type PublicNode as Node,
  type PublicProduct,
  type PublicService,
} from "@/lib/public-catalog";
import { allServices } from "@/lib/services";
import { countLabel } from "@/lib/vocabulary";
import {
  CategoryButton,
  ChipRow,
  PANEL_ROW,
  panelId,
  TOP_ROW,
} from "./CategoryChips";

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
// `products` (solo en una demo, hasta el 2e-3 de docs/plan-productos.md) suma
// sus categorías como principales, después de las de servicios, armadas igual
// (con sus subcategorías). Un producto termina en el mismo "+" y, elegido, en
// su cantidad (− 1 +): ProductRow. El panel de una categoría de productos
// empieza con `productsNote` (que se suman a la reserva).
// Con `cardSelects` (según el rubro: kindFeatures, como en canchas) la tarjeta
// entera es el botón que elige el servicio (o lo quita): no hay detalle que
// abrir, la descripción se lee entera en la tarjeta y la foto queda en
// miniatura
export function ServicePicker({
  services,
  products = [],
  selectedIds,
  onToggle,
  quantities = {},
  onQuantity = () => {},
  productLinesFull = false,
  productsNote = "",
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
  // la cantidad elegida de cada producto (los no elegidos no están) y el
  // cambio de una (0 lo quita)
  quantities?: Record<string, number>;
  onQuantity?: (id: string, quantity: number) => void;
  productLinesFull?: boolean; // ya hay MAX_PRODUCT_LINES productos distintos
  productsNote?: string; // arriba de una categoría de productos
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
  // crece hacia abajo sin mover a las de al lado. Un producto va en una
  // tarjeta igual, sin detalle: ProductRow
  const rows = (items: PublicEntry[]) => {
    const withThumbs = items.some((e) => e.item.imageUrl);
    return (
      <ul
        className={`flex flex-col gap-2 ${
          wide
            ? "lg:grid lg:grid-cols-[repeat(var(--cols),minmax(0,1fr))] lg:items-start lg:gap-3"
            : ""
        }`}
      >
        {items.map((e) =>
          e.kind === "product" ? (
            <li
              key={e.item.id}
              className="overflow-hidden rounded-card border border-gray-200 bg-white"
            >
              <ProductRow
                product={e.item}
                withThumb={withThumbs}
                quantity={quantities[e.item.id] ?? 0}
                onQuantity={onQuantity}
                linesFull={productLinesFull}
              />
            </li>
          ) : (
            <li
              key={e.item.id}
              className="overflow-hidden rounded-card border border-gray-200 bg-white"
            >
              <ServiceRow
                service={e.item}
                withThumb={withThumbs}
                selected={selectedIds.includes(e.item.id)}
                disabled={maxReached && !selectedIds.includes(e.item.id)}
                open={openId === e.item.id}
                // cerrar solo cierra este: el cierre llega después de deslizar
                // la página y en ese rato pudo abrirse otro
                onOpenChange={(o) =>
                  setOpenId((cur) =>
                    o ? e.item.id : cur === e.item.id ? null : cur,
                  )
                }
                onToggle={onToggle}
                cardSelects={cardSelects}
              />
            </li>
          ),
        )}
      </ul>
    );
  };

  // Un solo servicio abierto a la vez (en cualquier categoría): su detalle trae
  // la foto, la descripción y el botón para elegirlo
  const [openId, setOpenId] = useState<string | null>(null);

  // Las categorías de servicios y, después, las de productos
  const tree = publicTree(services, products);
  const columns = serviceColumns(services, products);
  const wide = columns > 0;
  // cuánto hay elegido de cada cosa, para el número de los botones
  const chosen = (e: PublicEntry) =>
    e.kind === "product"
      ? (quantities[e.item.id] ?? 0)
      : selectedIds.includes(e.item.id)
        ? 1
        : 0;
  // La primera categoría parte abierta: al entrar ya se ven servicios, y los
  // botones de las demás dicen qué más hay (sus subcategorías parten cerradas).
  // No mueve la página: solo abrir una tocándola la desplaza. En cada nivel hay
  // una sola abierta: se guarda el camino de la abierta más adentro (ej.
  // ["Cortes", "Hombre"])
  const [openPath, setOpenPath] = useState<string[]>(() =>
    tree.length > 1 ? tree[0].path : [],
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
  // botones de sus subcategorías ("Cortes › Mujer"), así se lee dónde se está.
  // Una categoría de productos va igual, con su conteo de productos y, arriba
  // del panel, `productsNote`
  const level = (
    items: PublicEntry[],
    children: Node[],
    depth: number,
    path: string[],
    inPanel: boolean, // dentro del panel de la principal abierta
  ) => {
    const open = children.find((child) => isOpen(child.path));
    const ofProducts = open !== undefined && nodeKind(open) === "product";
    return (
      <div className="flex flex-col gap-3">
        {items.length > 0 && rows(items)}
        {children.length > 0 && (
          <div>
            {path.length > 1 && (
              <p className="mb-2 text-sm text-gray-500">
                {path.slice(1).join(" › ")}
              </p>
            )}
            <ChipRow className={inPanel ? PANEL_ROW : TOP_ROW}>
              {children.map((child) => (
                <CategoryButton
                  // el camino: una de productos puede llamarse igual que una
                  // de servicios
                  key={child.path.join("›")}
                  node={child}
                  sub={depth > 0}
                  open={isOpen(child.path)}
                  chosen={chosen}
                  onToggle={() => toggle(child.path)}
                />
              ))}
            </ChipRow>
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
                      {countLabel(
                        allServices(open).length,
                        ofProducts ? ["producto", "productos"] : serviceNoun,
                      )}
                    </span>
                  </div>
                )}
                {depth === 0 && ofProducts && productsNote && (
                  <p className="mb-3 text-sm text-gray-600">{productsNote}</p>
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
      {tree.length === 1
        ? level(tree[0].services, tree[0].children, 1, [], false)
        : level([], tree, 0, [], false)}
    </div>
  );
}

// Un producto: foto, nombre, precio y descripción completa (no tiene detalle
// que abrir). Termina en el mismo "+" de un servicio y, elegido, en su
// cantidad (− 1 +), con botones de 40 px en una pantalla táctil; en una
// tarjeta angosta (un celular, una columna de la grilla) la cantidad baja a
// su propia fila, así el nombre no se aprieta. Con más de uno, cuánto suma.
// Con el máximo de productos distintos ya elegido el "+" se atenúa y tocarlo
// dice por qué; con el máximo de unidades, el "+" de la cantidad
function ProductRow({
  product: p,
  withThumb,
  quantity,
  onQuantity,
  linesFull,
}: {
  product: PublicProduct;
  withThumb: boolean;
  quantity: number;
  onQuantity: (id: string, quantity: number) => void;
  linesFull: boolean;
}) {
  const selected = quantity > 0;
  const disabled = linesFull && !selected;
  const atMax = quantity >= MAX_PRODUCT_QUANTITY;
  const [notice, setNotice] = useState(false);
  const noticeId = `product-${p.id}`;
  // El "+" y la cantidad se reemplazan uno al otro: el foco pasa al que queda
  const selectRef = useRef<HTMLButtonElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const moveFocus = useRef(false);
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (selected ? moreRef : selectRef).current?.focus({ preventScroll: true });
  }, [selected]);
  const change = (n: number) => {
    // solo si el foco está en esta tarjeta (no al quitarlo desde el resumen)
    moveFocus.current =
      document.activeElement instanceof HTMLElement &&
      !!document.activeElement.closest(`[data-product="${p.id}"]`);
    onQuantity(p.id, n);
  };

  return (
    <div
      data-product={p.id}
      // elegido, el mismo tinte y la franja de un servicio elegido
      className={
        selected
          ? "bg-brand/10 shadow-[inset_4px_0_0_var(--brand-ring,#4f39f6)]"
          : ""
      }
    >
      {/* solo la cantidad baja a su fila: el "+" queda siempre a la derecha */}
      <div className={`flex items-center ${selected ? "flex-wrap" : ""}`}>
        <div className="flex min-w-0 flex-[1_1_15rem] items-center gap-3 py-3 pl-4">
          {withThumb && (
            <ServiceThumb src={p.imageUrl} blank className="h-12 w-12" />
          )}
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 font-medium text-gray-900">
                {p.name}
              </span>
              <span className="shrink-0 font-semibold tabular-nums text-gray-900">
                {formatPrice(p.price)}
              </span>
            </span>
            {p.description && (
              <span className="block whitespace-pre-line text-sm text-gray-500">
                {p.description}
              </span>
            )}
            {quantity > 1 && (
              <span className="block text-sm tabular-nums text-gray-700">
                {quantity} × {formatPrice(p.price)} ={" "}
                {formatPrice(quantity * p.price)}
              </span>
            )}
          </span>
        </div>
        {selected ? (
          <div
            role="group"
            aria-label={`Cantidad de ${p.name}`}
            className="ml-auto flex shrink-0 items-center py-2 pl-3 pr-3"
          >
            <span className="inline-flex items-center rounded-control border border-brand-ring bg-white">
              <button
                type="button"
                aria-label={
                  quantity === 1 ? `Quitar ${p.name}` : `Uno menos de ${p.name}`
                }
                onClick={() => change(quantity - 1)}
                className={`flex h-10 w-10 items-center justify-center rounded-control text-[var(--brand-ring,#4f39f6)] transition hover:bg-brand/10 pointer-fine:h-8 pointer-fine:w-8 ${focusRing}`}
              >
                <StepGlyph minus />
              </button>
              <span
                aria-live="polite"
                className="min-w-7 text-center text-lg font-semibold leading-none tabular-nums text-gray-900 [font-stretch:80%]"
              >
                {quantity}
              </span>
              <button
                ref={moreRef}
                type="button"
                aria-label={`Uno más de ${p.name}`}
                aria-disabled={atMax}
                onClick={() => !atMax && change(quantity + 1)}
                className={`flex h-10 w-10 items-center justify-center rounded-control text-[var(--brand-ring,#4f39f6)] transition pointer-fine:h-8 pointer-fine:w-8 ${
                  atMax ? "cursor-not-allowed opacity-40" : "hover:bg-brand/10"
                } ${focusRing}`}
              >
                <StepGlyph />
              </button>
            </span>
          </div>
        ) : (
          // el "+" ocupa todo el alto de la fila, como el de un servicio
          <button
            ref={selectRef}
            type="button"
            aria-label={`Seleccionar ${p.name}`}
            aria-expanded={disabled ? notice : undefined}
            aria-controls={disabled ? noticeId : undefined}
            onClick={() => (disabled ? setNotice(!notice) : change(1))}
            className={`flex shrink-0 items-center self-stretch pl-3 pr-4 ${disabled ? "cursor-not-allowed" : ""} ${focusRing}`}
          >
            <CircleMark selected={false} muted={disabled} />
          </button>
        )}
      </div>
      {atMax && (
        <p className="px-4 pb-3 text-sm text-gray-600">
          Máximo {MAX_PRODUCT_QUANTITY} por reserva.
        </p>
      )}
      {disabled && notice && (
        <p
          id={noticeId}
          className="px-4 pb-4 text-center text-sm text-gray-600"
        >
          Ya elegiste el máximo de productos distintos por reserva. Quita alguno
          para sumar este.
        </p>
      )}
    </div>
  );
}

// El − y el + de la cantidad
function StepGlyph({ minus = false }: { minus?: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 20 20"
      fill="currentColor"
      className="h-4 w-4"
    >
      <path
        d={
          minus
            ? "M4 10a.75.75 0 0 1 .75-.75h10.5a.75.75 0 0 1 0 1.5H4.75A.75.75 0 0 1 4 10Z"
            : "M10.75 4.75a.75.75 0 0 0-1.5 0v4.5h-4.5a.75.75 0 0 0 0 1.5h4.5v4.5a.75.75 0 0 0 1.5 0v-4.5h4.5a.75.75 0 0 0 0-1.5h-4.5v-4.5Z"
        }
      />
    </svg>
  );
}

// Panel con el contenido de la categoría principal abierta: en el celular, una
// franja de borde a borde (como la del encabezado, anulando el relleno del
// <main>), así los servicios no pierden ancho; desde sm, una tarjeta que se sale
// un poco de la columna, y desde lg, del ancho de la sección
const TOP_PANEL =
  "-mx-6 mt-4 border-y border-brand/15 bg-brand/[0.07] px-6 py-5 sm:-mx-4 sm:rounded-sheet sm:border sm:px-4 lg:mx-0 lg:p-5";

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
