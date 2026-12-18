import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaClient, type OrderStatus } from '@prisma/client';
import { deleteBusiness } from '../business/business-deletion';
import type { PrismaService } from '../prisma/prisma.service';
import { CLOSED_ORDERS_LIMIT, OrdersService } from './orders.service';
import { recordedOrderNotices } from './testing';

// Pedidos de productos en el panel contra PostgreSQL (docs/plan-productos.md,
// PR 3a-1). Todavía no hay cómo crear uno: se crean directo con Prisma
const prisma = new PrismaClient();
// Los avisos se anotan: aquí se revisa cuál pide cada cambio (lo que dicen,
// en order-notices.service.int-spec.ts)
const { notices, calls } = recordedOrderNotices();
const orders = new OrdersService(prisma as unknown as PrismaService, notices);
const run = Date.now().toString(36);
const mail = (x: string) => `orders-${x}-${run}@test.local`;

const users = {} as Record<'owner' | 'staff' | 'reception' | 'other', string>;
let businessId: string;
let otherBusinessId: string;
let customerId: string;
let otherCustomerId: string;
let filterId: string;
let oilId: string;
let n = 0;

// Cada pedido un minuto después del anterior: el orden de la lista no depende
// de cuándo corrió la prueba
const base = new Date('2030-06-01T12:00:00Z').getTime();
async function order(
  status: OrderStatus = 'NEW',
  extra: { closedAt?: Date; business?: string; notes?: string } = {},
) {
  const business = extra.business ?? businessId;
  return prisma.order.create({
    data: {
      status,
      notes: extra.notes,
      createdAt: new Date(base + n++ * 60_000),
      closedAt: extra.closedAt,
      businessId: business,
      customerId: business === businessId ? customerId : otherCustomerId,
      items:
        business === businessId
          ? {
              create: [
                {
                  productId: filterId,
                  position: 0,
                  quantity: 2,
                  unitPrice: 8990,
                },
                {
                  productId: oilId,
                  position: 1,
                  quantity: 1,
                  unitPrice: 15000,
                },
              ],
            }
          : undefined,
    },
  });
}

const statusOf = async (id: string) =>
  (await prisma.order.findUniqueOrThrow({ where: { id } })).status;

beforeAll(async () => {
  [businessId, otherBusinessId] = (
    await Promise.all(
      ['a', 'b'].map((x) =>
        prisma.business.create({
          data: { name: `Pedidos ${x}`, slug: `int-orders-${x}-${run}` },
        }),
      ),
    )
  ).map((b) => b.id);
  for (const key of ['owner', 'staff', 'reception', 'other'] as const) {
    users[key] = (
      await prisma.user.create({
        data: { email: mail(key), name: key, password: 'x' },
      })
    ).id;
  }
  await prisma.member.createMany({
    data: [
      { role: 'OWNER', displayName: 'Dueña', userId: users.owner, businessId },
      { role: 'STAFF', displayName: 'Profe', userId: users.staff, businessId },
      {
        role: 'RECEPTION',
        bookable: false,
        displayName: 'Recepción',
        userId: users.reception,
        businessId,
      },
      {
        role: 'OWNER',
        displayName: 'Otro',
        userId: users.other,
        businessId: otherBusinessId,
      },
    ],
  });
  customerId = (
    await prisma.customer.create({
      data: {
        name: 'Clienta',
        email: mail('client'),
        phone: '+56912345678',
        businessId,
      },
    })
  ).id;
  otherCustomerId = (
    await prisma.customer.create({
      data: {
        name: 'De otro',
        email: mail('other-client'),
        businessId: otherBusinessId,
      },
    })
  ).id;
  filterId = (
    await prisma.product.create({
      data: { name: 'Filtro de aceite', price: 8990, businessId },
    })
  ).id;
  oilId = (
    await prisma.product.create({
      data: { name: 'Aceite 5W-30', price: 15000, businessId },
    })
  ).id;
});

afterAll(async () => {
  await deleteBusiness(prisma, businessId);
  await deleteBusiness(prisma, otherBusinessId);
  await prisma.$disconnect();
});

// Cada prueba parte sin pedidos, en los dos negocios
beforeEach(async () => {
  await prisma.order.deleteMany({
    where: { businessId: { in: [businessId, otherBusinessId] } },
  });
  calls.length = 0;
});

