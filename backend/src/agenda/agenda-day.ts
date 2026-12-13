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

// Día de la Agenda (YYYY-MM-DD) en que aparece algo que empieza en `instant`:
// el día calendario, o el anterior si empieza antes de que empiece ese día
// (de madrugada, en la jornada del día anterior). Es el día de los enlaces a
// la Agenda de los correos y avisos push; la misma regla que agendaToday del
// panel (frontend/src/lib/agenda-day.ts)
export function agendaDate(
  instant: Date,
  timezone: string,
  hours: AgendaHours[],
): string {
  const local = DateTime.fromJSDate(instant, { zone: timezone });
  const start = dayStartTime(hours, local.weekday % 7);
  const day =
    local.toFormat('HH:mm') < start ? local.minus({ days: 1 }) : local;
  return day.toISODate()!;
}
