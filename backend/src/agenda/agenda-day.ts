import { DateTime } from 'luxon';
import { closesNextDay } from '../working-hours/overnight';

// Un día de la Agenda (la lista y la grilla) es la jornada que abre ese día
// (docs/plan-medianoche.md): si el horario del día anterior pasa la medianoche,
// lo que empieza antes de su último cierre ("lunes de 18:00 a 01:00": una
// reserva el martes a las 00:00) es del día anterior. Sin horarios así, el día
// va de 00:00 a 00:00, como siempre

export interface AgendaHours {
  weekday: number; // 0 = domingo ... 6 = sábado
  opensAt: string;
  closesAt: string;
}

// Hora local en que empieza el día `weekday` en la Agenda: el último cierre
// de madrugada de la jornada del día anterior, o las 00:00
export function dayStartTime(hours: AgendaHours[], weekday: number): string {
  const previous = (weekday + 6) % 7;
  return (
    hours
      .filter(
        (h) => h.weekday === previous && closesNextDay(h.opensAt, h.closesAt),
      )
      .map((h) => h.closesAt)
      .sort()
      .at(-1) ?? '00:00'
  );
}

const dayStart = (day: DateTime, hours: AgendaHours[]) => {
  const time = dayStartTime(hours, day.weekday % 7);
  // startOf('day'): el día del cambio de horario en Chile no tiene 00:00
  if (time === '00:00') return day.startOf('day');
  const [hour, minute] = time.split(':').map(Number);
  return day.startOf('day').set({ hour, minute });
};

// Desde y hasta (sin incluirlo) de los días `from` a `to` de la Agenda, en UTC
export function agendaRange(
  from: string,
  to: string,
  timezone: string,
  hours: AgendaHours[],
) {
  const first = DateTime.fromISO(from, { zone: timezone });
  const last = DateTime.fromISO(to, { zone: timezone });
  return {
    start: dayStart(first, hours).toJSDate(),
    end: dayStart(last.plus({ days: 1 }), hours).toJSDate(),
  };
}

// Día de la Agenda (YYYY-MM-DD) que muestra lo que empieza en `instant`: el de
// su fecha local, o el anterior si empieza antes de que empiece ese día (la
// madrugada de una jornada que pasó la medianoche). Es el `date` de los
// enlaces a la Agenda de los correos y los avisos push, que en su texto dicen
// la fecha real. Usa el mismo comienzo que agendaRange, así la reserva está
// en el día que abre el enlace
export function agendaDayOf(
  instant: Date,
  timezone: string,
  hours: AgendaHours[],
): string {
  const local = DateTime.fromJSDate(instant, { zone: timezone });
  const day =
    instant < dayStart(local, hours).toJSDate()
      ? local.minus({ days: 1 })
      : local;
  return day.toISODate()!;
}
