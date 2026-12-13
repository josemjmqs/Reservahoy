// Qué día de la Agenda es "Hoy" (docs/plan-medianoche.md). Un día de la Agenda
// es la jornada que abre ese día: si el horario del lunes cierra a la 01:00
// del martes, el martes de la Agenda empieza a la 01:00 y, hasta entonces,
// "Hoy" sigue siendo el lunes. `dayStarts` es la hora en que empieza cada día
// de la semana (0 = domingo), de GET /agenda/day-starts (dayStartTime en
// backend/src/agenda/agenda-day.ts); sin ellas, el día calendario. Sin
// dependencias: lo prueba backend/src/shared-rules.spec.ts contra agendaRange

const pad = (n: number) => String(n).padStart(2, "0");

// YYYY-MM-DD de un día corrido en `days` (sin horas: no le afecta el cambio
// de horario)
const shiftDate = (y: number, m: number, d: number, days: number) => {
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
};

export function agendaToday(
  now: Date,
  timezone: string,
  dayStarts: string[] | null,
): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  const [y, m, d] = [parts.year, parts.month, parts.day].map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const time = `${parts.hour}:${parts.minute}`;
  const start = dayStarts?.[weekday] ?? "00:00";
  return shiftDate(y, m, d, time < start ? -1 : 0);
}
