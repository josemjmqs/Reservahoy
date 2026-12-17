import type { PrismaService } from '../prisma/prisma.service';
import { jornadaMinutes, minutesFromOpen } from '../working-hours/overnight';

// El horario del local para los correos de un pedido (docs/plan-productos.md,
// PR 3b): cada día, desde la primera apertura hasta el último cierre de
// quienes atienden, como el horario de hoy de la página pública (sin
// descansos). Los días con el mismo horario seguidos van juntos: "Lunes a
// viernes: 09:00 a 18:00". Los días sin horario no aparecen

const DAY_NAMES = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
];
// La semana desde el lunes (weekday: 0 = domingo)
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const DAY = 24 * 60;

const toMin = (hhmm: string) => minutesFromOpen('00:00', hhmm);
const hhmm = (min: number) => {
  const m = ((min % DAY) + DAY) % DAY;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

export interface WeekdayHours {
  weekday: number;
  opensAt: string;
  closesAt: string;
}

// Desde la primera apertura hasta el último cierre de ese día, o null si
// nadie atiende. Un cierre del día siguiente se cuenta después de la
// medianoche (de 18:00 a 01:00)
function dayRange(
  hours: WeekdayHours[],
  weekday: number,
): { from: string; to: string } | null {
  const day = hours.filter((h) => h.weekday === weekday);
  if (!day.length) return null;
  const start = Math.min(...day.map((h) => toMin(h.opensAt)));
  const end = Math.max(
    ...day.map((h) => toMin(h.opensAt) + jornadaMinutes(h.opensAt, h.closesAt)),
  );
  return { from: hhmm(start), to: hhmm(end) };
}

const daysLabel = (days: number[]) => {
  const first = DAY_NAMES[days[0]];
  if (days.length === 1) return first;
  const last = DAY_NAMES[days[days.length - 1]].toLowerCase();
  return days.length === 2 ? `${first} y ${last}` : `${first} a ${last}`;
};

// Los días seguidos con el mismo horario, juntos: la página del pedido
// (/pedido/[token]) muestra cada hora con su estilo
export interface HoursGroup {
  days: string;
  from: string;
  to: string;
}

export function weeklyHourGroups(hours: WeekdayHours[]): HoursGroup[] {
  const groups: { days: number[]; from: string; to: string }[] = [];
  let previous: string | null = null;
  for (const weekday of WEEK) {
    const range = dayRange(hours, weekday);
    const key = range && `${range.from}-${range.to}`;
    if (range && key === previous) {
      groups[groups.length - 1].days.push(weekday);
    } else if (range) {
      groups.push({ days: [weekday], ...range });
    }
    previous = key;
  }
  return groups.map((g) => ({
    days: daysLabel(g.days),
    from: g.from,
    to: g.to,
  }));
}

// Para los correos: "Lunes a viernes: 09:00 a 18:00"
export const weeklyHours = (hours: WeekdayHours[]): string[] =>
  weeklyHourGroups(hours).map((g) => `${g.days}: ${g.from} a ${g.to}`);

// Los horarios de quienes atienden en el negocio, para armar el del local
export const pickupHours = (
  prisma: PrismaService,
  businessId: string,
): Promise<WeekdayHours[]> =>
  prisma.workingHours.findMany({
    where: { member: { businessId, active: true, bookable: true } },
    select: { weekday: true, opensAt: true, closesAt: true },
  });
