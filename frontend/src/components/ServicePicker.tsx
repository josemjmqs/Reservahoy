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

// Columnas de la sección en una pantalla grande: hasta tres, según lo que trae
// la categoría más grande (una tarjeta con sus servicios directos y una por
// subcategoría) o las categorías que haya; 0 si no hay botones de categorías
// (una sola o ninguna)
export function serviceColumns(services: PublicService[]) {
  const tree = categoryTree(services, "Otros");
  if (tree.length < 2) return 0;
  const cards = Math.max(...tree.map(categoryCards));
  return Math.min(Math.max(tree.length, cards), 3);
}

// Tarjetas del contenido de una categoría: sus servicios directos (si tiene)
// y una por subcategoría
const categoryCards = (node: CategoryNode<PublicService>) =>
  (node.services.length > 0 ? 1 : 0) + node.children.length;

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

// Servicios de la página pública. Las categorías principales son botones (en
// filas que se acomodan al ancho); al tocar uno, su contenido aparece debajo de
// los botones y el botón queda marcado con el color del negocio (tocarlo de
// nuevo lo cierra). El contenido son tarjetas: una con los servicios directos
// de la categoría y una por subcategoría, que se abre dentro de la tarjeta (sus
// subcategorías, a cualquier profundidad, también). Una subcategoría y un
// servicio no se parecen: la flecha es solo de las subcategorías (se abren),
// con el nombre en la letra angosta, como un título; un servicio termina
// siempre en el "+" que lo elige (o el check que lo quita).
// Tocar una fila con foto o descripción abre su detalle (la miniatura o la
// primera línea de la descripción dicen que hay más); una sin nada más que ver
// no hace nada al tocarla.
// En una pantalla grande (desde lg) la sección (título incluido) se sale de la
// columna angosta de la página y las tarjetas van una al lado de otra, hasta
// tres por fila (con más, siguen en otra fila). Cada columna mide como mucho lo
// que la página en el celular, así una tarjeta se ve igual por dentro; al
// abrirse crece hacia abajo y las de al lado se quedan donde estaban.
// Con una sola categoría no hay botones: se ve su contenido directo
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
  // Todas parten cerradas: se ven los botones de las categorías y el cliente
  // abre la que busca. En cada nivel hay una sola abierta: se guarda el camino
  // de la abierta más adentro (ej. ["Cortes", "Hombre"])
  const [openPath, setOpenPath] = useState<string[]>([]);
  const isOpen = (path: string[]) =>
    path.every((name, i) => openPath[i] === name);
  // La categoría que se acaba de abrir, para mostrar lo que trae (null si se
  // cerró una)
  const justOpened = useRef<string[] | null>(null);
  // la sección (botones y contenido): al abrir una categoría principal se
  // muestra su contenido sin que los botones salgan por arriba
  const sectionRef = useRef<HTMLDivElement>(null);
  // cerrar una categoría cierra también las de adentro
  const toggle = (path: string[]) => {
    const closing = isOpen(path);
    justOpened.current = closing ? null : path;
    setOpenPath(closing ? path.slice(0, -1) : path);
  };
  // Al abrir una categoría la página baja lo necesario para que se vea lo que
  // trae, sin que su encabezado salga de la pantalla. Corre después de que se
  // cierra la que estaba abierta, con las posiciones ya al día
  useEffect(() => {
    const path = justOpened.current;
    justOpened.current = null;
    if (!path) return;
    // el bloque de la categoría: su encabezado (o los botones, en una
    // principal) y lo que se abrió
    const block =
      path.length === 1
        ? sectionRef.current
        : document.getElementById(panelId(path))?.parentElement;
    if (block) revealInView(block);
  }, [openPath]);

  if (services.length === 0)
    return (
      <>
        {title}
        <p className="text-sm text-gray-600">Sin servicios disponibles.</p>
      </>
    );

  // Lo que hay dentro de una categoría: sus servicios y después sus
  // subcategorías, cada una con su propio encabezado que se abre
  const content = (node: CategoryNode<PublicService>) => (
    <div className="divide-y divide-gray-100">
      {node.services.length > 0 && rows(node.services)}
      {node.children.map((child) => {
        const open = isOpen(child.path);
        return (
          <div key={child.name}>
            <CategoryHeader
              node={child}
              nested
              open={open}
              selectedIds={selectedIds}
              onToggle={() => toggle(child.path)}
            />
            {open && (
              // con sangría y una línea a la izquierda: se ve qué queda
              // dentro de la subcategoría
              <div
                id={panelId(child.path)}
                className="border-t border-gray-100 pl-4"
              >
                <div className="border-l border-gray-200">{content(child)}</div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  // Con una sola categoría (o ninguna) no tiene sentido pedir un clic extra:
  // se ve su contenido directo (sus subcategorías igual se abren)
  if (tree.length === 1)
    return (
      <>
        {title}
        <div className="overflow-hidden rounded-card border border-gray-200 bg-white">
          {content(tree[0])}
        </div>
      </>
    );

  const top = tree.find((node) => isOpen(node.path));
  return (
    <div
      ref={sectionRef}
      style={{ "--cols": serviceColumns(services) } as React.CSSProperties}
      className={WIDE_SECTION}
    >
      {title}
      <div className="flex flex-wrap gap-2">
        {tree.map((node) => (
          <CategoryButton
            key={node.name}
            node={node}
            open={isOpen(node.path)}
            selectedIds={selectedIds}
            onToggle={() => toggle(node.path)}
          />
        ))}
      </div>
      {top && (
        <div
          id={panelId(top.path)}
          className="mt-3 flex flex-col gap-3 lg:grid lg:grid-cols-[repeat(var(--cols),minmax(0,1fr))] lg:items-start"
        >
          {/* los servicios directos van en su tarjeta, sin encabezado: el
            botón marcado ya dice de qué categoría son */}
          {top.services.length > 0 && (
            <div className="overflow-hidden rounded-card border border-gray-200 bg-white">
              {rows(top.services)}
            </div>
          )}
          {top.children.map((child) => {
            const open = isOpen(child.path);
            return (
              <div
                key={child.name}
                className="overflow-hidden rounded-card border border-gray-200 bg-white"
              >
                <CategoryHeader
                  node={child}
                  open={open}
                  selectedIds={selectedIds}
                  onToggle={() => toggle(child.path)}
                />
                {open && (
                  <div
                    id={panelId(child.path)}
                    className="border-t border-gray-100"
                  >
                    {content(child)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// Botón de una categoría principal: abre su contenido debajo de los botones.
// Abierto va con el color del negocio; con algo elegido adentro muestra cuántos
function CategoryButton({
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
  const chosen = allServices(node).filter((s) =>
    selectedIds.includes(s.id),
  ).length;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={panelId(node.path)}
      onClick={onToggle}
      className={`inline-flex h-10 max-w-full min-w-0 items-center gap-2 rounded-control border px-4 text-base font-bold tracking-[-0.01em] [font-stretch:80%] transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ring ${
        open
          ? "border-brand bg-brand text-brand-fg"
          : "border-gray-200 bg-white text-gray-900 hover:border-gray-300 hover:bg-gray-50"
      }`}
    >
      <span className="min-w-0 truncate">{node.name}</span>
      {chosen > 0 && (
        <span
          className={`shrink-0 rounded-full px-1.5 py-0.5 text-xs font-semibold leading-none tabular-nums [font-stretch:100%] ${
            open ? "bg-brand-fg text-brand" : "bg-brand text-brand-fg"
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

const panelId = (path: string[]) =>
  `category-${path.join("-").replace(/\W+/g, "-")}`;

// Encabezado de una categoría, que la abre y la cierra. El nombre va en la
// letra angosta y más grande que el de un servicio (como el nombre del negocio
// arriba): se lee como el título de lo que trae. Una subcategoría (`nested`)
// va además sobre un fondo gris
function CategoryHeader({
  node,
  nested = false,
  open,
  selectedIds,
  onToggle,
}: {
  node: CategoryNode<PublicService>;
  nested?: boolean;
  open: boolean;
  selectedIds: string[];
  onToggle: () => void;
}) {
  const chosen = allServices(node).filter((s) =>
    selectedIds.includes(s.id),
  ).length;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={panelId(node.path)}
      onClick={onToggle}
      className={`flex w-full items-center justify-between gap-3 px-4 text-left transition ${
        nested ? "bg-gray-50 py-2.5 hover:bg-gray-100" : "py-3 hover:bg-gray-50"
      } ${focusRing}`}
    >
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className={`font-bold tracking-[-0.01em] text-gray-900 [font-stretch:80%] ${nested ? "text-base" : "text-lg leading-snug"}`}
          >
            {node.name}
          </span>
          {/* cerrada, deja ver que adentro hay algo elegido */}
          {chosen > 0 && !open && (
            <span className="rounded-full bg-brand px-2 py-0.5 text-xs font-medium text-brand-fg">
              {chosen} {chosen === 1 ? "elegido" : "elegidos"}
            </span>
          )}
        </span>
        {/* los nombres que quepan en una línea (sus servicios y después sus
          subcategorías) dicen qué hay adentro mejor que "4 servicios"; el
          resto se corta con "…" */}
        <span className="block truncate text-sm text-gray-500">
          {[
            ...node.services.map((s) => s.name),
            ...node.children.map((c) => c.name),
          ].join(", ")}
        </span>
      </span>
      <svg
        aria-hidden
        viewBox="0 0 20 20"
        fill="currentColor"
        className={`h-5 w-5 shrink-0 text-gray-400 transition-transform ${open ? "rotate-180" : ""}`}
      >
        <path
          fillRule="evenodd"
          d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.17l3.71-3.94a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
          clipRule="evenodd"
        />
      </svg>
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
