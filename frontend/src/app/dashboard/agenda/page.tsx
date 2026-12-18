"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api";
import { capitalize, formatTime } from "@/lib/format";
import { can, isOwner, useMe, useVocabulary } from "@/lib/me";
import { formatPrice } from "@/lib/payments";
import { syncDrafts } from "@/lib/photo-drafts";
import { AGENDA_TZ as TZ, agendaDay, agendaDay as nextDay } from "@/lib/agenda";
import { agendaToday } from "@/lib/agenda-day";
import { AgendaBookingCard } from "@/components/AgendaBookingCard";
import { AgendaGrid, type AgendaGridData } from "@/components/AgendaGrid";
import { BookingSheet } from "@/components/BookingSheet";
import {
  NewBookingSheet,
  type CreatedBooking,
} from "@/components/NewBookingSheet";
import { useBookingActions } from "@/components/useBookingActions";
import { RefreshIcon } from "@/components/icons";
import { Button, Input } from "@/components/ui";
import { isErasedEmail } from "@/lib/customers";
import { productLine } from "@/lib/booking-products";
import { fill } from "@/lib/vocabulary";
import type { AgendaBooking, TeamMember, UnmatchedPayment } from "@/lib/types";

function iso(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// YYYY-MM-DD de un día que existe: "2026-02-30" pasa a ser el 2 de marzo al
// crear la fecha, así que no vuelve igual
function isDay(s: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && iso(new Date(`${s}T12:00:00`)) === s;
}

// El título del aviso de pagos sin hora o sin pedido: "Un pago sin hora",
// "2 pagos sin pedido" o, si hay de los dos, "3 pagos sin hora o sin pedido"
function unmatchedTitle(list: UnmatchedPayment[]) {
  const orders = list.filter((p) => p.kind === "order").length;
  const what =
    orders === 0
      ? "sin hora"
      : orders === list.length
        ? "sin pedido"
        : "sin hora o sin pedido";
  return list.length === 1 ? `Un pago ${what}` : `${list.length} pagos ${what}`;
}

const fetchAgenda = (date: string, memberId: string) =>
  api<AgendaBooking[]>(
    `/agenda?from=${date}&to=${date}${memberId ? `&memberId=${memberId}` : ""}`,
  );

const fetchGrid = (date: string) =>
  api<AgendaGridData>(`/agenda/grid?date=${date}`);

// Lista o grilla (docs/plan-agenda-grilla.md). Sin elección, la grilla con
// GRID_DEFAULT_FROM agendas o más (un club de canchas) y si no la lista; la
// elección queda guardada en este equipo
const VIEWS = [
  { key: "list", label: "Lista" },
  { key: "grid", label: "Grilla" },
] as const;
type View = (typeof VIEWS)[number]["key"];
const GRID_DEFAULT_FROM = 3;
const VIEW_KEY = "reservahoy.agendaView";

function storedView(): View | null {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return v === "list" || v === "grid" ? v : null;
  } catch {
    return null; // sin localStorage (modo privado antiguo): sin recordar
  }
}

function storeView(v: View) {
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {}
}

// Hora en que empieza cada día de la semana (un horario puede pasar la
// medianoche: docs/plan-medianoche.md)
const fetchDayStarts = () =>
  api<{ dayStarts: string[] }>("/agenda/day-starts").then((r) => r.dayStarts);

const fetchNext = (memberId: string) =>
  api<{ booking: AgendaBooking | null }>(
    `/agenda/next${memberId ? `?memberId=${memberId}` : ""}`,
  ).then((r) => r.booking);