describe('OrdersService.list', () => {
  it('sin estado, los recibidos y listos del negocio, el más antiguo primero, con productos y total', async () => {
    const first = await order('READY', { notes: 'Lo retira mi hermano' });
    const second = await order('NEW');
    await order('PICKED_UP', { closedAt: new Date() });
    await order('CANCELLED', { closedAt: new Date() });
    await order('NEW', { business: otherBusinessId });

    const list = await orders.list(users.owner);
    expect(list.map((o) => o.id)).toEqual([first.id, second.id]);
    expect(list[0]).toEqual({
      id: first.id,
      status: 'READY',
      notes: 'Lo retira mi hermano',
      pickupAt: null,
      createdAt: first.createdAt,
      readyAt: null,
      closedAt: null,
      cancelReason: null,
      customer: {
        name: 'Clienta',
        email: mail('client'),
        phone: '+56912345678',
      },
      products: [
        { name: 'Filtro de aceite', quantity: 2, unitPrice: 8990 },
        { name: 'Aceite 5W-30', quantity: 1, unitPrice: 15000 },
      ],
      total: 2 * 8990 + 15000,
      payment: null,
    });
  });

  // Cobrado con Mercado Pago (docs/plan-cobro-pedidos.md, 4b): el panel dice
  // lo pagado, como la Agenda con cada reserva
  it('trae el pago de cada pedido cobrado', async () => {
    const o = await order('NEW');
    const paidAt = new Date();
    await prisma.payment.create({
      data: {
        businessId,
        productOrderId: o.id,
        status: 'APPROVED',
        amount: 9900,
        total: 2 * 8990 + 15000,
        policyText: 'Sin devolución',
        expiresAt: new Date(),
        paidAt,
        refundedAmount: 1000,
      },
    });
    const [listed] = await orders.list(users.owner);
    expect(listed.payment).toEqual({
      status: 'APPROVED',
      amount: 9900,
      total: 2 * 8990 + 15000,
      paidAt,
      refundedAmount: 1000,
    });
  });

  it('con el nombre de ahora del producto y el precio al pedir', async () => {
    const o = await order('NEW');
    await prisma.product.update({
      where: { id: filterId },
      data: { name: 'Filtro', price: 9990 },
    });
    try {
      const [listed] = await orders.list(users.owner);
      expect(listed.id).toBe(o.id);
      expect(listed.products[0]).toEqual({
        name: 'Filtro',
        quantity: 2,
        unitPrice: 8990,
      });
    } finally {
      await prisma.product.update({
        where: { id: filterId },
        data: { name: 'Filtro de aceite', price: 8990 },
      });
    }
  });

  it('por estado: uno abierto, el más antiguo primero; uno cerrado, el último que se cerró primero', async () => {
    const olderNew = await order('NEW');
    const newerNew = await order('NEW');
    await order('READY');
    const pickedEarly = await order('PICKED_UP', {
      closedAt: new Date(base + 10 * 3_600_000),
    });
    const pickedLate = await order('PICKED_UP', {
      closedAt: new Date(base + 20 * 3_600_000),
    });
    await order('CANCELLED', { closedAt: new Date() });

    expect((await orders.list(users.owner, 'NEW')).map((o) => o.id)).toEqual([
      olderNew.id,
      newerNew.id,
    ]);
    expect(
      (await orders.list(users.owner, 'PICKED_UP')).map((o) => o.id),
    ).toEqual([pickedLate.id, pickedEarly.id]);
  });

  it(`de los cerrados muestra los últimos ${CLOSED_ORDERS_LIMIT}`, async () => {
    await prisma.order.createMany({
      data: Array.from({ length: CLOSED_ORDERS_LIMIT + 1 }, (_, i) => ({
        status: 'CANCELLED' as const,
        closedAt: new Date(base + i * 60_000),
        businessId,
        customerId,
      })),
    });
    const list = await orders.list(users.owner, 'CANCELLED');
    expect(list).toHaveLength(CLOSED_ORDERS_LIMIT);
    // El primero que se cerró es el que queda fuera
    expect(list.at(-1)?.closedAt).toEqual(new Date(base + 60_000));
  });

  it('recepción los ve; el profesional recibe 403', async () => {
    const o = await order('NEW');
    expect((await orders.list(users.reception)).map((x) => x.id)).toEqual([
      o.id,
    ]);
    await expect(orders.list(users.staff)).rejects.toThrow(ForbiddenException);
  });

  it('otro negocio no ve los pedidos de este', async () => {
    await order('NEW');
    expect(await orders.list(users.other)).toEqual([]);
  });
});

