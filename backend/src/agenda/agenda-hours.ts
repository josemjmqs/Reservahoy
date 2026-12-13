import type { PrismaService } from '../prisma/prisma.service';
import { agendaDayOf } from './agenda-day';

// Horarios de todo el negocio, para saber dónde empieza cada día de la Agenda
// (agendaRange, agendaDayOf)
export function agendaHours(prisma: PrismaService, businessId: string) {
  return prisma.workingHours.findMany({
    where: { member: { businessId } },
    select: { weekday: true, opensAt: true, closesAt: true },
  });
}

// Día de la Agenda donde está lo que empieza en `startsAt`, para el enlace de
// un correo o un aviso push
export async function agendaDayFor(
  prisma: PrismaService,
  businessId: string,
  startsAt: Date,
  timezone: string,
): Promise<string> {
  return agendaDayOf(startsAt, timezone, await agendaHours(prisma, businessId));
}
