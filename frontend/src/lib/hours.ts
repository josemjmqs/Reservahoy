// Horas de un día del horario, como las edita el panel: al quitar el almuerzo
// sus horas se conservan (hasBreak en false) por si se vuelve a agregar
export interface DayHours {
  opensAt: string;
  closesAt: string;
  hasBreak: boolean;
  breakStartsAt: string;
  breakEndsAt: string;
}

// Horario pasada la medianoche (docs/plan-medianoche.md): un cierre que no es
// posterior a la apertura es del día siguiente ("18:00 a 01:00"), hasta las
// NEXT_DAY_CLOSE_MAX. Igual que backend/src/working-hours/overnight.ts
export const NEXT_DAY_CLOSE_MAX = "06:00";

const DAY = 24 * 60;

export const closesNextDay = (opensAt: string, closesAt: string) =>
  closesAt <= opensAt;

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

// Minutos desde la apertura (lo anterior a ella es del día siguiente)
const minutesFromOpen = (opensAt: string, time: string) =>
  (toMin(time) - toMin(opensAt) + DAY) % DAY;

// Mismas reglas que el backend (dayHoursError, set-working-hours.dto.ts), para
// avisar qué día está mal antes de guardar; lo revisa
// backend/src/shared-rules.spec.ts. Las horas HH:MM se comparan como texto
export function dayError(d: DayHours): string | null {
  if (closesNextDay(d.opensAt, d.closesAt) && d.closesAt > NEXT_DAY_CLOSE_MAX) {
    return `el cierre debe ser después de la apertura o, si es del día siguiente, hasta las ${NEXT_DAY_CLOSE_MAX}`;
  }
  if (!d.hasBreak) return null;
  // Minutos desde la apertura: un almuerzo puede ser después de la medianoche
  const close = minutesFromOpen(d.opensAt, d.closesAt) || DAY;
  const start = minutesFromOpen(d.opensAt, d.breakStartsAt);
  const end = minutesFromOpen(d.opensAt, d.breakEndsAt);
  if (start === 0 || start >= close || end === 0 || end >= close) {
    return "el almuerzo debe quedar dentro del horario, después de abrir y antes de cerrar";
  }
  if (start >= end) {
    return "el almuerzo debe empezar antes de terminar";
  }
  return null;
}

const WEEKDAY_NAMES = [
  "domingo",
  "lunes",
  "martes",
  "miércoles",
  "jueves",
  "viernes",
  "sábado",
];

// Reglas entre días, como weekHoursError del backend: una jornada que pasa la
// medianoche termina antes de que abra la del día siguiente
export function weekError(
  days: { weekday: number; opensAt: string; closesAt: string }[],
): string | null {
  for (const d of days) {
    if (!closesNextDay(d.opensAt, d.closesAt)) continue;
    const next = days.find((n) => n.weekday === (d.weekday + 1) % 7);
    if (next && next.opensAt < d.closesAt) {
      return `El ${WEEKDAY_NAMES[d.weekday]} cierra a las ${d.closesAt} del día siguiente, después de que abre el ${WEEKDAY_NAMES[next.weekday]}`;
    }
  }
  return null;
}