function AgendaContent() {
  // ?date=YYYY-MM-DD abre ese día (lo usa el enlace del correo de reserva nueva)
  const param = useSearchParams().get("date");
  const initialDate = param && isDay(param) ? param : null;
  // Dónde empieza cada día: entre la medianoche y el último cierre de
  // madrugada, "Hoy" sigue siendo el día anterior. Hasta que llegan, el día
  // calendario (y la agenda espera: ready)
  const [dayStarts, setDayStarts] = useState<string[] | null>(null);
  const [dayStartsReady, setDayStartsReady] = useState(false);
  const today = (now: Date) => agendaToday(now, TZ, dayStarts);
  const [date, setDate] = useState(
    () => initialDate ?? agendaToday(new Date(), TZ, null),
  );
  const [bookings, setBookings] = useState<AgendaBooking[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [memberId, setMemberId] = useState(""); // "" = todos
  // La lista de quienes atienden ya llegó (decide la vista por defecto)
  const [membersReady, setMembersReady] = useState(false);
  const [chosenView, setChosenView] = useState<View | null>(storedView);
  const [grid, setGrid] = useState<AgendaGridData | null>(null);
  // Reserva de la grilla con su tarjeta abierta. Se busca en cada carga: al
  // cambiarla se ve como quedó, y si sale de la grilla (se canceló) se cierra
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState("");
  // Aviso tras marcar Completada con el correo de "servicio listo" activado
  const [notice, setNotice] = useState("");
  const [next, setNext] = useState<AgendaBooking | null>(null);
  // Fotos guardadas sin enviar por reserva (borradores en este navegador) y
  // un contador para volver a leerlas al cerrar el diálogo
  const [drafts, setDrafts] = useState<Record<string, number>>({});
  const [draftsVersion, setDraftsVersion] = useState(0);
  // Hora de la última carga correcta: la agenda no está en vivo (se recarga
  // cada 30 s y con "Actualizar"), así que se muestra de cuándo es
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Pagos que llegaron sin reserva y nadie marcó como resueltos (solo los
  // dueños): se avisan arriba de la agenda hasta resolverlos
  const [unmatched, setUnmatched] = useState<UnmatchedPayment[]>([]);
  // Pedidos de productos por retirar (docs/plan-productos.md, 3c): para quien
  // los maneja, una franja que lleva a Pedidos
  const [openOrders, setOpenOrders] = useState(0);
  // "Nueva reserva" abierta (docs/plan-reservas-panel.md, PR 3b): desde el
  // botón, vacía; desde una media hora libre de la grilla, con esa agenda y
  // esa hora
  const [creating, setCreating] = useState<{
    memberId?: string;
    startsAt?: string;
  } | null>(null);

  // El dueño y recepción (wholeAgenda) eligen profesional: el profesional ve
  // únicamente su agenda, sin el filtro ni el "Con {nombre}" (ambos aparecen
  // con más de un miembro). Los pagos sin hora son solo de los dueños
  const me = useMe();
  const v = useVocabulary();
  const owner = isOwner(me);
  const wholeAgenda = can(me, "wholeAgenda");
  // Anota quien ve la agenda de todos (para cualquiera que atiende) y quien
  // atiende (para sí). Sin `bookable` (un backend anterior), atiende
  const canCreate = wholeAgenda || me.membership.bookable !== false;
  // La grilla, para quien ve la agenda de todos y con más de una agenda: el
  // profesional tiene una sola columna, que es la lista
  const canGrid = wholeAgenda && members.length > 1;
  const view =
    chosenView ?? (members.length >= GRID_DEFAULT_FROM ? "grid" : "list");
  const gridView = canGrid && view === "grid";
  // Quien ve la agenda de todos carga el día recién con la lista de quienes
  // atienden: si no, mostraría la lista y enseguida la grilla
  const ready = dayStartsReady && (!wholeAgenda || membersReady);
  function chooseView(v: View) {
    setChosenView(v);
    storeView(v);
  }

  // Hoy, las reservas que ya terminaron bajan a "Ya pasaron"; las en curso
  // siguen arriba. Otros días se muestran todas juntas, por hora
  const now = new Date();
  const isToday = date === today(now);
  const hasEnded = (b: AgendaBooking) => new Date(b.endsAt) <= now;
  const upcoming = isToday ? bookings.filter((b) => !hasEnded(b)) : bookings;
  const past = isToday ? bookings.filter(hasEnded) : [];

  // La próxima reserva (de otro día) se muestra si hoy no queda ninguna por venir
  const showNext = ready && !gridView && isToday && upcoming.length === 0;

  const load = useCallback(async () => {
    try {
      if (gridView) setGrid(await fetchGrid(date));
      else setBookings(await fetchAgenda(date, memberId));
      setUpdatedAt(new Date().toISOString());
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error inesperado");
    }
  }, [date, memberId, gridView]);

  // Clic en "Actualizar": el ícono gira mientras carga (la recarga
  // automática no lo hace girar, para no distraer)
  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  useEffect(() => {
    fetchDayStarts()
      .then((starts) => {
        setDayStarts(starts);
        // Sin ?date=, abre en el día de la Agenda (de madrugada, el anterior)
        // si quien mira no cambió de día mientras llegaban
        if (!initialDate) {
          const calendar = agendaToday(new Date(), TZ, null);
          setDate((cur) =>
            cur === calendar ? agendaToday(new Date(), TZ, starts) : cur,
          );
        }
      })
      .catch(() => {}) // sin ellas, el día calendario, como antes
      .finally(() => setDayStartsReady(true));
  }, [initialDate]);

  useEffect(() => {
    if (!wholeAgenda) return;
    api<TeamMember[]>("/members")
      // Para filtrar, solo quienes atienden (no el dueño de unas canchas)
      .then((list) => setMembers(list.filter((m) => m.active && m.bookable)))
      .catch(() => {})
      .finally(() => setMembersReady(true));
  }, [wholeAgenda]);

  // Se vuelven a leer con cada carga de la agenda (también la automática):
  // un pago devuelto desde Mercado Pago deja de aparecer solo
  useEffect(() => {
    if (!owner) return;
    let stale = false;
    api<UnmatchedPayment[]>("/agenda/unmatched")
      .then((list) => {
        if (!stale) setUnmatched(list);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [owner, updatedAt]);

  // Como los pagos sin hora, con cada carga de la agenda
  const handlesOrders = can(me, "orders");
  useEffect(() => {
    if (!handlesOrders) return;
    let stale = false;
    api<unknown[]>("/orders")
      .then((list) => {
        if (!stale) setOpenOrders(list.length);
      })
      .catch(() => {});
    return () => {
      stale = true;
    };
  }, [handlesOrders, updatedAt]);

  useEffect(() => {
    // al cambiar de día, ignora la respuesta del día anterior si llega tarde
    if (!ready) return;
    let stale = false;
    (gridView
      ? fetchGrid(date).then((g) => {
          if (!stale) setGrid(g);
        })
      : fetchAgenda(date, memberId).then((list) => {
          if (!stale) setBookings(list);
        })
    )
      .then(() => {
        if (stale) return;
        setUpdatedAt(new Date().toISOString());
        setError("");
      })
      .catch((e) => {
        if (!stale)
          setError(e instanceof Error ? e.message : "Error inesperado");
      });
    return () => {
      stale = true;
    };
  }, [date, memberId, gridView, ready]);

  useEffect(() => {
    if (!showNext) return;
    let stale = false;
    fetchNext(memberId)
      .then((b) => {
        if (!stale) setNext(b);
      })
      .catch(() => {
        if (!stale) setNext(null);
      });
    return () => {
      stale = true;
    };
  }, [showNext, memberId, bookings]);

  // Al cargar la agenda: cuántas fotos guardadas tiene cada reserva, y se
  // borran las de reservas que ya no están activas
  // (en la grilla, las de la grilla)
  useEffect(() => {
    let stale = false;
    const shown = gridView
      ? (grid?.bookings ?? [])
      : next
        ? [...bookings, next]
        : bookings;
    syncDrafts(shown).then((counts) => {
      if (!stale) setDrafts(counts);
    });
    return () => {
      stale = true;
    };
  }, [bookings, next, grid, gridView, draftsVersion]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") load();
    };

    const id = setInterval(refresh, 30000);
    document.addEventListener("visibilitychange", refresh);

    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

  function shift(days: number) {
    const d = new Date(`${date}T12:00:00`);
    d.setDate(d.getDate() + days);
    setDate(iso(d));
  }

  // Completada, No se presentó, Cancelar y Confirmar sin pago, con sus
  // diálogos (los mismos que usará la grilla)
  const { actions, dialogs } = useBookingActions({
    reload: load,
    setError,
    setNotice,
    onDraftsChanged: () => setDraftsVersion((v) => v + 1),
  });

  // El dueño ya le devolvió el pago o le dio otra hora: deja de avisarse
  async function resolveUnmatched(p: UnmatchedPayment) {
    if (
      !window.confirm(
        p.kind === "order"
          ? `¿Ya le devolviste el pago a ${p.customer.name}? El aviso dejará de aparecer.`
          : `¿Ya le devolviste el pago a ${p.customer.name} o le diste otra hora? El aviso dejará de aparecer.`,
      )
    )
      return;
    setError("");
    setNotice("");
    try {
      await api(`/agenda/unmatched/${p.id}/resolve`, { method: "POST" });
      setUnmatched((list) => list.filter((u) => u.id !== p.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error inesperado");
    }
  }

  const time = (s: string) => formatTime(s, TZ);

  // Anotada: la Agenda va a su día (y a todos, si el filtro la escondería) y
  // dice cuándo quedó
  function created(b: CreatedBooking) {
    setCreating(null);
    setError("");
    setNotice(
      fill(v.bookingCreated, {
        day: agendaDay(b.startsAt),
        time: time(b.startsAt),
        member: b.memberName,
      }),
    );
    if (memberId && memberId !== b.memberId) setMemberId("");
    if (b.date !== date) setDate(b.date);
    else void load();
  }

  const dayLabel = new Date(`${date}T12:00:00`).toLocaleDateString("es-CL", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const opened =
    (gridView && grid?.bookings.find((b) => b.id === openId)) || null;

  // Tarjeta de una reserva (la misma para el día, la próxima y la grilla)
  const renderBooking = (b: AgendaBooking) => (
    <li key={b.id} className="p-4">
      <AgendaBookingCard
        booking={b}
        now={now}
        showMember={members.length > 1}
        drafts={drafts[b.id] ?? 0}
        actions={actions}
      />
    </li>
  );

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold tracking-tight">Agenda</h1>
        {canCreate && (
          <Button
            className="h-10 sm:h-auto"
            onClick={() => {
              setNotice("");
              setCreating({});
            }}
          >
            {v.newBooking}
          </Button>
        )}
      </div>

      {/* En el celular: una fila con el día y otra con el filtro a todo el
          ancho */}
      <div className="my-4 flex flex-wrap items-center gap-2">
        <div className="flex w-full items-center gap-1.5 sm:w-auto sm:gap-2">
          <Button
            variant="secondary"
            aria-label="Día anterior"
            className="px-2.5 sm:px-4"
            onClick={() => shift(-1)}
          >
            ←
          </Button>
          <Input
            type="date"
            aria-label="Día"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="min-w-0 flex-1 px-2 sm:w-auto sm:flex-none sm:px-3"
          />
          <Button
            variant="secondary"
            aria-label="Día siguiente"
            className="px-2.5 sm:px-4"
            onClick={() => shift(1)}
          >
            →
          </Button>
          <Button
            variant="secondary"
            className="px-3 sm:px-4"
            onClick={() => setDate(today(new Date()))}
          >
            Hoy
          </Button>
        </div>
        {canGrid && (
          <div
            role="group"
            aria-label="Vista"
            className="inline-flex max-w-full rounded-control border border-line bg-paper p-1"
          >
            {VIEWS.map((o) => (
              <button
                key={o.key}
                type="button"
                aria-pressed={view === o.key}
                onClick={() => chooseView(o.key)}
                className={`inline-flex h-10 min-w-0 items-center rounded-[calc(var(--radius-control)_-_4px)] px-4 text-sm font-medium transition-colors sm:h-8 ${
                  view === o.key
                    ? "bg-white text-ink ring-1 ring-line"
                    : "text-muted hover:text-ink"
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        )}
        {/* En la grilla las columnas reemplazan el filtro */}
        {members.length > 1 && !gridView && (
          <select
            aria-label={v.member}
            value={memberId}
            onChange={(e) => setMemberId(e.target.value)}
            className="w-full rounded-control border border-gray-300 bg-white px-3 py-2 text-base sm:w-auto sm:pointer-fine:text-sm"
          >
            <option value="">{v.allMembers}</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* "Actualizar" junto a la hora de la última carga, con color y texto
          también en el celular: deja claro que la agenda no está en vivo */}
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-gray-600">{capitalize(dayLabel)}</p>
          {updatedAt && (
            <p className="mt-0.5 text-xs text-gray-500">
              Actualizada a las {time(updatedAt)}
            </p>
          )}
        </div>
        <Button
          variant="secondary"
          className="flex h-10 shrink-0 items-center gap-1.5 border-indigo-200 bg-indigo-50 py-0 text-indigo-700 hover:bg-indigo-100 sm:h-9"
          disabled={refreshing}
          onClick={refresh}
        >
          <RefreshIcon
            className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
          />
          Actualizar
        </Button>
      </div>

      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
      {notice && !error && (
        <p role="status" className="mb-3 text-sm text-green-700">
          {notice}
        </p>
      )}

      {/* Fijo arriba, el día que sea: no son de un día ni de una hora */}
      {openOrders > 0 && (
        <Link
          href="/dashboard/orders"
          className="mb-4 flex items-center justify-between gap-3 rounded-card border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900 transition-colors hover:bg-indigo-100"
        >
          <span className="font-medium">
            {openOrders === 1
              ? "1 pedido por retirar"
              : `${openOrders} pedidos por retirar`}
          </span>
          <span className="shrink-0 whitespace-nowrap">Ver pedidos →</span>
        </Link>
      )}

      {/* Fijo arriba, el día que sea: pagaron y se quedaron sin hora, y el
          dinero está en la cuenta de Mercado Pago del negocio */}
      {unmatched.length > 0 && (
        <section
          aria-labelledby="unmatched-title"
          className="mb-4 rounded-card border border-amber-200 bg-amber-50 p-4"
        >
          <h2
            id="unmatched-title"
            className="text-base font-semibold tracking-tight text-amber-900"
          >
            {unmatchedTitle(unmatched)}
          </h2>
          <p className="mt-1 text-sm text-amber-900">
            {unmatched.some((p) => p.kind !== "order")
              ? unmatched.some((p) => p.kind === "order")
                ? "Pagaron con Mercado Pago cuando la hora ya no estaba o el pedido ya se había cancelado. Devuélveles el pago desde tu cuenta de Mercado Pago o dales otra hora, y márcalo como resuelto."
                : "Pagaron con Mercado Pago cuando la hora ya no estaba. Devuélveles el pago desde tu cuenta de Mercado Pago o dales otra hora, y márcalo como resuelto."
              : "Pagaron con Mercado Pago un pedido que ya se había cancelado. Devuélveles el pago desde tu cuenta de Mercado Pago y márcalo como resuelto."}
          </p>
          <ul className="mt-3 flex flex-col gap-2">
            {unmatched.map((p) => (
              <li
                key={p.id}
                className="rounded-control border border-amber-200 bg-white p-3"
              >
                <p className="font-medium">
                  {p.customer.name} pagó{" "}
                  <span className="tabular-nums">{formatPrice(p.amount)}</span>
                </p>
                <p className="mt-0.5 text-sm text-gray-600 wrap-anywhere">
                  {p.kind === "order" ? (
                    <>Pedido: {p.products.map(productLine).join(", ")}</>
                  ) : (
                    <>
                      {p.services.join(" + ")} ·{" "}
                      {capitalize(nextDay(p.startsAt))},{" "}
                      <span className="time">{time(p.startsAt)}</span> · con{" "}
                      {p.member.displayName}
                    </>
                  )}
                </p>
                {!isErasedEmail(p.customer.email) && (
                  <p className="mt-0.5 text-sm text-gray-600 wrap-anywhere">
                    {p.customer.email}
                    {p.customer.phone && ` · ${p.customer.phone}`}
                  </p>
                )}
                {p.refundedAmount > 0 && (
                  <p className="mt-0.5 text-sm text-gray-600">
                    Ya se le devolvieron {formatPrice(p.refundedAmount)}
                  </p>
                )}
                <Button
                  variant="secondary"
                  className="mt-2 h-10 py-0 sm:h-auto sm:py-1"
                  onClick={() => resolveUnmatched(p)}
                >
                  Marcar como resuelto
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {gridView ? (
        grid && (
          <AgendaGrid
            data={grid}
            now={isToday ? now : undefined}
            onOpen={(b) => setOpenId(b.id)}
            // Un día que ya pasó no tiene horas libres
            onCreate={
              canCreate && date >= today(now)
                ? (memberId, startsAt) => {
                    setNotice("");
                    setCreating({ memberId, startsAt });
                  }
                : undefined
            }
          />
        )
      ) : (
        <ul className="divide-y divide-gray-200 rounded-card border border-line bg-white">
          {upcoming.map(renderBooking)}
          {upcoming.length === 0 && (
            <li className="p-6 text-center text-sm text-gray-500">
              {bookings.length === 0
                ? "Sin reservas este día."
                : "No quedan reservas por hoy."}
            </li>
          )}
        </ul>
      )}

      {showNext && next && (
        <section className="mt-8">
          <h2 className="text-base font-semibold tracking-tight">
            Próxima reserva
          </h2>
          <p className="mb-3 mt-1 text-sm text-gray-600">
            {capitalize(nextDay(next.startsAt))}
          </p>
          <ul className="divide-y divide-gray-200 rounded-card border border-line bg-white">
            {renderBooking(next)}
          </ul>
        </section>
      )}

      {/* Sin atenuar y con sus botones: aquí se marcan Completada / No se presentó */}
      {!gridView && past.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-3 text-base font-semibold tracking-tight">
            Ya pasaron
          </h2>
          <ul className="divide-y divide-gray-200 rounded-card border border-line bg-white">
            {past.map(renderBooking)}
          </ul>
        </section>
      )}

      {opened && (
        <BookingSheet booking={opened} onClose={() => setOpenId(null)}>
          <AgendaBookingCard
            booking={opened}
            now={now}
            showMember
            drafts={drafts[opened.id] ?? 0}
            actions={actions}
          />
        </BookingSheet>
      )}

      {creating && (
        <NewBookingSheet
          initialDate={date}
          initialMemberId={creating.memberId}
          initialTime={creating.startsAt}
          onClose={() => setCreating(null)}
          onCreated={created}
        />
      )}

      {dialogs}
    </div>
  );
}

export default function AgendaPage() {
  return (
    <Suspense fallback={null}>
      <AgendaContent />
    </Suspense>
  );
}
