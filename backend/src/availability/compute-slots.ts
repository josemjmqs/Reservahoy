import { DateTime } from 'luxon';
import { closesNextDay } from '../working-hours/overnight';

export interface Interval {
  startsAt: Date;
  endsAt: Date;
}

export interface ComputeSlotsInput {
  date: string; // "2026-11-02", fecha local del negocio
  timezone: string; // "America/Santiago"
  opensAt: string; // "09:00"
  closesAt: string; // "18:00"
  breakStartsAt?: string | null; // "13:00", descanso opcional (almuerzo)
  breakEndsAt?: string | null; // "14:00"
  durationMin: number;
  busy: Interval[]; // reservas activas + bloqueos
  stepMin?: number; // cada cuánto se ofrece una hora (por defecto, la duración)
  now?: Date; // para no ofrecer horas pasadas
}

// Tramos de atención del día en hora local: el horario completo o, con
// descanso, la mañana y la tarde por separado
export function workingSpans(
  opensAt: string,
  closesAt: string,
  breakStartsAt?: string | null,
  breakEndsAt?: string | null,
): [string, string][] {
  if (!breakStartsAt || !breakEndsAt) return [[opensAt, closesAt]];
  return [
    [opensAt, breakStartsAt],
    [breakEndsAt, closesAt],
  ];
}

export interface DayHoursInput {
  date: string; // "2026-11-02", fecha local del negocio (la de la apertura)
  timezone: string;
  opensAt: string;
  closesAt: string;
  breakStartsAt?: string | null;
  breakEndsAt?: string | null;
}

// Tramos de atención de la jornada de `date` como fechas reales: el horario
// completo o, con descanso, la mañana y la tarde. La jornada puede pasar la
// medianoche (docs/plan-medianoche.md): una hora anterior a la apertura es del
// día siguiente, y el cierre también si es igual a ella (24 horas). Cada hora
// se arma en la zona del negocio, así el horario sigue en hora local aunque
// cambie el horario de verano
export function workingIntervals(input: DayHoursInput): Interval[] {
  const day = DateTime.fromISO(input.date, { zone: input.timezone });
  const at = (time: string, nextDay: boolean) => {
    const [hour, minute] = time.split(':').map(Number);
    return (nextDay ? day.plus({ days: 1 }) : day)
      .set({ hour, minute })
      .toJSDate();
  };
  const { opensAt, closesAt } = input;
  return workingSpans(
    opensAt,
    closesAt,
    input.breakStartsAt,
    input.breakEndsAt,
  ).map(([from, to]) => ({
    startsAt: at(from, from < opensAt),
    // El final de un tramo es el comienzo del almuerzo (siempre después de
    // abrir) o el cierre
    endsAt: at(
      to,
      to === closesAt ? closesNextDay(opensAt, closesAt) : to < opensAt,
    ),
  }));
}

export function computeSlots(input: ComputeSlotsInput): Date[] {
  const { durationMin, busy, stepMin = durationMin, now = new Date() } = input;
  const step = stepMin * 60000;
  const length = durationMin * 60000;

  const slots: Date[] = [];
  // Cada tramo tiene su propia grilla: después del almuerzo se vuelve a
  // ofrecer desde la hora en que termina, y una reserva (aunque tenga varios
  // servicios, es un solo bloque) nunca cruza el descanso. Los minutos se
  // suman sobre la hora real: una jornada que pasa la medianoche del cambio de
  // horario sigue con reservas del mismo largo
  for (const span of workingIntervals(input)) {
    const closeMs = span.endsAt.getTime();
    for (let s = span.startsAt.getTime(); s + length <= closeMs; s += step) {
      const e = s + length;
      const isFuture = s > now.getTime();
      const overlaps = busy.some(
        (b) => s < b.endsAt.getTime() && e > b.startsAt.getTime(),
      );
      if (isFuture && !overlaps) slots.push(new Date(s));
    }
  }
  return slots;
}
