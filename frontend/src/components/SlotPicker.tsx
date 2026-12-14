"use client";

// Las horas libres para reservar: la búsqueda (useSlots) y la grilla de botones
// (SlotGrid). Las usan la página pública (/[slug]) y "Nueva reserva" en la
// Agenda (docs/plan-reservas-panel.md, PR 3b), con la misma ruta: las
// horas que ve el negocio son las mismas que ve el cliente
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { formatTime } from "@/lib/format";

// Las horas libres de `serviceIds` (en el orden en que se hacen) el día `date`
// ("YYYY-MM-DD"), con `memberId` o con cualquiera que los haga todos. Sin
// servicios no busca. `onResult` se llama cada vez que llegan las horas de una
// búsqueda nueva, con el mensaje si falló (para olvidar la hora elegida y
// mostrar el error) y las horas encontradas (para elegir una que se pidió
// antes, como la que se tocó en la grilla de la Agenda); una búsqueda que
// quedó vieja se cancela y no lo llama
export function useSlots({
  slug,
  serviceIds,
  date,
  memberId,
  onResult,
}: {
  slug: string;
  serviceIds: string[];
  date: string;
  memberId: string;
  onResult?: (error: string | null, slots: string[]) => void;
}) {
  const [slots, setSlots] = useState<string[]>([]);
  // Para qué búsqueda son las horas de `slots`: si no es la actual, se están
  // cargando (así no se muestra "No hay horas" mientras llega la respuesta)
  const [slotsFor, setSlotsFor] = useState("");
  const serviceKey = serviceIds.join(",");
  const slotsKey = `${serviceKey}|${date}|${memberId}`;

  // La última versión de onResult, sin volver a buscar cuando cambia
  const onResultRef = useRef(onResult);
  useEffect(() => {
    onResultRef.current = onResult;
  });

  const fetchSlots = useCallback(
    (signal?: AbortSignal) =>
      api<{ slots: string[] }>(
        `/public/${slug}/availability?serviceIds=${serviceKey}&date=${date}${
          memberId ? `&memberId=${memberId}` : ""
        }`,
        { signal },
      ),
    [slug, serviceKey, date, memberId],
  );

  useEffect(() => {
    if (!serviceKey || !date) return;
    const controller = new AbortController();
    fetchSlots(controller.signal)
      .then((r) => {
        setSlots(r.slots);
        setSlotsFor(slotsKey);
        onResultRef.current?.(null, r.slots);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setSlots([]);
        setSlotsFor(slotsKey);
        onResultRef.current?.(
          err instanceof Error ? err.message : "Error inesperado",
          [],
        );
      });
    return () => controller.abort();
  }, [fetchSlots, serviceKey, date, slotsKey]);

  // Vuelve a pedir las horas de la búsqueda actual (ej. alguien tomó la hora
  // elegida). Si falla, lanza el error
  const reload = useCallback(async () => {
    setSlots((await fetchSlots()).slots);
  }, [fetchSlots]);

  return { slots, loading: slotsFor !== slotsKey, reload };
}

// Los botones de las horas (`slots`, instantes ISO) del día `date`, en la zona
// del negocio. Las horas después de la medianoche son de este día (la
// jornada), pero su fecha real es la del día siguiente: van bajo "Madrugada
// del…". Sin horas dice que no hay, salvo con `hideEmpty` (cuando ya se
// muestra un error)
export function SlotGrid({
  slots,
  loading,
  date,
  timeZone,
  value,
  onChange,
  hideEmpty = false,
}: {
  slots: string[];
  loading: boolean;
  date: string;
  timeZone: string;
  value: string;
  onChange: (startsAt: string) => void;
  hideEmpty?: boolean;
}) {
  // Fecha real ("YYYY-MM-DD") y nombre del día de una hora, en la zona del
  // negocio
  const dayOf = (iso: string) =>
    new Date(iso).toLocaleDateString("en-CA", { timeZone });
  const weekdayOf = (iso: string) =>
    new Date(iso).toLocaleDateString("es-CL", { weekday: "long", timeZone });

  if (loading)
    return (
      // mismo tamaño que los botones: la página no salta al llegar las horas
      <div
        className="grid grid-cols-4 gap-2 sm:grid-cols-5"
        aria-busy="true"
        aria-label="Buscando horas"
      >
        {Array.from({ length: 8 }, (_, i) => (
          <div
            key={i}
            className="h-10 animate-pulse rounded-control bg-gray-200/70"
          />
        ))}
      </div>
    );

  if (!slots.length)
    return hideEmpty ? null : (
      <p className="rounded-card border border-dashed border-gray-300 p-4 text-center text-sm text-gray-600">
        No hay horas disponibles ese día. Prueba con otro.
      </p>
    );

  return (
    <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
      {slots.map((s, i) => (
        <Fragment key={s}>
          {dayOf(s) !== date && (i === 0 || dayOf(slots[i - 1]) === date) && (
            <p className="col-span-full mt-2 text-sm font-medium text-gray-700 first:mt-0">
              Madrugada del {weekdayOf(s)}
            </p>
          )}
          <button
            type="button"
            aria-pressed={value === s}
            onClick={() => onChange(s)}
            className={`h-10 rounded-control border text-[15px] time transition ${
              value === s
                ? "border-brand bg-brand text-brand-fg"
                : "border-gray-200 bg-white hover:border-brand/40"
            }`}
          >
            {formatTime(s, timeZone)}
          </button>
        </Fragment>
      ))}
    </div>
  );
}
