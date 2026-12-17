import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { deleteBusiness } from '../business/business-deletion';
import type { PrismaService } from '../prisma/prisma.service';
import { CustomersService, PHONE_LOOKUP_LIMIT } from './customers.service';
import { ERASED_NAME, erasedEmail } from './erased';

// Buscar y borrar los datos de un cliente contra PostgreSQL
const prisma = new PrismaClient();
const customers = new CustomersService(prisma as unknown as PrismaService);
const run = Date.now().toString(36);
const mail = (x: string) => `customers-${x}-${run}@test.local`;
const hour = 3_600_000;

const users = {} as Record<'owner' | 'staff' | 'reception' | 'other', string>;
let businessId: string;
let otherBusinessId: string;
let memberId: string;
let n = 0;

async function customer(x: string, business = businessId) {
  return prisma.customer.create({
    data: {
      name: `Clienta ${x}`,
      email: mail(`client-${x}`),
      phone: '+56912345678',
      businessId: business,
    },
  });
}

// Cada reserva en otra hora: la restricción de solape no deja dos juntas
async function booking(
  customerId: string,
  fromNow: number,
  status: 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED',
  notes: string | null = 'Alergia al tinte',
) {
  const startsAt = new Date(Date.now() + fromNow + n++ * 10 * 60_000);
  return prisma.booking.create({
    data: {
      startsAt,
      endsAt: new Date(startsAt.getTime() + 5 * 60_000),
      status,
      notes,
      businessId,
      memberId,
      customerId,
    },
  });
}

