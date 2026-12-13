import { workingIntervals } from '../availability/compute-slots';

// Agenda en grilla (docs/plan-agenda-grilla.md): una columna por agenda con su
// horario del día y sus bloqueos, y el rango de horas que la grilla dibuja. Es
// una función pura (sin base) para probarla directo; AgendaService.grid carga
// los datos

export interface GridMemberInput {
  id: string;
  displayName: string;
}

export interface GridHoursInput {
  memberId: string;
  opensAt: string; // "09:00"
  closesAt: string; // "18:00"
  breakStartsAt: string | null;
  breakEndsAt: string | null;
}

export interface GridBlockInput {
  memberId: string | null; // null = todo el negocio
  startsAt: Date;
  endsAt: Date;
  reason: string | null;
}

export interface GridBookingInput {
  memberId: string;
  startsAt: Date;
  endsAt: Date;
}

export interface GridSpan {
  start: Date;
  end: Date;
}

export interface GridColumn {
  id: string;
  displayName: string;
  spans: GridSpan[]; // horario del día, sin el almuerzo
  blocks: (GridSpan & { reason: string | null })[]; // recortados al día
}

export interface GridDay {
  range: GridSpan | null; // null: nadie atiende y no hay reservas
  members: GridColumn[];
}

export function gridDay(input: {
  date: string; // fecha local del negocio, "2026-12-13"
  timezone: string;
  // Lo que abarca el día en la Agenda (agendaRange de agenda-day.ts): de 00:00
  // a 00:00, o corrido si un horario pasa la medianoche
  window: GridSpan;
  members: GridMemberInput[]; // en el orden en que se muestran
  hours: GridHoursInput[]; // las del día de la semana de `date`
  blocks: GridBlockInput[];
  bookings: GridBookingInput[]; // las que no están canceladas
}): GridDay {
  const { start: dayStart, end: dayEnd } = input.window;
  const clip = (start: Date, end: Date): GridSpan => ({
    start: start < dayStart ? dayStart : start,
    end: end > dayEnd ? dayEnd : end,
  });

  const members = input.members.map((m): GridColumn => {
    const hours = input.hours.find((h) => h.memberId === m.id);
    return {
      id: m.id,
      displayName: m.displayName,
      // La jornada puede terminar al día siguiente
      spans: hours
        ? workingIntervals({
            date: input.date,
            timezone: input.timezone,
            ...hours,
          }).map((s) => ({ start: s.startsAt, end: s.endsAt }))
        : [],
      blocks: input.blocks
        .filter(
          (b) =>
            (b.memberId === null || b.memberId === m.id) &&
            b.startsAt < dayEnd &&
            b.endsAt > dayStart,
        )
        .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
        .map((b) => ({ ...clip(b.startsAt, b.endsAt), reason: b.reason })),
    };
  });

  // De la primera apertura al último cierre, estirado por las reservas para
  // que ninguna quede fuera. Los bloqueos no lo estiran: uno de todo el día lo
  // volvería de 24 horas
  const edges = [
    ...members.flatMap((m) => m.spans),
    ...input.bookings.map((b) => clip(b.startsAt, b.endsAt)),
  ];
  const range = edges.length
    ? {
        start: new Date(Math.min(...edges.map((e) => e.start.getTime()))),
        end: new Date(Math.max(...edges.map((e) => e.end.getTime()))),
      }
    : null;

  return { range, members };
}
