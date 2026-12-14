"use client";

// "Nueva reserva" en la Agenda (docs/plan-reservas-panel.md, PR 3b-2): anotar
// la reserva que llegó por WhatsApp, por teléfono o en el mostrador. En un
// panel que sube desde abajo en el celular y va centrado desde `sm`, como
// BookingSheet. Ofrece las mismas horas que la página pública (useSlots y
// SlotGrid, con su ruta): la del panel tiene que caer en una hora libre. Quien
// ve la agenda de todos elige a quién; el profesional reserva para sí. El
// cliente puede no dejar correo: sin él no se le escribe. Desde un espacio
// libre de la grilla (PR 3c) llega con esa agenda, que queda fija (solo sus
// servicios), y esa hora, que se elige sola si está entre las libres para lo
// elegido. Se monta solo mientras está abierto
import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api";
import { agendaDay } from "@/lib/agenda";
import { MAX_SERVICES_PER_BOOKING } from "@/lib/booking-limits";
import { capitalize, formatTime, publicDuration } from "@/lib/format";
import { can, useMe, useVocabulary } from "@/lib/me";
import { formatPrice } from "@/lib/payments";
import { categoryTree, flattenTree } from "@/lib/services";
import type { PublicBusiness } from "@/lib/types";
import { DayStrip } from "./DayStrip";
import { SlotGrid, useSlots } from "./SlotPicker";
import { Button, Field, Input, Textarea } from "./ui";

type Service = PublicBusiness["services"][number];

// Lo que la Agenda necesita para mostrarla: su día (el de la jornada, como
// el de la Agenda), su hora y a quién
export type CreatedBooking = {
  date: string;
  startsAt: string;
  memberId: string;
  memberName: string;
};

const sectionTitle = "mb-2 text-sm font-semibold text-ink";
const ms = (s: string) => new Date(s).getTime();

