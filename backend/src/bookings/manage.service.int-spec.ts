import { ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { DateTime } from 'luxon';
import type { PrismaService } from '../prisma/prisma.service';
import { ManageBookingService } from './manage.service';

// Lo que el cliente puede hacer con su enlace privado (/reserva/[token]), sin cuenta
const prisma = new PrismaClient();
const manage = new ManageBookingService(prisma as unknown as PrismaService);
const run = Date.now().toString(36);

let businessId: string;
let memberId: string;
let customerId: string;
let serviceId: string;
let hour = 8;

type Status = 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
// Crea una reserva (cada una en su propia hora, para no chocar) y devuelve su token
async function booking(status: Status, when: 'future' | 'past' = 'future') {
  const day = DateTime.now()
    .setZone('America/Santiago')
    .startOf('day')
    .plus({ days: when === 'future' ? 30 : -30 });
  const start = day.set({ hour: hour++ });
  const b = await prisma.booking.create({
    data: {
      startsAt: start.toJSDate(),
      endsAt: start.plus({ minutes: 30 }).toJSDate(),
      status,
      businessId,
      memberId,
      customerId,
      items: { create: { serviceId, position: 0 } },
    },
  });
  return b.manageToken;
}

// Una reserva que empieza en `minutes` minutos desde ahora (el plazo se mide
// desde ahora). Con `payment`, con su pago en ese estado
let offset = 0;
async function bookingIn(
  minutes: number,
  {
    status = 'CONFIRMED',
    payment,
  }: { status?: Status; payment?: 'PENDING' | 'APPROVED' } = {},
) {
  // Un minuto distinto para cada una: no chocan con booking_no_overlap
  const start = new Date(Date.now() + (minutes + offset++ / 60) * 60_000);
  const b = await prisma.booking.create({
    data: {
      startsAt: start,
      endsAt: new Date(start.getTime() + 1000),
      status,
      businessId,
      memberId,
      customerId,
      items: { create: { serviceId, position: 0, price: 10000 } },
      ...(payment && {
        payment: {
          create: {
            status: payment,
            amount: 10000,
            total: 10000,
            policyText: 'Sin devolución',
            expiresAt: new Date(Date.now() + 15 * 60_000),
            businessId,
          },
        },
      }),
    },
  });
  return b.manageToken;
}

const setNotice = (cancelNoticeMinutes: number | null) =>
  prisma.business.update({
    where: { id: businessId },
    data: { cancelNoticeMinutes },
  });

beforeAll(async () => {
  businessId = (
    await prisma.business.create({
      data: {
        name: 'Taller',
        slug: `int-manage-${run}`,
        phone: '+56 2 2222 2222',
        address: 'Av. Matta 100, Santiago',
        kind: 'MECHANIC',
      },
    })
  ).id;
  memberId = (
    await prisma.member.create({
      data: { role: 'OWNER', displayName: 'Ana', businessId },
    })
  ).id;
  serviceId = (
    await prisma.service.create({
      data: { name: 'Cambio de aceite', durationMin: 30, businessId },
    })
  ).id;
  customerId = (
    await prisma.customer.create({
      data: {
        name: 'Cliente',
        email: `manage-${run}@test.local`,
        phone: '+56 9 0000 0000',
        businessId,
      },
    })
  ).id;
});

afterAll(async () => {
  await prisma.booking.deleteMany({ where: { businessId } });
  await prisma.customer.deleteMany({ where: { businessId } });
  await prisma.service.deleteMany({ where: { businessId } });
  await prisma.member.deleteMany({ where: { businessId } });
  await prisma.business.delete({ where: { id: businessId } });
  await prisma.$disconnect();
});

describe('ManageBookingService', () => {
  it('muestra la reserva con sus servicios y el negocio, sin datos de otros clientes', async () => {
    const view = await manage.get(await booking('CONFIRMED'));
    expect(view.services).toEqual([
      { name: 'Cambio de aceite', durationMin: 30 },
    ]);
    expect(view.business).toEqual({
      name: 'Taller',
      timezone: 'America/Santiago',
      phone: '+56 2 2222 2222',
      address: 'Av. Matta 100, Santiago',
      kind: 'MECHANIC',
      cancelNoticeMinutes: 120,
    });
    expect(view).not.toHaveProperty('customer');
    expect(view).not.toHaveProperty('manageToken');
  });

  it('muestra los productos de la reserva y el total con los precios de cuando se reservó', async () => {
    const [filtro, aceite] = await Promise.all(
      ['Filtro de aceite', 'Aceite 5W-30'].map((name) =>
        prisma.product.create({ data: { name, price: 1, businessId } }),
      ),
    );
    const start = DateTime.now()
      .setZone('America/Santiago')
      .startOf('day')
      .plus({ days: 30 })
      .set({ hour: hour++ });
    const { manageToken } = await prisma.booking.create({
      data: {
        startsAt: start.toJSDate(),
        endsAt: start.plus({ minutes: 30 }).toJSDate(),
        status: 'CONFIRMED',
        businessId,
        memberId,
        customerId,
        items: { create: { serviceId, position: 0, price: 15000 } },
        products: {
          create: [
            {
              productId: aceite.id,
              position: 0,
              quantity: 2,
              unitPrice: 12990,
            },
            { productId: filtro.id, position: 1, quantity: 1, unitPrice: 8990 },
          ],
        },
      },
    });
    const view = await manage.get(manageToken);
    expect(view.products).toEqual([
      { name: 'Aceite 5W-30', quantity: 2, unitPrice: 12990 },
      { name: 'Filtro de aceite', quantity: 1, unitPrice: 8990 },
    ]);
    expect(view.total).toBe(15000 + 2 * 12990 + 8990);
    // Sin productos, la lista vacía
    const plain = await manage.get(await booking('CONFIRMED'));
    expect(plain.products).toEqual([]);
  });

  it('con un servicio sin precio no hay total, aunque lleve productos', async () => {
    const cera = await prisma.product.create({
      data: { name: 'Cera', price: 8990, businessId },
    });
    const start = DateTime.now()
      .setZone('America/Santiago')
      .startOf('day')
      .plus({ days: 30 })
      .set({ hour: hour++ });
    const { manageToken } = await prisma.booking.create({
      data: {
        startsAt: start.toJSDate(),
        endsAt: start.plus({ minutes: 30 }).toJSDate(),
        status: 'CONFIRMED',
        businessId,
        memberId,
        customerId,
        // El servicio se paga en el local: el total no se sabe
        items: { create: { serviceId, position: 0, price: null } },
        products: {
          create: {
            productId: cera.id,
            position: 0,
            quantity: 1,
            unitPrice: 8990,
          },
        },
      },
    });
    const view = await manage.get(manageToken);
    expect(view.products).toEqual([
      { name: 'Cera', quantity: 1, unitPrice: 8990 },
    ]);
    expect(view.total).toBeNull();
  });

  it('un enlace inventado responde 404', async () => {
    await expect(manage.get('no-existe')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(manage.cancel('no-existe')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it.each(['CONFIRMED', 'PENDING'] as const)(
    'cancela una reserva %s futura',
    async (status) => {
      const token = await booking(status);
      expect(await manage.cancel(token)).toEqual({ status: 'CANCELLED' });
      expect((await manage.get(token)).status).toBe('CANCELLED');
    },
  );

  it('no se puede cancelar dos veces', async () => {
    const token = await booking('CONFIRMED');
    await manage.cancel(token);
    await expect(manage.cancel(token)).rejects.toThrow('ya está cancelada');
  });

  it.each(['COMPLETED', 'NO_SHOW'] as const)(
    'una reserva %s ya no se puede cancelar',
    async (status) => {
      await expect(manage.cancel(await booking(status))).rejects.toBeInstanceOf(
        ConflictException,
      );
    },
  );

  describe('el plazo para cancelar con el enlace', () => {
    afterEach(() => setNotice(120));

    it('un negocio nuevo deja cancelar hasta 2 horas antes, y lo dice la reserva', async () => {
      const { cancelNoticeMinutes } = await prisma.business.findUniqueOrThrow({
        where: { id: businessId },
      });
      expect(cancelNoticeMinutes).toBe(120);
      const view = await manage.get(await bookingIn(180));
      expect(view.business.cancelNoticeMinutes).toBe(120);
    });

    it('dentro del plazo cancela; fuera, 409 y la reserva sigue igual', async () => {
      const early = await bookingIn(180);
      expect(await manage.cancel(early)).toEqual({ status: 'CANCELLED' });

      const late = await bookingIn(90);
      await expect(manage.cancel(late)).rejects.toThrow(
        'Ya no se puede cancelar por el enlace: comunícate con el negocio',
      );
      await expect(manage.cancel(late)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect((await manage.get(late)).status).toBe('CONFIRMED');
    });

    it('vale el plazo vigente al cancelar, no el de cuando se reservó', async () => {
      const token = await bookingIn(90);
      await expect(manage.cancel(token)).rejects.toBeInstanceOf(
        ConflictException,
      );
      await setNotice(60);
      expect(await manage.cancel(token)).toEqual({ status: 'CANCELLED' });
    });

    it('con 0 cancela hasta que empieza', async () => {
      await setNotice(0);
      expect(await manage.cancel(await bookingIn(5))).toEqual({
        status: 'CANCELLED',
      });
    });

    it('con null no se puede con el enlace, ni faltando días', async () => {
      await setNotice(null);
      const token = await bookingIn(3 * 24 * 60);
      expect((await manage.get(token)).business.cancelNoticeMinutes).toBeNull();
      await expect(manage.cancel(token)).rejects.toThrow(
        'comunícate con el negocio',
      );
      expect((await manage.get(token)).status).toBe('CONFIRMED');
    });

    it('una por pagar se cancela fuera del plazo y con null', async () => {
      const unpaid = await bookingIn(30, {
        status: 'PENDING',
        payment: 'PENDING',
      });
      expect(await manage.cancel(unpaid)).toEqual({ status: 'CANCELLED' });
      await setNotice(null);
      const other = await bookingIn(30, {
        status: 'PENDING',
        payment: 'PENDING',
      });
      expect(await manage.cancel(other)).toEqual({ status: 'CANCELLED' });
    });

    it('una pagada sigue el plazo como las demás', async () => {
      const late = await bookingIn(60, { payment: 'APPROVED' });
      await expect(manage.cancel(late)).rejects.toThrow(
        'comunícate con el negocio',
      );
      const early = await bookingIn(240, { payment: 'APPROVED' });
      expect(await manage.cancel(early)).toEqual({ status: 'CANCELLED' });
    });

    it('una PENDING sin pago (como las de la demo) sigue el plazo', async () => {
      await expect(
        manage.cancel(await bookingIn(60, { status: 'PENDING' })),
      ).rejects.toThrow('comunícate con el negocio');
    });
  });

  it('una reserva que ya pasó no se puede cancelar', async () => {
    await expect(
      manage.cancel(await booking('CONFIRMED', 'past')),
    ).rejects.toThrow('ya pasó');
  });
});
