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

type PublicService = PublicBusiness["services"][number];

// Columnas de la grilla de categorías en una pantalla grande: hasta tres, o
// las que haya; 0 si no hay grilla (una sola categoría o ninguna)
export function serviceColumns(services: PublicService[]) {
  const count = categoryTree(services, "Otros").length;
  return count > 1 ? Math.min(count, 3) : 0;
}

// Desde lg, lo que va con el ancho de la grilla de categorías (ella y lo que
// se alinea con su borde) sale de la columna angosta de la página. Necesita
// --cols (serviceColumns) en él o más arriba. --w: columnas de 24rem (como la
// página en el celular) con 0.75rem entre ellas, nunca más que la pantalla
// menos 2rem a cada lado (a 1024 px, tres columnas de unos 310 px). Centrado
// con el margen (no con translate, que puede dejar el texto borroso)
export const WIDE_SECTION =
  "lg:ml-[calc(50%-var(--w)/2)] lg:w-[var(--w)] lg:[--w:min(calc(var(--cols)*24rem+(var(--cols)-1)*0.75rem),calc(100vw-4rem))]";

// Foco del teclado dentro de la tarjeta (que recorta lo que sobresale)
const focusRing =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-ring";

// Servicios de la página pública: una tarjeta por categoría (una sola, sin
// título, si no hay categorías) con los servicios como filas y, debajo, sus
// subcategorías. Una subcategoría no se abre adentro: lleva a su propio nivel,
// que reemplaza el contenido de la tarjeta (a cualquier profundidad, sin
// sangrías), con una barra arriba para volver; el "atrás" del celular también
// vuelve un nivel.
// Una categoría y un servicio no se parecen: la flecha es solo de las
// categorías, con el nombre en la letra angosta, como un título; un servicio
// termina siempre en el "+" que lo elige (o el check que lo quita). Tocar una
// fila con foto o descripción abre su detalle (la miniatura o la primera línea
// de la descripción dicen que hay más); una sin nada más que ver no hace nada
// al tocarla.
// En una pantalla grande (desde lg), con varias categorías, la sección (título
// incluido) se sale de la columna angosta de la página y las tarjetas van una
// al lado de otra, hasta tres por fila (con más, siguen en otra fila). Cada
// columna mide como mucho lo que la página en el celular, así una tarjeta se
// ve igual por dentro; al abrirse crece hacia abajo y las de al lado se quedan
// donde estaban
export function ServicePicker({
  services,
  selectedIds,
  onToggle,
  maxReached = false,
  title,
}: {
  services: PublicService[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  maxReached?: boolean; // ya se eligió el máximo: no se pueden sumar más
  title: React.ReactNode; // el título de la sección, que se ensancha con la grilla
}) {
  // Por categoría: si alguno tiene foto, los que no la tienen dejan ese espacio
  // vacío, así el texto queda alineado. Una categoría sin fotos va sin ese
  // espacio (solo sería un margen)
  const rows = (items: PublicService[]) => {
    const withThumbs = items.some((s) => s.imageUrl);
    return (
      <div className="divide-y divide-gray-100">
        {items.map((s) => (
          <ServiceRow
            key={s.id}
            service={s}
            withThumb={withThumbs}
            selected={selectedIds.includes(s.id)}
            disabled={maxReached && !selectedIds.includes(s.id)}
            open={openId === s.id}
            // cerrar solo cierra este: el cierre llega después de deslizar la
            // página y en ese rato pudo abrirse otro
            onOpenChange={(o) =>
              setOpenId((cur) => (o ? s.id : cur === s.id ? null : cur))
            }
            onToggle={onToggle}
          />
        ))}
      </div>
    );
  };

  // Un solo servicio abierto a la vez (en cualquier categoría): su detalle trae
  // la foto, la descripción y el botón para elegirlo
  const [openId, setOpenId] = useState<string | null>(null);

  const tree = categoryTree(services, "Otros");
  const single = tree.length === 1;

  // Dónde está el cliente: el camino del nivel que se ve (ej. ["Cortes",
  // "Hombre"]; [] con todo cerrado) y cómo llegó ahí, para el deslizamiento,
  // el foco y el desplazamiento de la página (null: al cargar o al cerrar).
  // Con una sola categoría su contenido se ve siempre: [] es lo mismo que ella.
  // Al volver a cargar la página se queda en el nivel donde estaba (lo guarda
  // el historial, ver `enter`)
  const [nav, setNav] = useState<Nav>(() => ({
    path: savedPath(tree) ?? [],
    dir: null,
  }));
  const path = single && nav.path.length === 0 ? [tree[0].name] : nav.path;
  // Lo que se ve en la tarjeta abierta: el nivel más adentro del camino (null
  // con todo cerrado, o si el camino guardado ya no existe)
  const level = path.length ? nodeAt(tree, path) : null;

  // Cada nivel que se entra deja una entrada en el historial: el "atrás" del
  // celular (o del navegador) vuelve un nivel en vez de salir de la página.
  // Cerrar la categoría o abrir otra retrocede esas entradas sin moverse
  const skipPop = useRef(false);
  const enter = (to: string[]) => {
    setOpenId(null);
    setNav({ path: to, dir: "in", from: path });
    window.history.pushState({ ...window.history.state, servicePath: to }, "");
  };
  // La flecha de volver: la misma entrada del historial que el gesto de atrás.
  // Si la entrada no es de este nivel (no debería pasar), vuelve sin tocarlo,
  // para no salir de la página
  const back = () => {
    if (sameName(window.history.state?.servicePath, path)) window.history.back();
    else {
      setOpenId(null);
      setNav({ path: path.slice(0, -1), dir: "out", from: path });
    }
  };
  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      if (skipPop.current) {
        skipPop.current = false;
        return;
      }
      const saved = e.state?.servicePath;
      setOpenId(null);
      setNav((cur) => {
        // sin entrada propia (la de la página), la categoría queda en su
        // comienzo. Un camino que ya no existe se ve cerrado (`level`)
        const to = Array.isArray(saved)
          ? (saved as string[])
          : cur.path.slice(0, 1);
        return {
          path: to,
          dir: to.length < cur.path.length ? "out" : "in",
          from: cur.path,
        };
      });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Abrir o cerrar una categoría de arriba (las tarjetas)
  const toggleTop = (name: string) => {
    const pushed = nav.path.length - 1;
    if (pushed > 0) {
      skipPop.current = true;
      window.history.go(-pushed);
    }
    setOpenId(null);
    const closing = nav.path[0] === name;
    setNav(closing ? { path: [], dir: null } : { path: [name], dir: "open" });
  };

  // Después de moverse, con las posiciones ya al día. Al abrir una categoría
  // la página baja lo necesario para que se vea lo que trae, sin que su
  // encabezado salga de la pantalla; al entrar a un nivel, igual con la
  // tarjeta (si se tocó una subcategoría de más abajo, sube hasta la barra de
  // volver) y el foco pasa a su título; al volver, el foco y la pantalla van a
  // la subcategoría de donde se salió
  useEffect(() => {
    const { dir, from } = nav;
    if (!dir || !nav.path.length) return;
    const card = document.getElementById(panelId(nav.path.slice(0, 1)))
      ?.parentElement;
    if (dir === "open") {
      if (card) revealInView(card);
    } else if (dir === "in") {
      document
        .getElementById(levelTitleId(nav.path))
        ?.focus({ preventScroll: true });
      if (card) revealInView(card);
    } else if (from) {
      const row = document.querySelector<HTMLElement>(
        `[data-subcategory="${CSS.escape(JSON.stringify(from))}"]`,
      );
      if (row) {
        row.focus({ preventScroll: true });
        revealInView(row);
      }
    }
  }, [nav]);

  if (services.length === 0)
    return (
      <>
        {title}
        <p className="text-sm text-gray-600">Sin servicios disponibles.</p>
      </>
    );

  // Lo que se ve en la tarjeta abierta: el nivel donde está el cliente, con sus
  // servicios y después sus subcategorías, que llevan a su propio nivel (no se
  // abren adentro: así no se acumulan sangrías). Al entrar o volver se desliza
  // desde el lado que corresponde (sin movimiento si se pidió menos)
  const levelContent = (node: CategoryNode<PublicService>) => (
    <div
      key={node.path.join("\u0000")}
      className={`divide-y divide-gray-100 ${
        nav.dir === "in"
          ? "motion-safe:animate-[level-in_200ms_ease-out]"
          : nav.dir === "out"
            ? "motion-safe:animate-[level-back_200ms_ease-out]"
            : ""
      }`}
    >
      {node.services.length > 0 && rows(node.services)}
      {node.children.map((child) => (
        <SubcategoryRow
          key={child.name}
          node={child}
          selectedIds={selectedIds}
          onOpen={() => enter(child.path)}
        />
      ))}
    </div>
  );

  // Con una sola categoría (o ninguna) no tiene sentido pedir un clic extra:
  // se ve su contenido directo (sus subcategorías igual llevan a su nivel)
  if (single) {
    const node = level ?? tree[0];
    return (
      <>
        {title}
        <div className="overflow-hidden rounded-card border border-gray-200 bg-white">
          {/* dentro de una subcategoría, la barra de arriba dice dónde se
            está y deja volver un nivel */}
          {node.path.length > 1 && (
            <LevelBar node={node} single onBack={back} />
          )}
          <div
            id={panelId(tree[0].path)}
            className={node.path.length > 1 ? "border-t border-gray-100" : ""}
          >
            {levelContent(node)}
          </div>
        </div>
      </>
    );
  }

  return (
    <div
      style={{ "--cols": serviceColumns(services) } as React.CSSProperties}
      className={WIDE_SECTION}
    >
      {title}
      <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[repeat(var(--cols),minmax(0,1fr))] lg:items-start">
        {tree.map((top) => {
          const open = path[0] === top.name && level;
          return (
            <div
              key={top.name}
              className="overflow-hidden rounded-card border border-gray-200 bg-white"
            >
              {open && level.path.length > 1 ? (
                <LevelBar
                  node={level}
                  single={false}
                  onBack={back}
                  onClose={() => toggleTop(top.name)}
                />
              ) : (
                <CategoryHeader
                  node={top}
                  open={Boolean(open)}
                  selectedIds={selectedIds}
                  onToggle={() => toggleTop(top.name)}
                />
              )}
              {open && (
                <div
                  id={panelId(top.path)}
                  className="border-t border-gray-100"
                >
                  {levelContent(level)}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Dónde está el cliente y cómo llegó: abrió una categoría, entró a un nivel o
// volvió de `from`
type Nav = {
  path: string[];
  dir: "open" | "in" | "out" | null;
  from?: string[];
};

// El nivel de un camino, o null si ya no existe (el negocio cambió sus
// categorías)
function nodeAt<T>(tree: CategoryNode<T>[], path: string[]) {
  let nodes = tree;
  let node: CategoryNode<T> | null = null;
  for (const name of path) {
    node = nodes.find((n) => n.name === name) ?? null;
    if (!node) return null;
    nodes = node.children;
  }
  return node;
}

const sameName = (a: unknown, b: string[]) =>
  Array.isArray(a) && a.length === b.length && a.every((n, i) => n === b[i]);

// El nivel donde estaba el cliente antes de volver a cargar la página (o de
// volver a ella con atrás), si sigue existiendo. Al entrar de nuevo con el
// enlace parte con todo cerrado, aunque el navegador conserve el estado de
// esa entrada del historial (lo hace al abrir la misma dirección)
function savedPath<T>(tree: CategoryNode<T>[]): string[] | null {
  if (typeof window === "undefined") return null;
  const entry = performance.getEntriesByType("navigation")[0] as
    | PerformanceNavigationTiming
    | undefined;
  if (entry?.type !== "reload" && entry?.type !== "back_forward") return null;
  const saved: unknown = window.history.state?.servicePath;
  return Array.isArray(saved) && nodeAt(tree, saved as string[])
    ? (saved as string[])
    : null;
}

const panelId = (path: string[]) =>
  `category-${path.join("-").replace(/\W+/g, "-")}`;
// el título de un nivel, que recibe el foco al entrar
const levelTitleId = (path: string[]) => `${panelId(path)}-title`;

const chevron =
  "M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.17l3.71-3.94a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z";

function Chevron({ className }: { className: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 20 20"
      fill="currentColor"
      className={`h-5 w-5 shrink-0 ${className}`}
    >
      <path fillRule="evenodd" d={chevron} clipRule="evenodd" />
    </svg>
  );
}

// Nombre de una categoría (en la letra angosta, más grande que el de un
// servicio: se lee como el título de lo que trae), si hay algo elegido adentro
// y, debajo, los nombres que quepan en una línea (sus servicios y después sus
// subcategorías): dicen qué hay adentro mejor que "4 servicios"
function CategorySummary({
  node,
  nested,
  showChosen,
  selectedIds,
}: {
  node: CategoryNode<PublicService>;
  nested: boolean;
  showChosen: boolean;
  selectedIds: string[];
}) {
  const chosen = allServices(node).filter((s) =>
    selectedIds.includes(s.id),
  ).length;
  return (
    <span className="min-w-0 flex-1">
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span
          className={`font-bold tracking-[-0.01em] text-gray-900 [font-stretch:80%] ${nested ? "text-base" : "text-lg leading-snug"}`}
        >
          {node.name}
        </span>
        {chosen > 0 && showChosen && (
          <span className="rounded-full bg-brand px-2 py-0.5 text-xs font-medium text-brand-fg">
            {chosen} {chosen === 1 ? "elegido" : "elegidos"}
          </span>
        )}
      </span>
      <span className="block truncate text-sm text-gray-500">
        {[
          ...node.services.map((s) => s.name),
          ...node.children.map((c) => c.name),
        ].join(", ")}
      </span>
    </span>
  );
}

// Encabezado de una categoría de arriba (una tarjeta), que la abre y la cierra
function CategoryHeader({
  node,
  open,
  selectedIds,
  onToggle,
}: {
  node: CategoryNode<PublicService>;
  open: boolean;
  selectedIds: string[];
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={panelId(node.path)}
      onClick={onToggle}
      className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-gray-50 ${focusRing}`}
    >
      {/* cerrada, deja ver que adentro hay algo elegido */}
      <CategorySummary
        node={node}
        nested={false}
        showChosen={!open}
        selectedIds={selectedIds}
      />
      <Chevron
        className={`text-gray-400 transition-transform ${open ? "rotate-180" : ""}`}
      />
    </button>
  );
}

// Una subcategoría dentro de una tarjeta: lleva a su nivel. Sobre un fondo gris
// y con la flecha hacia la derecha (va a otra parte, no se abre aquí abajo)
function SubcategoryRow({
  node,
  selectedIds,
  onOpen,
}: {
  node: CategoryNode<PublicService>;
  selectedIds: string[];
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      // para volver a ella (foco y pantalla) al salir de su nivel
      data-subcategory={JSON.stringify(node.path)}
      onClick={onOpen}
      className={`flex w-full items-center justify-between gap-3 bg-gray-50 px-4 py-2.5 text-left transition hover:bg-gray-100 ${focusRing}`}
    >
      <CategorySummary
        node={node}
        nested
        showChosen
        selectedIds={selectedIds}
      />
      <Chevron className="-rotate-90 text-gray-400" />
    </button>
  );
}

// Barra de arriba de una tarjeta dentro de una subcategoría: la flecha para
// volver al nivel de antes, el camino desde la categoría (en chico) y el
// nombre del nivel, y a la derecha (si hay varias categorías) la flecha que
// cierra la categoría entera, como su encabezado
function LevelBar({
  node,
  single,
  onBack,
  onClose,
}: {
  node: CategoryNode<PublicService>;
  single: boolean;
  onBack: () => void;
  onClose?: () => void;
}) {
  const parent = node.path[node.path.length - 2];
  // con una sola categoría, su nombre no se muestra en ninguna otra parte
  const trail = node.path.slice(single ? 1 : 0, -1);
  return (
    <div className="flex items-center gap-1 py-1.5 pl-1.5 pr-1">
      <button
        type="button"
        aria-label={`Volver a ${parent}`}
        onClick={onBack}
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-[var(--brand-ring,#4f39f6)] transition hover:bg-gray-100 ${focusRing}`}
      >
        <Chevron className="rotate-90" />
      </button>
      <div className="min-w-0 flex-1 py-1">
        {trail.length > 0 && (
          <p className="truncate text-sm text-gray-500">{trail.join(" › ")}</p>
        )}
        <h3
          id={levelTitleId(node.path)}
          tabIndex={-1}
          className="text-lg leading-snug font-bold tracking-[-0.01em] break-words text-gray-900 outline-none [font-stretch:80%]"
        >
          {node.name}
        </h3>
      </div>
      {onClose && (
        <button
          type="button"
          // el mismo encabezado de la categoría (abierta): la cierra
          aria-label={node.path[0]}
          aria-expanded
          aria-controls={panelId(node.path.slice(0, 1))}
          onClick={onClose}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-control text-gray-400 transition hover:bg-gray-100 ${focusRing}`}
        >
          <Chevron className="rotate-180" />
        </button>
      )}
    </div>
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
}: {
  service: PublicService;
  withThumb: boolean;
  selected: boolean;
  disabled: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onToggle: (id: string) => void;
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
  // tocarlo muestra por qué no se puede sumar
  const hasDetail = Boolean(s.imageUrl || s.description);
  // se ve abierto solo si hay algo abajo (el detalle, o el aviso del máximo)
  const isOpen = open && (hasDetail || disabled);

  const info = (
    <>
      {/* abierto, la foto se ve completa abajo: no se repite en miniatura
        (sin foto, el espacio vacío se queda: el texto no se corre) */}
      {withThumb && !(s.imageUrl && open) && (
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
          ver (abierto se lee completa abajo) */}
        {s.description && !open && (
          <span className="block truncate text-sm text-gray-500">
            {s.description}
          </span>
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
      {!hasDetail ? (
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
          {s.imageUrl && (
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
          {s.description && (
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
function CircleMark({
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
