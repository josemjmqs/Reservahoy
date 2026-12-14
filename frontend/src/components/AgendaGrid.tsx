"use client";

// La Agenda en grilla (docs/plan-agenda-grilla.md): una columna por agenda
// (cancha o profesional) y una fila cada media hora, con cada reserva puesta
// exacta al minuto y lo cerrado (fuera del horario, almuerzo, bloqueos) en
// gris rayado. Solo dibuja lo que trae GET /agenda/grid: el rango y lo
// cerrado los calcula el backend. Tocar una reserva abre su tarjeta, con sus
// botones (onOpen: la página la muestra en BookingSheet), y tocar una media
// hora libre, "Nueva reserva" con esa agenda y esa hora (onCreate,
// docs/plan-reservas-panel.md, PR 3c)
import { useEffect, useRef, type CSSProperties } from "react";
import { formatTime } from "@/lib/format";
import { useVocabulary } from "@/lib/me";
import { AGENDA_TZ, isUnpaid } from "@/lib/agenda";
import type { AgendaBooking, BookingStatus } from "@/lib/types";

type Span = { start: string; end: string };

export interface AgendaGridData {
  // null: nadie atiende ese día y no hay reservas
  range: Span | null;
  members: {
    id: string;
    displayName: string;
    spans: Span[]; // horario del día, sin el almuerzo
    blocks: (Span & { reason: string | null })[];
  }[];
  // Sin las canceladas: no ocupan la hora
  bookings: AgendaBooking[];
}

const HALF_HOUR = 30 * 60_000;
// Alto de media hora: una reserva de 30 minutos alcanza a mostrar la hora y
// el servicio
const ROW_PX = 48;
const PX_PER_MS = ROW_PX / HALF_HOUR;

// Lo cerrado y los bloqueos: rayas grises suaves, para que se distingan de
// una hora libre (en blanco) sin competir con las reservas
const CLOSED =
  "bg-[repeating-linear-gradient(135deg,var(--color-gray-200)_0_1.5px,var(--color-gray-50)_1.5px_7px)]";

// Cada estado con su color, como las etiquetas de la lista: por pagar con el
// borde punteado (como la franja de /pago), completada atenuada
const TONE: Record<BookingStatus, string> = {
  PENDING: "border-amber-200 border-l-amber-500 bg-amber-50",
  CONFIRMED: "border-indigo-200 border-l-accent bg-accent-soft",
  COMPLETED: "border-line border-l-gray-400 bg-gray-50 text-muted",
  NO_SHOW: "border-red-200 border-l-red-500 bg-red-50",
  CANCELLED: "border-line border-l-gray-400 bg-gray-50 text-muted",
};
const UNPAID = "border-dashed border-amber-400 border-l-amber-500 bg-white";

// Desde `lg`, tan ancha como lo que necesitan sus columnas (3,5rem de horas y
// 10rem por agenda), sin pasar del ancho de la pantalla ni quedar más angosta
// que la columna del panel
const WIDE =
  "lg:ml-[calc(50%-var(--w)/2)] lg:w-[var(--w)] lg:[--w:max(100%,min(calc(3.5rem+var(--cols)*10rem),calc(100vw-4rem)))]";

const time = (s: string) => formatTime(s, AGENDA_TZ);
const ms = (s: string) => new Date(s).getTime();

// Los tramos de [from, to) que no cubre ningún horario
function closedParts(spans: Span[], from: number, to: number) {
  const parts: { start: number; end: number }[] = [];
  let cursor = from;
  for (const s of [...spans].sort((a, b) => ms(a.start) - ms(b.start))) {
    const start = Math.max(ms(s.start), from);
    const end = Math.min(ms(s.end), to);
    if (start > cursor) parts.push({ start: cursor, end: start });
    cursor = Math.max(cursor, end);
  }
  if (cursor < to) parts.push({ start: cursor, end: to });
  return parts;
}

// Las medias horas `rows` de una agenda que se pueden reservar desde la
// grilla: enteras dentro de su horario, sin bloqueo ni reserva y, hoy, desde
// la hora actual (`from`). Una media hora ocupada en parte no se ofrece: esa
// hora se elige con el botón "Nueva reserva"
function freeCells(rows: number[], spans: Span[], busy: Span[], from: number) {
  return rows.filter(
    (t) =>
      t >= from &&
      spans.some((s) => ms(s.start) <= t && t + HALF_HOUR <= ms(s.end)) &&
      !busy.some((b) => ms(b.start) < t + HALF_HOUR && ms(b.end) > t),
  );
}

// Desde la media hora anterior a la primera apertura hasta la siguiente al
// último cierre. La zona de Chile se corre en horas enteras, así que la media
// hora en UTC es también la media hora local
const gridStart = (range: Span) =>
  Math.floor(ms(range.start) / HALF_HOUR) * HALF_HOUR;
const gridEnd = (range: Span) =>
  Math.ceil(ms(range.end) / HALF_HOUR) * HALF_HOUR;