beforeAll(async () => {
  [businessId, otherBusinessId] = (
    await Promise.all(
      ['a', 'b'].map((x) =>
        prisma.business.create({
          data: { name: `Clientes ${x}`, slug: `int-customers-${x}-${run}` },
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
  memberId = (
    await prisma.member.create({
      data: {
        role: 'OWNER',
        displayName: 'Dueña',
        userId: users.owner,
        businessId,
      },
    })
  ).id;
  await prisma.member.create({
    data: {
      role: 'STAFF',
      displayName: 'Profe',
      userId: users.staff,
      businessId,
    },
  });
  await prisma.member.create({
    data: {
      role: 'RECEPTION',
      bookable: false,
      displayName: 'Recepción',
      userId: users.reception,
      businessId,
    },
  });
  await prisma.member.create({
    data: {
      role: 'OWNER',
      displayName: 'Otro',
      userId: users.other,
      businessId: otherBusinessId,
    },
  });
});

afterAll(async () => {
  await deleteBusiness(prisma, businessId);
  await deleteBusiness(prisma, otherBusinessId);
  await prisma.$disconnect();
});

describe('CustomersService.lookup', () => {
  it('encuentra al cliente del negocio por su correo, con sus reservas', async () => {
    const c = await customer('lookup');
    await booking(c.id, -48 * hour, 'COMPLETED');
    await booking(c.id, 48 * hour, 'CONFIRMED');
    await booking(c.id, 72 * hour, 'CANCELLED');
    expect(await customers.lookup(users.owner, c.email!)).toEqual({
      id: c.id,
      name: c.name,
      email: c.email,
      phone: c.phone,
      createdAt: c.createdAt,
      bookings: 3,
      upcoming: 1,
    });
  });

  it('no encuentra a un cliente de otro negocio ni un correo desconocido', async () => {
    const c = await customer('other-lookup', otherBusinessId);
    await expect(customers.lookup(users.owner, c.email!)).rejects.toThrow(
      NotFoundException,
    );
    await expect(customers.lookup(users.owner, mail('nadie'))).rejects.toThrow(
      NotFoundException,
    );
  });

  it('solo un dueño: profesional y recepción reciben 403', async () => {
    const c = await customer('lookup-roles');
    for (const user of [users.staff, users.reception]) {
      await expect(customers.lookup(user, c.email!)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });
});

describe('CustomersService.lookupByPhone', () => {
  // Un celular chileno distinto en cada prueba: los clientes de las otras
  // llevan todos el mismo
  const cell = () =>
    `9${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;
  // Cada uno un minuto después del anterior, para el orden
  let minute = 0;
  const withPhone = (
    phone: string,
    email: string | null,
    business = businessId,
  ) =>
    prisma.customer.create({
      data: {
        name: `Tel ${phone}`,
        email,
        phone,
        businessId: business,
        createdAt: new Date(Date.now() + minute++ * 60_000),
      },
    });

  it('encuentra a todos los clientes con ese teléfono, escrito de cualquier forma, los más nuevos primero', async () => {
    const number = cell();
    const spaced = `+56 ${number[0]} ${number.slice(1, 5)} ${number.slice(5)}`;
    const a = await withPhone(spaced, mail(`phone-a-${number}`));
    const b = await withPhone(number, null);
    const c = await withPhone(`0056${number}`, null);
    await booking(b.id, -24 * hour, 'COMPLETED');
    await booking(b.id, 24 * hour, 'CONFIRMED');
    // Otro número que solo comparte los últimos dígitos no aparece
    await withPhone(`8${number.slice(1)}`, null);

    for (const search of [number, spaced, `+56${number}`, ` 56-${number} `]) {
      const found = await customers.lookupByPhone(users.owner, search);
      expect(found.map((x) => x.id)).toEqual([c.id, b.id, a.id]);
    }
    const [, second] = await customers.lookupByPhone(users.owner, number);
    expect(second).toEqual({
      id: b.id,
      name: b.name,
      email: null,
      phone: number,
      createdAt: b.createdAt,
      bookings: 2,
      upcoming: 1,
    });
  });

  it('un número de otro país se compara por sus dígitos', async () => {
    const foreign = `+54 9 11 ${cell().slice(1)}`;
    const c = await withPhone(foreign, null);
    const found = await customers.lookupByPhone(
      users.owner,
      foreign.replace(/ /g, ''),
    );
    expect(found.map((x) => x.id)).toEqual([c.id]);
  });

  it('sin coincidencias, de otro negocio o ya borrado: una lista vacía', async () => {
    const number = cell();
    await withPhone(number, null, otherBusinessId);
    expect(await customers.lookupByPhone(users.owner, number)).toEqual([]);

    const erased = await withPhone(number, mail(`phone-erased-${number}`));
    await customers.erase(users.owner, erased.id);
    expect(await customers.lookupByPhone(users.owner, number)).toEqual([]);
  });

  it(`muestra a lo más ${PHONE_LOOKUP_LIMIT}`, async () => {
    const number = cell();
    for (let i = 0; i <= PHONE_LOOKUP_LIMIT; i++) {
      await withPhone(number, null);
    }
    expect(await customers.lookupByPhone(users.owner, number)).toHaveLength(
      PHONE_LOOKUP_LIMIT,
    );
  });

  it('con menos de 8 dígitos responde 400', async () => {
    for (const phone of ['', '+56', '1234567', '0001234567']) {
      await expect(customers.lookupByPhone(users.owner, phone)).rejects.toThrow(
        BadRequestException,
      );
    }
  });

  it('solo un dueño: profesional y recepción reciben 403', async () => {
    const number = cell();
    await withPhone(number, null);
    for (const user of [users.staff, users.reception]) {
      await expect(customers.lookupByPhone(user, number)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });
});

describe('CustomersService.erase', () => {
  it('borra sus datos y las notas, y conserva las reservas y el pago', async () => {
    const c = await customer('erase');
    const past = await booking(c.id, -24 * hour, 'COMPLETED');
    // Una pasada que quedó sin marcar no lo impide
    const unmarked = await booking(c.id, -2 * hour, 'CONFIRMED');
    await booking(c.id, 24 * hour, 'CANCELLED', null);
    await prisma.payment.create({
      data: {
        status: 'APPROVED',
        amount: 5000,
        total: 5000,
        policyText: 'Sin devolución',
        expiresAt: new Date(),
        bookingId: past.id,
        businessId,
      },
    });
    const other = await customer('untouched');
    const otherBooking = await booking(other.id, -30 * hour, 'COMPLETED');

    expect(await customers.erase(users.owner, c.id)).toEqual({
      id: c.id,
      name: ERASED_NAME,
      bookings: 3,
    });
    expect(
      await prisma.customer.findUnique({
        where: { id: c.id },
        select: { name: true, email: true, phone: true },
      }),
    ).toEqual({ name: ERASED_NAME, email: erasedEmail(c.id), phone: null });
    const kept = await prisma.booking.findMany({
      where: { customerId: c.id },
      select: { id: true, notes: true, status: true },
    });
    expect(kept).toHaveLength(3);
    expect(kept.every((b) => b.notes === null)).toBe(true);
    expect(kept.find((b) => b.id === unmarked.id)?.status).toBe('CONFIRMED');
    expect(await prisma.payment.count({ where: { bookingId: past.id } })).toBe(
      1,
    );
    // Otro cliente queda igual
    expect(
      await prisma.booking.findUnique({
        where: { id: otherBooking.id },
        select: { notes: true },
      }),
    ).toEqual({ notes: 'Alergia al tinte' });
    // Ya no se encuentra por su correo
    await expect(customers.lookup(users.owner, c.email!)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('borra también a un cliente sin correo (anotado desde el panel)', async () => {
    const c = await prisma.customer.create({
      data: { name: 'Sin correo', phone: '912345678', businessId },
    });
    await booking(c.id, -24 * hour, 'COMPLETED');
    expect(await customers.erase(users.owner, c.id)).toEqual({
      id: c.id,
      name: ERASED_NAME,
      bookings: 1,
    });
    expect(
      await prisma.customer.findUnique({
        where: { id: c.id },
        select: { name: true, email: true, phone: true },
      }),
    ).toEqual({ name: ERASED_NAME, email: erasedEmail(c.id), phone: null });
  });

  it('repetirlo responde lo mismo sin cambiar nada', async () => {
    const c = await customer('twice');
    await booking(c.id, -24 * hour, 'COMPLETED');
    const first = await customers.erase(users.owner, c.id);
    expect(await customers.erase(users.owner, c.id)).toEqual(first);
    expect(
      (await prisma.customer.findUnique({ where: { id: c.id } }))?.email,
    ).toBe(erasedEmail(c.id));
  });

  it('con reservas por venir (también por pagar) responde 409 y no cambia nada', async () => {
    const c = await customer('upcoming');
    const pending = await booking(c.id, 5 * hour, 'PENDING');
    await expect(customers.erase(users.owner, c.id)).rejects.toThrow(
      ConflictException,
    );
    expect(
      await prisma.customer.findUnique({
        where: { id: c.id },
        select: { name: true, phone: true },
      }),
    ).toEqual({ name: c.name, phone: c.phone });
    expect(
      (await prisma.booking.findUnique({ where: { id: pending.id } }))?.notes,
    ).toBe('Alergia al tinte');
    // Cancelada, ya se puede
    await prisma.booking.update({
      where: { id: pending.id },
      data: { status: 'CANCELLED' },
    });
    await expect(customers.erase(users.owner, c.id)).resolves.toMatchObject({
      name: ERASED_NAME,
    });
  });

  // Pedidos de productos (docs/plan-productos.md, PR 3a-1)
  const order = async (
    customerId: string,
    status: 'NEW' | 'READY' | 'PICKED_UP' | 'CANCELLED',
  ) => {
    const product = await prisma.product.create({
      data: { name: 'Filtro', price: 8990, businessId },
    });
    return prisma.order.create({
      data: {
        status,
        notes: 'Lo retira mi hermano',
        businessId,
        customerId,
        items: {
          create: [
            {
              productId: product.id,
              position: 0,
              quantity: 1,
              unitPrice: 8990,
            },
          ],
        },
      },
    });
  };

  it('con un pedido sin retirar (recibido o listo) responde 409 y no cambia nada', async () => {
    for (const status of ['NEW', 'READY'] as const) {
      const c = await customer(`open-order-${status}`);
      const open = await order(c.id, status);
      await expect(customers.erase(users.owner, c.id)).rejects.toThrow(
        new ConflictException(
          'Tiene pedidos sin retirar: márcalos como retirados o cancélalos antes de borrar sus datos',
        ),
      );
      expect(
        await prisma.customer.findUnique({
          where: { id: c.id },
          select: { name: true, phone: true },
        }),
      ).toEqual({ name: c.name, phone: c.phone });
      expect(
        (await prisma.order.findUnique({ where: { id: open.id } }))?.notes,
      ).toBe('Lo retira mi hermano');
    }
  });

  it('con pedidos retirados o cancelados, los conserva sin sus notas', async () => {
    const c = await customer('closed-orders');
    const picked = await order(c.id, 'PICKED_UP');
    const cancelled = await order(c.id, 'CANCELLED');
    const other = await customer('closed-orders-other');
    const untouched = await order(other.id, 'PICKED_UP');
    await expect(customers.erase(users.owner, c.id)).resolves.toMatchObject({
      name: ERASED_NAME,
    });
    const kept = await prisma.order.findMany({
      where: { customerId: c.id },
      select: { id: true, notes: true, status: true },
    });
    expect(kept).toHaveLength(2);
    expect(kept).toEqual(
      expect.arrayContaining([
        { id: picked.id, notes: null, status: 'PICKED_UP' },
        { id: cancelled.id, notes: null, status: 'CANCELLED' },
      ]),
    );
    expect(
      await prisma.orderItem.count({
        where: { orderId: { in: [picked.id, cancelled.id] } },
      }),
    ).toBe(2);
    // Los de otro cliente quedan igual
    expect(
      (await prisma.order.findUnique({ where: { id: untouched.id } }))?.notes,
    ).toBe('Lo retira mi hermano');
  });

  it('un cliente de otro negocio responde 404', async () => {
    const c = await customer('other-erase', otherBusinessId);
    await expect(customers.erase(users.owner, c.id)).rejects.toThrow(
      NotFoundException,
    );
    expect(
      (await prisma.customer.findUnique({ where: { id: c.id } }))?.name,
    ).toBe(c.name);
  });

  it('solo un dueño: profesional y recepción reciben 403', async () => {
    const c = await customer('erase-roles');
    for (const user of [users.staff, users.reception]) {
      await expect(customers.erase(user, c.id)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });

  it('si vuelve a reservar con su correo, queda como un cliente nuevo', async () => {
    const c = await customer('returns');
    await customers.erase(users.owner, c.id);
    // Lo mismo que hace BookingsService.create al reservar
    const again = await prisma.customer.upsert({
      where: { businessId_email: { businessId, email: c.email! } },
      update: { name: 'Vuelve' },
      create: { businessId, name: 'Vuelve', email: c.email },
    });
    expect(again.id).not.toBe(c.id);
  });
});
