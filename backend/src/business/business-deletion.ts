import type { PrismaClient } from '@prisma/client';

// Borrar un negocio completo (docs/plan-borrado.md): lo que prometen los
// términos al cerrar una cuenta. Una función sin Nest para que la usen el
// script del operador y la demo (prisma/*.mts la importan con su extensión):
// por eso solo importa tipos.
//
// No hay cascada desde Business en el schema a propósito (un borrado masivo
// por error sería fácil); el orden de acá sigue las llaves foráneas y
// business-deletion.int-spec.ts revisa que no quede nada en ninguna tabla.
// Las fotos de R2 no se tocan aquí: se devuelven sus claves para borrarlas
// después de la transacción (R2 no se deshace si la base falla).

export type BusinessDeletion = {
  businessId: string;
  slug: string;
  counts: {
    bookings: number;
    orders: number;
    customers: number;
    timeBlocks: number;
    workingHours: number;
    services: number;
    products: number;
    members: number;
    users: number;
  };
  // Claves en el bucket de fotos (logo, sus dos versiones, servicios y productos)
  imageKeys: string[];
};

// Un negocio grande puede tener miles de reservas: más que los 5 s por defecto
const TRANSACTION_TIMEOUT_MS = 120_000;

export async function deleteBusiness(
  prisma: PrismaClient,
  businessId: string,
): Promise<BusinessDeletion | null> {
  return prisma.$transaction(
    async (tx) => {
      const business = await tx.business.findUnique({
        where: { id: businessId },
        select: { id: true, slug: true, logoKey: true, logoFullKey: true },
      });
      if (!business) return null;

      const [members, services, products] = await Promise.all([
        tx.member.findMany({
          where: { businessId },
          select: { userId: true, imageKey: true },
        }),
        tx.service.findMany({
          where: { businessId },
          select: { imageKey: true },
        }),
        tx.product.findMany({
          where: { businessId },
          select: { imageKey: true },
        }),
      ]);
      const userIds = members.flatMap((m) => (m.userId ? [m.userId] : []));
      const imageKeys = [
        business.logoKey,
        business.logoFullKey,
        ...services.map((s) => s.imageKey),
        ...products.map((p) => p.imageKey),
        ...members.map((m) => m.imageKey),
      ].filter((key): key is string => !!key);

      // Las reservas se llevan sus servicios, productos y pago
      const bookings = await tx.booking.deleteMany({ where: { businessId } });
      // Los pedidos se llevan sus productos (antes que clientes y productos)
      const orders = await tx.order.deleteMany({ where: { businessId } });
      const customers = await tx.customer.deleteMany({ where: { businessId } });
      const timeBlocks = await tx.timeBlock.deleteMany({
        where: { businessId },
      });
      const workingHours = await tx.workingHours.deleteMany({
        where: { member: { businessId } },
      });
      // Los servicios se llevan sus asignaciones a miembros
      const deletedServices = await tx.service.deleteMany({
        where: { businessId },
      });
      const deletedProducts = await tx.product.deleteMany({
        where: { businessId },
      });
      // Los miembros se llevan invitaciones, avisos push, mensajes de ayuda e
      // intentos de conectar Mercado Pago
      const deletedMembers = await tx.member.deleteMany({
        where: { businessId },
      });
      // El negocio se lleva su cuenta de Mercado Pago (los tokens cifrados)
      await tx.business.delete({ where: { id: businessId } });
      // Una persona pertenece a un solo negocio: sus cuentas se van con él
      // (y sus tokens de contraseña y de correo). Si alguna tuviera otra
      // membresía, se conserva. Sin la cuenta, su sesión abierta responde 401
      const users = await tx.user.deleteMany({
        where: { id: { in: userIds }, members: { none: {} } },
      });

      return {
        businessId,
        slug: business.slug,
        counts: {
          bookings: bookings.count,
          orders: orders.count,
          customers: customers.count,
          timeBlocks: timeBlocks.count,
          workingHours: workingHours.count,
          services: deletedServices.count,
          products: deletedProducts.count,
          members: deletedMembers.count,
          users: users.count,
        },
        imageKeys,
      };
    },
    { timeout: TRANSACTION_TIMEOUT_MS },
  );
}
