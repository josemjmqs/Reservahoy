import type { Prisma, PrismaClient } from '@prisma/client';
import type { AgendaHours } from './agenda-day';

// Horarios de todo el negocio, para saber dónde empieza cada día de la Agenda
// (agenda-day.ts): la lista, la grilla y los enlaces a la Agenda de los
// correos y avisos push
export function businessHours(
  prisma: PrismaClient | Prisma.TransactionClient,
  businessId: string,
): Promise<AgendaHours[]> {
  return prisma.workingHours.findMany({
    where: { member: { businessId } },
    select: { weekday: true, opensAt: true, closesAt: true },
  });
}