describe('OrdersService.updateStatus', () => {
  it('recibido → listo guarda desde cuándo; volver a recibido lo borra', async () => {
    const o = await order('NEW');
    const ready = await orders.updateStatus(users.owner, o.id, {
      status: 'READY',
    });
    expect(ready).toMatchObject({ id: o.id, status: 'READY', closedAt: null });
    expect(ready.readyAt).toBeInstanceOf(Date);
    expect(ready.products).toHaveLength(2);

    const back = await orders.updateStatus(users.owner, o.id, {
      status: 'NEW',
    });
    expect(back).toMatchObject({ status: 'NEW', readyAt: null });
    // Listo le avisa al cliente; volver a recibido, no
    expect(calls).toEqual([['ready', o.id]]);
  });

  it('retirado, desde recibido o desde listo, guarda cuándo se cerró', async () => {
    for (const from of ['NEW', 'READY'] as const) {
      const o = await order(from);
      const picked = await orders.updateStatus(users.owner, o.id, {
        status: 'PICKED_UP',
      });
      expect(picked.status).toBe('PICKED_UP');
      expect(picked.closedAt).toBeInstanceOf(Date);
    }
    // Retirado no avisa a nadie
    expect(calls).toEqual([]);
  });

  it('cancelado guarda el motivo sin espacios, o ninguno', async () => {
    const withReason = await order('READY');
    expect(
      await orders.updateStatus(users.owner, withReason.id, {
        status: 'CANCELLED',
        reason: '  No llegó el repuesto  ',
      }),
    ).toMatchObject({
      status: 'CANCELLED',
      cancelReason: 'No llegó el repuesto',
      closedAt: expect.any(Date) as Date,
    });
    const blank = await order('NEW');
    expect(
      await orders.updateStatus(users.owner, blank.id, {
        status: 'CANCELLED',
        reason: '   ',
      }),
    ).toMatchObject({ status: 'CANCELLED', cancelReason: null });
    // Cada cancelación le avisa al cliente
    expect(calls).toEqual([
      ['cancelledByBusiness', withReason.id],
      ['cancelledByBusiness', blank.id],
    ]);
  });

  it('el motivo se ignora si no se cancela', async () => {
    const o = await order('NEW');
    expect(
      await orders.updateStatus(users.owner, o.id, {
        status: 'READY',
        reason: 'Nada',
      }),
    ).toMatchObject({ status: 'READY', cancelReason: null });
  });

  it('un cambio que no está permitido responde 409 y no cambia nada', async () => {
    const cases: [OrderStatus, OrderStatus, string][] = [
      ['NEW', 'NEW', 'El pedido ya está recibido'],
      ['READY', 'READY', 'El pedido ya está listo para retirar'],
      [
        'PICKED_UP',
        'CANCELLED',
        'El pedido está retirado: no se puede marcar como cancelado',
      ],
      [
        'CANCELLED',
        'READY',
        'El pedido está cancelado: no se puede marcar como listo para retirar',
      ],
      [
        'CANCELLED',
        'NEW',
        'El pedido está cancelado: no se puede marcar como recibido',
      ],
    ];
    for (const [from, to, message] of cases) {
      const o = await order(from);
      await expect(
        orders.updateStatus(users.owner, o.id, { status: to }),
      ).rejects.toThrow(new ConflictException(message));
      expect(await statusOf(o.id)).toBe(from);
    }
    expect(calls).toEqual([]);
  });

  it('si dos lo marcan listo a la vez, uno lo cambia y el otro recibe 409', async () => {
    const o = await order('NEW');
    const results = await Promise.allSettled([
      orders.updateStatus(users.owner, o.id, { status: 'READY' }),
      orders.updateStatus(users.reception, o.id, { status: 'READY' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    const rejected = results.find((r) => r.status === 'rejected');
    expect(rejected?.reason).toBeInstanceOf(ConflictException);
    // El cliente recibe un solo aviso de listo
    expect(calls).toEqual([['ready', o.id]]);
  });

  it('recepción lo maneja', async () => {
    const o = await order('NEW');
    expect(
      await orders.updateStatus(users.reception, o.id, { status: 'READY' }),
    ).toMatchObject({ status: 'READY' });
  });

  it('el profesional recibe 403, también con un pedido que no existe, y nada cambia', async () => {
    const o = await order('NEW');
    await expect(
      orders.updateStatus(users.staff, o.id, { status: 'CANCELLED' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      orders.updateStatus(users.staff, 'no-existe', { status: 'READY' }),
    ).rejects.toThrow(ForbiddenException);
    expect(await statusOf(o.id)).toBe('NEW');
    expect(calls).toEqual([]);
  });

  it('un pedido de otro negocio, o que no existe, responde 404', async () => {
    const theirs = await order('NEW', { business: otherBusinessId });
    await expect(
      orders.updateStatus(users.owner, theirs.id, { status: 'CANCELLED' }),
    ).rejects.toThrow(NotFoundException);
    expect(await statusOf(theirs.id)).toBe('NEW');
    const ours = await order('NEW');
    await expect(
      orders.updateStatus(users.other, ours.id, { status: 'READY' }),
    ).rejects.toThrow(NotFoundException);
    expect(await statusOf(ours.id)).toBe('NEW');
    await expect(
      orders.updateStatus(users.owner, 'no-existe', { status: 'READY' }),
    ).rejects.toThrow(NotFoundException);
  });
});
