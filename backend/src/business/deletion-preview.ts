import type { PrismaClient } from '@prisma/client';

// Qué se borraría al cerrar un negocio y qué lo impide (docs/plan-borrado.md,
// PR 1b). Lo usa el script del operador (prisma/delete-business.mts) antes de
// llamar a deleteBusiness. Sin Nest y solo con tipos, como business-deletion.ts.
//
// Lo que muestra va al registro de un workflow de GitHub: nunca datos de
// clientes ni de personas (nombres, correos, teléfonos, notas). Solo cuántos,
// fechas y montos.

export type PaidBooking = {
  // La hora de la reserva; null en el pago de un pedido de productos
  // (docs/plan-cobro-pedidos.md)
  startsAt: Date | null;
  amount: number;
  status: 'APPROVED' | 'UNMATCHED';
};

export type DeletionPreview = {
  businessId: string;
  slug: string;
  demo: boolean;
  createdAt: Date;
  counts: {
    members: number;
    accounts: number;
    customers: number;
    bookings: number;
    upcomingBookings: number;
    // Pedidos de productos; abiertos: sin retirar (recibidos o listos)
    orders: number;
    openOrders: number;
    services: number;
    products: number;
  };
  // Claves de las fotos en la base (las del seed y la demo, seed/..., no son
  // del negocio: ownImageKeys de storage/business-images.ts las deja fuera)
  imageKeys: string[];
  // Reservas y pedidos por pagar: su order sigue abierta en Mercado Pago
  pendingPayments: number;
  // Pagadas que el negocio todavía debe atender o devolver: las reservas que
  // vienen, los pedidos sin retirar y los pagos sin hora o sin pedido sin
  // resolver
  paidOwed: PaidBooking[];
  mercadoPagoConnected: boolean;
};

export async function deletionPreview(
  prisma: PrismaClient,
  slug: string,
  now = new Date(),
): Promise<DeletionPreview | null> {
  const business = await prisma.business.findUnique({
    where: { slug },
    select: {
      id: true,
      slug: true,
      demo: true,
      createdAt: true,
      logoKey: true,
      logoFullKey: true,
      paymentAccount: { select: { id: true } },
    },
  });
  if (!business) return null;
  const businessId = business.id;
  const upcoming = {
    businessId,
    startsAt: { gte: now },
    status: { in: ['PENDING' as const, 'CONFIRMED' as const] },
  };

  const [
    members,
    accounts,
    customers,
    bookings,
    upcomingBookings,
    orders,
    openOrders,
    services,
    products,
    memberImages,
    pendingPayments,
    owed,
  ] = await Promise.all([
    prisma.member.count({ where: { businessId } }),
    prisma.member.count({ where: { businessId, userId: { not: null } } }),
    prisma.customer.count({ where: { businessId } }),
    prisma.booking.count({ where: { businessId } }),
    prisma.booking.count({ where: upcoming }),
    prisma.order.count({ where: { businessId } }),
    prisma.order.count({
      where: { businessId, status: { in: ['NEW', 'READY'] } },
    }),
    prisma.service.findMany({
      where: { businessId },
      select: { imageKey: true },
    }),
    prisma.product.findMany({
      where: { businessId },
      select: { imageKey: true },
    }),
    prisma.member.findMany({
      where: { businessId, imageKey: { not: null } },
      select: { imageKey: true },
    }),
    prisma.payment.count({ where: { businessId, status: 'PENDING' } }),
    prisma.payment.findMany({
      where: {
        businessId,
        OR: [
          { status: 'APPROVED', booking: upcoming },
          {
            status: 'APPROVED',
            productOrder: { status: { in: ['NEW', 'READY'] } },
          },
          { status: 'UNMATCHED', resolvedAt: null },
        ],
      },
      select: {
        amount: true,
        status: true,
        booking: { select: { startsAt: true } },
      },
      orderBy: [{ booking: { startsAt: 'asc' } }, { paidAt: 'asc' }],
    }),
  ]);
  const imageKeys = [
    business.logoKey,
    business.logoFullKey,
    ...services.map((s) => s.imageKey),
    ...products.map((p) => p.imageKey),
    ...memberImages.map((m) => m.imageKey),
  ].filter((key): key is string => !!key);

  return {
    businessId,
    slug: business.slug,
    demo: business.demo,
    createdAt: business.createdAt,
    counts: {
      members,
      accounts,
      customers,
      bookings,
      upcomingBookings,
      orders,
      openOrders,
      services: services.length,
      products: products.length,
    },
    imageKeys,
    pendingPayments,
    paidOwed: owed.map((p) => ({
      startsAt: p.booking?.startsAt ?? null,
      amount: p.amount,
      status: p.status as PaidBooking['status'],
    })),
    mercadoPagoConnected: !!business.paymentAccount,
  };
}

// Por qué no se borra todavía. `force` deja borrar con pagos que el negocio
// debe (el operador ya lo habló con él); nunca la demo ni con orders abiertas
export function deletionBlockers(
  preview: DeletionPreview,
  { force = false } = {},
): string[] {
  const blockers: string[] = [];
  if (preview.demo) {
    blockers.push(
      'Es la demo: se vuelve a crear a diario con npm run demo, no se borra así',
    );
  }
  if (preview.pendingPayments > 0) {
    blockers.push(
      `Tiene ${preview.pendingPayments} reserva(s) o pedido(s) por pagar con la order abierta en Mercado Pago: vencen en 20 minutos o se pagan; vuelve a correrlo después`,
    );
  }
  if (preview.paidOwed.length > 0 && !force) {
    blockers.push(
      `Tiene ${preview.paidOwed.length} pago(s) que el negocio debe atender o devolver antes de cerrar; si ya lo resolvió, usa --force`,
    );
  }
  return blockers;
}
