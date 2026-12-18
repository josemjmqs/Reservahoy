import { PrismaClient } from '@prisma/client';

// De quién es un pago (docs/plan-cobro-pedidos.md, 4a-1): de una reserva o de
// un pedido de productos, exactamente uno. Lo asegura el CHECK
// "payment_one_owner" de la migración, que Prisma no expresa en el esquema
const prisma = new PrismaClient();
const run = Date.now().toString(36);

let businessId: string;
let bookingId: string;
let orderId: string;

const payment = (owner: { bookingId?: string; productOrderId?: string }) =>
  prisma.payment.create({
    data: {
      amount: 5000,
      total: 5000,
      policyText: 'Sin devolución',
      expiresAt: new Date(Date.now() + 20 * 60_000),
      businessId,
      ...owner,
    },
  });

beforeAll(async () => {
  businessId = (
    await prisma.business.create({
      data: { name: 'Taller', slug: `int-payment-owner-${run}` },
    })
  ).id;
  const member = await prisma.member.create({
    data: { role: 'OWNER', displayName: 'Ana', businessId },
  });
  const customer = await prisma.customer.create({
    data: { name: 'Clienta', email: `owner-${run}@test.local`, businessId },
  });
  const startsAt = new Date(Date.now() + 7 * 86_400_000);
  bookingId = (
    await prisma.booking.create({
      data: {
        startsAt,
        endsAt: new Date(startsAt.getTime() + 30 * 60_000),
        businessId,
        memberId: member.id,
        customerId: customer.id,
      },
    })
  ).id;
  orderId = (
    await prisma.order.create({
      data: { status: 'PENDING', businessId, customerId: customer.id },
    })
  ).id;
});

afterAll(async () => {
  await prisma.payment.deleteMany({ where: { businessId } });
  await prisma.booking.deleteMany({ where: { businessId } });
  await prisma.order.deleteMany({ where: { businessId } });
  await prisma.customer.deleteMany({ where: { businessId } });
  await prisma.member.deleteMany({ where: { businessId } });
  await prisma.business.delete({ where: { id: businessId } });
  await prisma.$disconnect();
});

describe('Payment: de una reserva o de un pedido', () => {
  it('sin reserva ni pedido, la base lo rechaza', async () => {
    await expect(payment({})).rejects.toThrow(/payment_one_owner/);
  });

  it('con reserva y pedido a la vez, la base lo rechaza', async () => {
    await expect(
      payment({ bookingId, productOrderId: orderId }),
    ).rejects.toThrow(/payment_one_owner/);
  });

  it('un pedido por pagar tiene su pago, y borrar el pedido lo borra', async () => {
    const p = await payment({ productOrderId: orderId });
    const order = await prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { status: true, payment: { select: { id: true } } },
    });
    expect(order).toEqual({ status: 'PENDING', payment: { id: p.id } });
    // Un pedido tiene un solo pago
    await expect(payment({ productOrderId: orderId })).rejects.toThrow();
    await prisma.order.delete({ where: { id: orderId } });
    expect(await prisma.payment.findUnique({ where: { id: p.id } })).toBeNull();
  });

  it('el de una reserva sigue como siempre', async () => {
    const p = await payment({ bookingId });
    expect(p).toMatchObject({ bookingId, productOrderId: null });
  });
});