export function NewBookingSheet({
  initialDate,
  initialMemberId,
  initialTime,
  onClose,
  onCreated,
}: {
  // El día que se está viendo en la Agenda; si ya pasó, parte en hoy
  initialDate: string;
  // Desde la grilla: la columna y el inicio (instante ISO) del espacio tocado
  initialMemberId?: string;
  initialTime?: string;
  onClose: () => void;
  onCreated: (booking: CreatedBooking) => void;
}) {
  const me = useMe();
  const v = useVocabulary();
  const wholeAgenda = can(me, "wholeAgenda");
  const slug = me.membership.business.slug;

  // Los servicios, quién hace cada uno, el hoy del negocio y los días
  // cerrados: lo mismo que ve la página pública
  const [business, setBusiness] = useState<PublicBusiness | null>(null);
  const [loadError, setLoadError] = useState("");
  // En el orden en que se marcaron (es el orden en que se hacen)
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [chosenMember, setChosenMember] = useState(initialMemberId ?? "");
  const [date, setDate] = useState(initialDate);
  const [startsAt, setStartsAt] = useState("");
  // La hora tocada en la grilla: se elige cuando llegan las horas libres y
  // está entre ellas. Se olvida al cambiar de día o al elegir otra
  const [wantedTime, setWantedTime] = useState(initialTime ?? "");
  const [form, setForm] = useState({
    name: "",
    phone: "",
    email: "",
    notes: "",
  });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const customerRef = useRef<HTMLFieldSetElement>(null);

  useEffect(() => {
    api<PublicBusiness>(`/public/${slug}`)
      .then((b) => {
        setBusiness(b);
        // Un día que ya pasó no tiene horas: parte en hoy (el del negocio;
        // un backend anterior no lo manda)
        const today = b.today;
        if (today) setDate((d) => (d < today ? today : d));
      })
      .catch((e) =>
        setLoadError(e instanceof Error ? e.message : "Error inesperado"),
      );
  }, [slug]);

  // A quién se le puede anotar: quien ve la agenda de todos, a cualquiera que
  // atiende; el profesional, solo a sí mismo (y solo sus servicios)
  const members = (business?.members ?? []).filter(
    (m) => wholeAgenda || m.id === me.membership.memberId,
  );
  // La agenda de la columna tocada en la grilla: queda fija y se ofrecen solo
  // sus servicios, como al profesional (si ya no atiende, se elige como desde
  // el botón)
  const pinned = initialMemberId
    ? members.find((m) => m.id === initialMemberId)
    : undefined;
  const offeredBy = pinned ? [pinned] : wholeAgenda ? null : members;
  const services = (business?.services ?? []).filter(
    (s) =>
      !offeredBy ||
      offeredBy.some((m) => m.services.some((x) => x.serviceId === s.id)),
  );
  // Quienes hacen todos los servicios elegidos; si es uno solo, queda elegido
  const eligible = members.filter((m) =>
    serviceIds.every((id) => m.services.some((s) => s.serviceId === id)),
  );
  const memberId = eligible.some((m) => m.id === chosenMember)
    ? chosenMember
    : eligible.length === 1
      ? eligible[0].id
      : "";
  const member = eligible.find((m) => m.id === memberId);
  const searching = serviceIds.length > 0 && !!memberId;
  // Elegir a quién: quien ve la agenda de todos, si lo elegido lo hacen
  // varios (desde la grilla ya viene elegido)
  const chooseMember =
    wholeAgenda && !pinned && serviceIds.length > 0 && eligible.length > 1;

  const {
    slots,
    loading: slotsLoading,
    reload,
  } = useSlots({
    slug,
    // Sin a quién no busca (el backend necesita saberlo para anotarla)
    serviceIds: searching ? serviceIds : [],
    date,
    memberId,
    // Horas nuevas: se olvida la hora elegida, salvo la tocada en la grilla
    // si está entre ellas; si fallaron, se muestra por qué
    onResult: (err, found) => {
      if (err) return setError(err);
      setStartsAt(
        (wantedTime && found.find((s) => ms(s) === ms(wantedTime))) || "",
      );
      setError("");
    },
  });

  // Si la hora tocada en la grilla no está, las libres más cercanas a ella:
  // la anterior y la siguiente
  const wantedMs = wantedTime ? ms(wantedTime) : 0;
  const nearest = wantedTime
    ? [
        slots.filter((s) => ms(s) < wantedMs).at(-1),
        slots.find((s) => ms(s) > wantedMs),
      ].filter((s): s is string => !!s)
    : [];

  function toggleService(id: string) {
    setServiceIds((ids) =>
      ids.includes(id)
        ? ids.filter((x) => x !== id)
        : ids.length < MAX_SERVICES_PER_BOOKING
          ? [...ids, id]
          : ids,
    );
    setStartsAt("");
  }

  // Al elegir la hora, los datos del cliente suben a la vista (en el celular
  // quedan debajo de la grilla de horas)
  function chooseTime(s: string) {
    setStartsAt(s);
    setWantedTime("");
    requestAnimationFrame(() =>
      customerRef.current?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "auto"
          : "smooth",
        block: "start",
      }),
    );
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!startsAt || !member) return;
    setSaving(true);
    setError("");
    const optional = (value: string) => value.trim() || undefined;
    try {
      await api("/agenda/bookings", {
        method: "POST",
        body: JSON.stringify({
          serviceIds,
          memberId: member.id,
          startsAt,
          name: form.name,
          email: optional(form.email),
          phone: optional(form.phone),
          notes: optional(form.notes),
        }),
      });
      onCreated({
        date,
        startsAt,
        memberId: member.id,
        memberName: member.displayName,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Error inesperado";
      // La hora se tomó mientras tanto: las horas al día, sin la elegida.
      // Otro error (un dato mal escrito) deja todo como estaba
      if (err instanceof ApiError && err.status === 409) {
        setWantedTime("");
        try {
          await reload();
          setStartsAt("");
        } catch {
          // el error de la reserva es el que importa mostrar
        }
      }
      setError(message);
    } finally {
      setSaving(false);
    }
  }

  const groups = flattenTree(categoryTree(services, "Otros"));
  const maxReached = serviceIds.length >= MAX_SERVICES_PER_BOOKING;

  const serviceRow = (s: Service) => {
    const position = serviceIds.indexOf(s.id);
    const selected = position >= 0;
    return (
      <li key={s.id}>
        <button
          type="button"
          aria-pressed={selected}
          disabled={!selected && maxReached}
          onClick={() => toggleService(s.id)}
          className={`flex min-h-12 w-full items-center gap-3 rounded-control border px-3 py-2 text-left transition-colors disabled:opacity-50 ${
            selected
              ? "border-accent bg-accent-soft"
              : "border-line bg-white hover:border-gray-400"
          }`}
        >
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-ink wrap-anywhere">
              {s.name}
            </span>
            <span className="block text-xs text-muted">
              {publicDuration(s)}
              {s.price !== null && ` · ${formatPrice(s.price)}`}
            </span>
          </span>
          {/* Con más de uno elegido, el número dice en qué orden se hacen */}
          <span
            aria-hidden
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${
              selected
                ? "border-accent bg-accent text-white"
                : "border-gray-300 bg-white"
            }`}
          >
            {selected && (serviceIds.length > 1 ? position + 1 : "✓")}
          </span>
        </button>
      </li>
    );
  };

  return (
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      aria-labelledby="new-booking-title"
      // Esc cierra por el mismo camino que "Cancelar". Tocar fuera no la
      // cierra: se perdería lo escrito
      onCancel={(e) => {
        e.preventDefault();
        if (!saving) onClose();
      }}
      className="m-0 mt-auto max-h-[calc(100dvh-2rem)] w-full max-w-none overflow-y-auto rounded-t-sheet bg-white p-0 text-gray-900 shadow-float backdrop:bg-black/40 sm:m-auto sm:max-w-lg sm:rounded-sheet"
    >
      <form onSubmit={submit} className="px-4 sm:px-5">
        {/* El título y los botones quedan a la vista mientras se recorre la
            hoja (la lista de servicios puede ser larga) */}
        <h2
          id="new-booking-title"
          className="sticky top-0 z-10 -mx-4 bg-white px-4 pt-4 pb-2 text-lg font-semibold tracking-tight sm:-mx-5 sm:px-5 sm:pt-5"
        >
          {v.newBooking}
        </h2>

        {loadError && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            {loadError}
          </p>
        )}
        {!business && !loadError && (
          <div
            className="mt-4 flex animate-pulse flex-col gap-2"
            aria-busy="true"
            aria-label="Cargando"
          >
            <div className="h-12 rounded-control bg-gray-200/70" />
            <div className="h-12 rounded-control bg-gray-200/70" />
          </div>
        )}

        {business && (
          <>
            {pinned && (
              <p className="mt-1 text-sm text-muted">
                {v.member}:{" "}
                <span className="font-medium text-ink">
                  {pinned.displayName}
                </span>
              </p>
            )}
            <section aria-labelledby="new-booking-services" className="mt-4">
              <h3 id="new-booking-services" className={sectionTitle}>
                {v.services}
              </h3>
              {services.length === 0 ? (
                <p className="text-sm text-gray-600">{v.noServicesAvailable}</p>
              ) : (
                <div className="flex flex-col gap-3">
                  {groups.map((g) => (
                    <div key={g.path.join("/")}>
                      {groups.length > 1 && (
                        <p className="mb-1.5 text-xs font-medium text-muted">
                          {g.path.join(" › ")}
                        </p>
                      )}
                      <ul className="flex flex-col gap-1.5">
                        {g.services.map(serviceRow)}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
              {serviceIds.length > 1 && (
                <p className="mt-2 text-xs text-muted">{v.sameMemberNote}</p>
              )}
              {maxReached && (
                <p className="mt-2 text-xs text-muted">
                  Máximo {MAX_SERVICES_PER_BOOKING} por reserva
                </p>
              )}
            </section>

            {serviceIds.length > 0 && eligible.length === 0 && (
              <p className="mt-4 text-sm text-gray-600">
                {v.noMemberForServices}
              </p>
            )}

            {chooseMember && (
              <section aria-labelledby="new-booking-member" className="mt-5">
                <h3 id="new-booking-member" className={sectionTitle}>
                  {v.member}
                </h3>
                <div className="flex flex-wrap gap-2">
                  {eligible.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={memberId === m.id}
                      onClick={() => {
                        setChosenMember(m.id);
                        setStartsAt("");
                      }}
                      className={`min-h-10 max-w-full rounded-control border px-3 text-sm wrap-anywhere transition-colors ${
                        memberId === m.id
                          ? "border-accent bg-accent text-white"
                          : "border-line bg-white hover:border-gray-400"
                      }`}
                    >
                      {m.displayName}
                    </button>
                  ))}
                </div>
              </section>
            )}

            {searching && (
              <section aria-labelledby="new-booking-time" className="mt-5">
                <h3 id="new-booking-time" className={sectionTitle}>
                  Día y hora
                </h3>
                <DayStrip
                  value={date}
                  onChange={(d) => {
                    setWantedTime("");
                    setDate(d);
                  }}
                  closedDays={business.closedDays}
                  today={business.today}
                />
                <p className="mb-3 mt-4 text-sm font-medium text-gray-700">
                  {capitalize(agendaDay(`${date}T12:00:00`))}
                </p>
                {/* La hora tocada en la grilla no está entre las libres para
                    lo elegido (no alcanza, o no calza: las horas van de a la
                    duración del servicio desde la apertura) */}
                {wantedTime && !startsAt && !slotsLoading && !error && (
                  <p className="mb-3 text-sm text-gray-600">
                    No hay hora a las{" "}
                    <span className="time">
                      {formatTime(wantedTime, business.timezone)}
                    </span>{" "}
                    para lo elegido.
                    {nearest.length > 0 && (
                      <>
                        {" "}
                        {nearest.length > 1
                          ? "Las más cercanas"
                          : "La más cercana"}
                        :{" "}
                        {nearest.map((s, i) => (
                          <Fragment key={s}>
                            {i > 0 && " y "}
                            <span className="time">
                              {formatTime(s, business.timezone)}
                            </span>
                          </Fragment>
                        ))}
                        .
                      </>
                    )}
                  </p>
                )}
                <SlotGrid
                  slots={slots}
                  loading={slotsLoading}
                  date={date}
                  timeZone={business.timezone}
                  value={startsAt}
                  onChange={chooseTime}
                  hideEmpty={!!error}
                />
              </section>
            )}

            <fieldset
              ref={customerRef}
              className="mt-5 flex scroll-mt-16 flex-col gap-3"
            >
              <legend className={sectionTitle}>Cliente</legend>
              <Field label="Nombre">
                <Input
                  required
                  minLength={2}
                  maxLength={100}
                  autoComplete="off"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </Field>
              <Field label="Teléfono (opcional)">
                <Input
                  type="tel"
                  maxLength={30}
                  autoComplete="off"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
              </Field>
              <Field
                label="Correo (opcional)"
                hint="Si lo escribes, le enviamos la confirmación con su enlace para cancelar."
              >
                <Input
                  type="email"
                  maxLength={254}
                  autoComplete="off"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                />
              </Field>
              <Field label="Notas (opcional)">
                <Textarea
                  rows={2}
                  maxLength={500}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                />
              </Field>
            </fieldset>
          </>
        )}

        <div className="sticky bottom-0 z-10 -mx-4 mt-5 border-t border-line bg-white px-4 pt-3 pb-[max(0.75rem,var(--safe-bottom-max))] sm:-mx-5 sm:px-5 sm:pb-5">
          {error && (
            <p role="alert" className="mb-3 text-sm text-red-600">
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {business && !startsAt && (
              <p className="mr-auto min-w-0 text-sm text-muted">
                {serviceIds.length === 0
                  ? initialTime
                    ? v.newBookingServiceHint
                    : v.newBookingHint
                  : "Elige el día y la hora."}
              </p>
            )}
            <Button
              type="button"
              variant="secondary"
              className="h-10 sm:h-auto"
              disabled={saving}
              onClick={onClose}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              className="h-10 sm:h-auto"
              disabled={!startsAt || !member || saving}
            >
              {saving ? "Guardando..." : "Guardar"}
            </Button>
          </div>
        </div>
      </form>
    </dialog>
  );
}
