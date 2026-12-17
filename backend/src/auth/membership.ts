import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { MemberRole as MemberRoleEnum, type MemberRole } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';

// Membresía activa del usuario autenticado dentro de su negocio
export interface Membership {
  memberId: string;
  businessId: string;
  role: MemberRole;
  timezone: string;
}

// El negocio sale SIEMPRE de la membresía del usuario autenticado, nunca del
// cliente. Una membresía desactivada no da acceso. El orden fijo evita que, si
// alguien tuviera más de una, cada petición tome un negocio distinto
export async function getMembership(
  prisma: PrismaService,
  userId: string,
): Promise<Membership> {
  const member = await prisma.member.findFirst({
    where: { userId, active: true },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      role: true,
      business: { select: { id: true, timezone: true } },
    },
  });
  if (!member) throw new ForbiddenException('No perteneces a ningún negocio');
  return {
    memberId: member.id,
    businessId: member.business.id,
    role: member.role,
    timezone: member.business.timezone,
  };
}

// Único criterio de rol: todo lo que no es dueño tiene permisos limitados, así
// un rol nuevo empieza sin acceso de dueño en vez de heredarlo por omisión
export const isOwner = (m: Pick<Membership, 'role'>) => m.role === 'OWNER';

// Lo que un rol limitado puede hacer además de lo suyo (docs/plan-recepcion.md).
// El dueño puede todo; un rol que no está en la tabla, nada más que lo suyo.
// - wholeAgenda: ver y cambiar las reservas de todo el negocio, y ver el
//   horario de cualquiera (cambiarlo sigue siendo del dueño)
// - allBlocks: ver, crear y borrar los bloqueos de cualquiera y de todo el
//   negocio
// - allBookingNotices: recibir los avisos de todas las reservas nuevas (ALL)
// - orders: ver y manejar los pedidos de productos (docs/plan-productos.md):
//   no son de ningún profesional, los atiende el mostrador
export const PERMISSIONS_LIST = [
  'wholeAgenda',
  'allBlocks',
  'allBookingNotices',
  'orders',
] as const;
export type Permission = (typeof PERMISSIONS_LIST)[number];

const PERMISSIONS: Partial<Record<MemberRole, readonly Permission[]>> = {
  RECEPTION: ['wholeAgenda', 'allBlocks', 'allBookingNotices', 'orders'],
};

export function can(m: Pick<Membership, 'role'>, permission: Permission) {
  return isOwner(m) || (PERMISSIONS[m.role]?.includes(permission) ?? false);
}

// Los roles que tienen un permiso, para filtrar en una consulta
export function rolesWith(permission: Permission): MemberRole[] {
  return Object.values(MemberRoleEnum).filter((role) =>
    can({ role }, permission),
  );
}

export function assertOwner(
  m: Membership,
  message = 'Solo el dueño puede hacer esto',
) {
  if (!isOwner(m)) throw new ForbiddenException(message);
}

// Profesional sobre el que se consulta. El dueño (y recepción, con
// wholeAgenda) elige cualquiera (o ninguno: todo el negocio); un profesional
// solo se ve a sí mismo y pedir a otro responde 404, igual que un recurso de
// otro negocio
export function scopeMemberId(
  m: Membership,
  requested?: string,
): string | undefined {
  if (can(m, 'wholeAgenda')) return requested;
  if (requested && requested !== m.memberId) {
    throw new NotFoundException('Profesional no encontrado');
  }
  return m.memberId;
}
