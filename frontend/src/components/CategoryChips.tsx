"use client";

import { useEffect, useRef } from "react";
import { allServices } from "@/lib/services";
import type { PublicEntry, PublicNode as Node } from "@/lib/public-catalog";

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

export function ChipRow({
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
export const TOP_ROW = `${ROW} pointer-coarse:-mx-6 pointer-coarse:px-6`;
// Dentro del panel de la principal abierta (TOP_PANEL), con su mismo relleno
export const PANEL_ROW = `${ROW} pointer-coarse:-mx-6 pointer-coarse:px-6 sm:pointer-coarse:-mx-4 sm:pointer-coarse:px-4 lg:pointer-coarse:-mx-5 lg:pointer-coarse:px-5`;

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

export const panelId = (path: string[]) =>
  `category-${path.join("-").replace(/\W+/g, "-")}`;

// Botón de una categoría: abre su contenido debajo de los botones. Abierto, el
// de una categoría principal va relleno con el color del negocio y el de una
// subcategoría (`sub`) con un tinte y el borde del color; con algo elegido
// adentro muestra cuántos (`chosen`: 1 por servicio elegido y la cantidad de
// cada producto)
export function CategoryButton({
  node,
  sub,
  open,
  chosen: chosenOf,
  onToggle,
}: {
  node: Node;
  sub: boolean;
  open: boolean;
  chosen: (entry: PublicEntry) => number;
  onToggle: () => void;
}) {
  // lo elegido adentro, servicios o productos
  const chosen = allServices(node).reduce((sum, e) => sum + chosenOf(e), 0);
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