export function AgendaGrid({
  data,
  now,
  onOpen,
  onCreate,
}: {
  data: AgendaGridData;
  // Solo si el día es hoy: la línea de la hora actual
  now?: Date;
  onOpen: (booking: AgendaBooking) => void;
  // Sin él (un día que ya pasó) las horas libres no se tocan
  onCreate?: (memberId: string, startsAt: string) => void;
}) {
  const v = useVocabulary();
  const { range, members, bookings } = data;
  const section = useRef<HTMLElement>(null);
  // Hoy, al abrir el día, la grilla baja hasta la hora actual (dos filas
  // antes, para ver lo que acaba de pasar). Una vez por día: la recarga de
  // cada 30 segundos no la mueve de donde la dejó quien mira
  const scrolledFor = useRef<string | null>(null);
  const nowMs = now?.getTime();
  useEffect(() => {
    const el = section.current;
    if (!el || !range || nowMs === undefined) return;
    if (scrolledFor.current === range.start) return;
    scrolledFor.current = range.start;
    const from = gridStart(range);
    if (nowMs < from || nowMs > gridEnd(range)) return;
    el.scrollTop = Math.max(0, (nowMs - from) * PX_PER_MS - ROW_PX * 2);
  }, [range, nowMs]);

  if (!range || members.length === 0) {
    return (
      <p className="rounded-card border border-line bg-white p-6 text-center text-sm text-gray-500">
        Este día no hay horario ni reservas.
      </p>
    );
  }

  const from = gridStart(range);
  const to = gridEnd(range);
  const height = (to - from) * PX_PER_MS;
  const rows = Array.from(
    { length: (to - from) / HALF_HOUR },
    (_, i) => from + i * HALF_HOUR,
  );
  // Las líneas de cada hora, más marcadas que las de la media hora: si la
  // grilla parte a la media, la primera línea fuerte va una fila más abajo
  const hourOffset = new Date(from).getUTCMinutes() === 30 ? ROW_PX : 0;
  const lines = {
    backgroundImage:
      "linear-gradient(to bottom, var(--color-gray-200) 1px, transparent 1px), linear-gradient(to bottom, var(--color-gray-100) 1px, transparent 1px)",
    backgroundSize: `100% ${ROW_PX * 2}px, 100% ${ROW_PX}px`,
    backgroundPosition: `0 ${hourOffset}px, 0 0`,
  };
  const top = (t: number) => (t - from) * PX_PER_MS;
  // La hora actual, si cae dentro de la grilla
  const nowTop =
    nowMs !== undefined && nowMs >= from && nowMs <= to ? top(nowMs) : null;

  return (
    // Se desliza dentro de su caja, de lado y hacia abajo (como mucho el alto
    // de la pantalla), con la columna de horas y la fila de nombres fijas: con
    // muchas columnas la página no se ensancha y siempre se sabe qué hora y
    // qué cancha es. En una pantalla táctil, al soltar, la primera columna a
    // la vista encaja junto a las horas (scroll-pl: el ancho de esa columna).
    // Desde `lg` se sale de la columna angosta del panel, hasta el ancho de la
    // pantalla, para ver más agendas sin deslizar (como WIDE_SECTION de
    // ServicePicker)
    <section
      ref={section}
      aria-label={`Grilla del día por ${v.member.toLowerCase()}`}
      className={`max-h-[75dvh] max-w-full overflow-auto lg:max-w-none overscroll-x-contain rounded-card border border-line bg-white scroll-pl-14 pointer-coarse:snap-x pointer-coarse:snap-mandatory ${WIDE}`}
      style={{ "--cols": members.length } as CSSProperties}
    >
      {/* Tan ancha como sus columnas (7rem como mínimo cada una: en un
          teléfono se ven dos o tres) o como la caja si sobra espacio. Si
          fuera solo del ancho de la caja, lo fijo a la izquierda se iría con
          el desplazamiento al pasar ese ancho */}
      <div
        className="grid"
        style={{
          width: `max(100%, calc(3.5rem + ${members.length} * 7rem))`,
          gridTemplateColumns: `3.5rem repeat(${members.length}, minmax(7rem, 1fr))`,
        }}
      >
        {/* Fila de nombres, fija arriba; la esquina, fija a los dos lados */}
        <div className="sticky top-0 left-0 z-20 border-b border-line bg-white" />
        {members.map((m) => (
          <h3
            key={m.id}
            className="sticky top-0 z-10 truncate border-b border-l border-line bg-white px-2 py-2 text-sm font-semibold tracking-tight"
          >
            {m.displayName}
          </h3>
        ))}

        {/* Columna de horas, fija a la izquierda: la hora en punto en tinta y
            la media, más suave (utilidad `time`, como toda hora del panel) */}
        <div className="sticky left-0 z-10 bg-white" style={{ height }}>
          {rows.map((t) => {
            const half = new Date(t).getUTCMinutes() === 30;
            return (
              <span
                key={t}
                className={`time absolute right-2 -translate-y-1/2 first:translate-y-0 ${
                  half ? "text-xs text-gray-400" : "text-sm text-ink"
                }`}
                style={{ top: top(t) }}
              >
                {time(new Date(t).toISOString())}
              </span>
            );
          })}
          {/* La hora actual, sobre la de la fila */}
          {nowTop !== null && (
            <span
              data-now-label=""
              className="time absolute right-1 z-[1] -translate-y-1/2 rounded-[4px] bg-red-600 px-1 text-xs text-white"
              style={{ top: nowTop }}
            >
              {time(new Date(nowMs!).toISOString())}
            </span>
          )}
        </div>

        {members.map((m) => (
          <div
            key={m.id}
            data-member={m.id}
            className="relative snap-start border-l border-line"
            style={{ height, ...lines }}
          >
            {/* La hora actual cruza todas las columnas, sobre lo cerrado y
                bajo las reservas, que se siguen pudiendo tocar */}
            {nowTop !== null && (
              <div
                data-now=""
                aria-hidden
                className="pointer-events-none absolute inset-x-0 z-[1] h-0.5 -translate-y-1/2 bg-red-600"
                style={{ top: nowTop }}
              />
            )}
            {closedParts(m.spans, from, to).map((p) => (
              <div
                key={`closed-${p.start}`}
                data-closed=""
                className={`absolute inset-x-0 ${CLOSED}`}
                style={{ top: top(p.start), height: top(p.end) - top(p.start) }}
              />
            ))}
            {/* Las medias horas libres, bajo la línea de la hora actual y las
                reservas: tocarlas anota una ahí. Sin marca hasta pasar el
                mouse o llegar con el teclado, para no llenar la grilla */}
            {onCreate &&
              freeCells(
                rows,
                m.spans,
                [
                  ...m.blocks,
                  ...bookings
                    .filter((b) => b.member.id === m.id)
                    .map((b) => ({ start: b.startsAt, end: b.endsAt })),
                ],
                nowMs ?? -Infinity,
              ).map((t) => {
                const startsAt = new Date(t).toISOString();
                return (
                  <button
                    key={`free-${t}`}
                    type="button"
                    data-free={startsAt}
                    aria-label={`${v.newBooking}, ${time(startsAt)}, ${m.displayName}`}
                    onClick={() => onCreate(m.id, startsAt)}
                    className="group absolute inset-x-0 cursor-pointer px-2 py-1 text-left hover:bg-accent-soft/60 focus-visible:bg-accent-soft/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                    style={{ top: top(t), height: ROW_PX }}
                  >
                    <span
                      aria-hidden
                      className="time hidden text-xs text-accent group-hover:block group-focus-visible:block"
                    >
                      + {time(startsAt)}
                    </span>
                  </button>
                );
              })}
            {m.blocks.map((b) => (
              <div
                key={`block-${b.start}`}
                data-block=""
                className={`absolute inset-x-0 overflow-hidden border-y border-gray-200 px-2 py-1 ${CLOSED}`}
                style={{
                  top: top(ms(b.start)),
                  height: top(ms(b.end)) - top(ms(b.start)),
                }}
              >
                <p className="truncate text-xs font-medium text-muted">
                  {b.reason || "Bloqueado"}
                </p>
              </div>
            ))}
            {bookings
              .filter((b) => b.member.id === m.id)
              .map((b) => {
                const unpaid = isUnpaid(b);
                return (
                  // 1 px de aire arriba y abajo: dos reservas seguidas se ven
                  // como dos bloques. Es un botón: abre la tarjeta
                  <button
                    key={b.id}
                    type="button"
                    data-booking={b.id}
                    data-status={unpaid ? "UNPAID" : b.status}
                    aria-label={`${time(b.startsAt)} a ${time(b.endsAt)}, ${b.customer.name}${
                      unpaid
                        ? ", por pagar"
                        : b.status === "NO_SHOW"
                          ? ", no se presentó"
                          : ""
                    }`}
                    onClick={() => onOpen(b)}
                    className={`absolute inset-x-1 z-[2] cursor-pointer overflow-hidden rounded-[6px] border border-l-[3px] px-1.5 py-1 text-left leading-tight transition-shadow hover:shadow-float focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                      unpaid ? UNPAID : TONE[b.status]
                    }`}
                    style={{
                      top: top(ms(b.startsAt)) + 1,
                      height: Math.max(
                        top(ms(b.endsAt)) - top(ms(b.startsAt)) - 2,
                        14,
                      ),
                    }}
                  >
                    {/* Dentro de un botón, span (un <p> no es válido ahí) */}
                    <span className="time block text-sm">
                      {time(b.startsAt)}
                      <span className="font-normal text-gray-500">
                        {" "}
                        – {time(b.endsAt)}
                      </span>
                    </span>
                    <span className="block truncate text-xs font-medium">
                      {b.services.map((s) => s.name).join(" + ")}
                    </span>
                    <span className="block truncate text-xs text-muted">
                      {b.customer.name}
                    </span>
                    {unpaid && (
                      <span className="block truncate text-xs font-medium text-amber-700">
                        Por pagar
                      </span>
                    )}
                    {b.status === "NO_SHOW" && (
                      <span className="block truncate text-xs font-medium text-red-700">
                        No se presentó
                      </span>
                    )}
                  </button>
                );
              })}
          </div>
        ))}
      </div>
    </section>
  );
}
