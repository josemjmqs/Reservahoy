import { DateTime } from 'luxon';
import { agendaRange, type AgendaHours } from '../agenda/agenda-day';

export interface BlockRangeInput {
  timezone: string; // "America/Santiago"
  startDate: string; // "2026-12-24", fecha local del negocio
  endDate: string; // "2026-12-25", inclusiva cuando es día completo
  allDay: boolean;
  startTime?: string; // "13:00", solo si no es día completo
  endTime?: string; // "15:00"
  // Horarios de todo el negocio: con ellos un día completo cubre la jornada
  hours?: AgendaHours[];
}

export interface BlockRange {
  startsAt: Date;
  endsAt: Date;
}

// Convierte fechas y horas locales del negocio a un intervalo UTC [inicio, fin).
// Un bloqueo de día completo cubre los días de la Agenda (agendaRange): del
// inicio del primero al inicio del siguiente al último. Sin horarios pasada
// la medianoche es de 00:00 a 00:00; con ellos (docs/plan-medianoche.md), "todo
// el lunes" con el lunes hasta la 01:00 llega a la 01:00 del martes y deja
// fuera la madrugada de la jornada del domingo. Devuelve null si el rango no
// es válido.
export function resolveBlockRange(input: BlockRangeInput): BlockRange | null {
  const { timezone, startDate, endDate, allDay, startTime, endTime } = input;

  let start: DateTime;
  let end: DateTime;

  if (allDay) {
    const days = agendaRange(startDate, endDate, timezone, input.hours ?? []);
    start = DateTime.fromJSDate(days.start);
    end = DateTime.fromJSDate(days.end);
  } else {
    if (!startTime || !endTime) return null;
    start = DateTime.fromISO(`${startDate}T${startTime}`, { zone: timezone });
    end = DateTime.fromISO(`${endDate}T${endTime}`, { zone: timezone });
  }

  if (!start.isValid || !end.isValid || end <= start) return null;
  return { startsAt: start.toJSDate(), endsAt: end.toJSDate() };
}

// Un bloqueo es de día completo si empieza y termina a medianoche local
export function isAllDay(range: BlockRange, timezone: string): boolean {
  const s = DateTime.fromJSDate(range.startsAt, { zone: timezone });
  const e = DateTime.fromJSDate(range.endsAt, { zone: timezone });
  return +s === +s.startOf('day') && +e === +e.startOf('day');
}

// Límite de duración en días de calendario de la zona del negocio.
// No se usan días de 24 h porque un día local puede durar 23 o 25 h.
export function exceedsDays(
  range: BlockRange,
  timezone: string,
  maxDays: number,
): boolean {
  const limit = DateTime.fromJSDate(range.startsAt, { zone: timezone }).plus({
    days: maxDays,
  });
  return range.endsAt.getTime() > limit.toMillis();
}
