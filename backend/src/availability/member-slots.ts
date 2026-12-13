import type { PrismaClient } from '@prisma/client';
import { DateTime } from 'luxon';
import { computeSlots, workingIntervals } from './compute-slots';

export interface MemberSlotsInput {
  memberId: string;
  businessId: string;
  timezone: string;
  date: string; // fecha local del negocio: la jornada que abre ese día
  durationMin: number;
  stepMin?: number; // cada cuánto se ofrece una hora (por defecto, la duración)
}

type Db = Pick<PrismaClient, 'workingHours' | 'booking' | 'timeBlock'>;

// Horas libres de un profesional en la jornada de un día: su horario menos
// reservas activas y bloqueos. La jornada puede pasar la medianoche, así que
// las reservas y bloqueos se buscan en lo que dura, no en el día calendario.
// No depende de Nest, así se prueba directo contra PostgreSQL.
export async function findMemberSlots(
  db: Db,
  input: MemberSlotsInput,
): Promise<string[]> {
  const { memberId, businessId, timezone, date } = input;
  const day = DateTime.fromISO(date, { zone: timezone });
  if (!day.isValid) return [];

  const hours = await db.workingHours.findFirst({
    where: { memberId, weekday: day.weekday % 7 },
  });
  if (!hours) return [];
  const spans = workingIntervals({ date, timezone, ...hours });
  const from = spans[0].startsAt;
  const to = spans[spans.length - 1].endsAt;

  const [bookings, blocks] = await Promise.all([
    db.booking.findMany({
      where: {
        memberId,
        status: { in: ['PENDING', 'CONFIRMED'] },
        startsAt: { lt: to },
        endsAt: { gt: from },
      },
    }),
    // Bloqueos de todo el negocio (sin profesional) o de este profesional
    db.timeBlock.findMany({
      where: {
        businessId,
        OR: [{ memberId: null }, { memberId }],
        startsAt: { lt: to },
        endsAt: { gt: from },
      },
    }),
  ]);

  return computeSlots({
    date,
    timezone,
    opensAt: hours.opensAt,
    closesAt: hours.closesAt,
    breakStartsAt: hours.breakStartsAt,
    breakEndsAt: hours.breakEndsAt,
    durationMin: input.durationMin,
    stepMin: input.stepMin,
    busy: [...bookings, ...blocks],
  }).map((s) => s.toISOString());
}
