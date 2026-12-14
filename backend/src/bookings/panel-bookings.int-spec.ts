import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { DateTime } from 'luxon';
import { AvailabilityService } from '../availability/availability.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { StorageService } from '../storage/storage.service';
import { BookingsService } from './bookings.service';
import { noPush } from '../push/testing';

// Reservas anotadas desde la Agenda (docs/plan-reservas-panel.md), con
// BookingsService real contra PostgreSQL; el correo se reemplaza
const prisma = new PrismaClient();
const db = prisma as unknown as PrismaService;
const confirmed: (string | null)[] = []; // a quién se mandó la confirmación
const staffNotified: string[] = []; // a quién se avisó de la reserva nueva
const notifications = {
  bookingConfirmed: (data: { to: string | null }) => {
    confirmed.push(data.to);
    return Promise.resolve();
  },
  newBookingForStaff: (data: { to: string }) => {
    staffNotified.push(data.to);
    return Promise.resolve();
  },
} as unknown as NotificationsService;
const storage = { urlFor: () => null } as unknown as StorageService;
const availability = new AvailabilityService(db, storage);
const bookings = new BookingsService(db, availability, notifications, noPush);

const run = Date.now().toString(36);
const tz = 'America/Santiago';
// Un lunes de la semana subsiguiente: siempre en el futuro y con horario
const day = DateTime.now().setZone(tz).plus({ weeks: 2 }).startOf('week');
const date = day.toISODate()!;
const at = (time: string) =>
  DateTime.fromISO(`${date}T${time}`, { zone: tz }).toUTC().toISO()!;
// Los avisos se mandan sin await: se espera a que salgan (con margen: en el
// CI la base responde más lento)
const settle = () => new Promise((r) => setTimeout(r, 300));

let businessId: string;
let otherBusinessId: string;
const users: Record<'owner' | 'staff' | 'reception', string> = {
  owner: '',
  staff: '',
  reception: '',
};
const email = (who: string) => `${who}-${run}@test.local`;
let ana: string; // la dueña, atiende corte y barba
let beto: string; // profesional, solo corte
let recepcion: string; // no atiende
let outsider: string; // de otro negocio
let corte: string; // 30 min, $10.000
let barba: string; // 20 min

beforeAll(async () => {
  // Cobra al reservar y la dueña no confirmó su correo: nada de eso aplica
  // a lo que se anota desde el panel
  businessId = (
    await prisma.business.create({
      data: {
        name: 'Barbería',
        slug: `int-panel-book-${run}`,
        depositPercent: 50,
        paymentPolicy: 'Sin devolución',
      },
    })
  ).id;
  otherBusinessId = (
    await prisma.business.create({
      data: { name: 'Otra', slug: `int-panel-other-${run}` },
    })
  ).id;
  for (const who of ['owner', 'staff', 'reception'] as const) {
    users[who] = (
      await prisma.user.create({
        data: {
          email: email(who),
          name: who,
          password: 'x',
          ...(who !== 'owner' && { emailVerifiedAt: new Date() }),
        },
      })
    ).id;
  }
  const service = (name: string, durationMin: number, price: number) =>
    prisma.service.create({ data: { name, durationMin, price, businessId } });
  corte = (await service('Corte', 30, 10000)).id;
  barba = (await service('Barba', 20, 5000)).id;

  const hours = { create: { weekday: 1, opensAt: '09:00', closesAt: '18:00' } };
  ana = (
    await prisma.member.create({
      data: {
        role: 'OWNER',
        displayName: 'Ana',
        businessId,
        userId: users.owner,
        newBookingsScope: 'ALL',
        services: { create: [{ serviceId: corte }, { serviceId: barba }] },
        hours,
      },
    })
  ).id;
  beto = (
    await prisma.member.create({
      data: {
        role: 'STAFF',
        displayName: 'Beto',
        businessId,
        userId: users.staff,
        newBookingsScope: 'OWN',
        services: { create: [{ serviceId: corte }] },
        hours,
      },
    })
  ).id;
  recepcion = (
    await prisma.member.create({
      data: {
        role: 'RECEPTION',
        displayName: 'Recepción',
        businessId,
        userId: users.reception,
        bookable: false,
        newBookingsScope: 'ALL',
      },
    })
  ).id;
  outsider = (
    await prisma.member.create({
      data: { role: 'STAFF', displayName: 'Otro', businessId: otherBusinessId },
    })
  ).id;
});

afterAll(async () => {
  await prisma.booking.deleteMany({ where: { businessId } });
  await prisma.timeBlock.deleteMany({ where: { businessId } });
  await prisma.customer.deleteMany({ where: { businessId } });
  await prisma.workingHours.deleteMany({ where: { member: { businessId } } });
  await prisma.member.deleteMany({
    where: { businessId: { in: [businessId, otherBusinessId] } },
  });
  await prisma.service.deleteMany({ where: { businessId } });
  await prisma.user.deleteMany({ where: { id: { in: Object.values(users) } } });
  await prisma.business.deleteMany({
    where: { id: { in: [businessId, otherBusinessId] } },
  });
  await prisma.$disconnect();
});

beforeEach(() => {
  confirmed.length = 0;
  staffNotified.length = 0;
});

describe('crear una reserva desde el panel', () => {
  it('el dueño la anota sin correo: confirmada, sin pago ni confirmación al cliente', async () => {
    const r = await bookings.createFromPanel(users.owner, {
      serviceIds: [corte, barba],
      memberId: ana,
      startsAt: at('10:00'),
      name: 'Pedro',
      phone: '+56911112222',
      notes: 'Llamó por teléfono',
    });
    expect(r).toMatchObject({ status: 'CONFIRMED', memberId: ana });
    const booking = await prisma.booking.findUniqueOrThrow({
      where: { id: r.id },
      include: {
        customer: true,
        payment: true,
        items: { orderBy: { position: 'asc' } },
      },
    });
    expect(booking.status).toBe('CONFIRMED');
    expect(booking.endsAt.toISOString()).toBe(at('10:50'));
    expect(booking.notes).toBe('Llamó por teléfono');
    expect(booking.customer).toMatchObject({
      name: 'Pedro',
      email: null,
      phone: '+56911112222',
    });
    // El negocio cobra al reservar, pero lo anotado no pasa por Mercado Pago
    expect(booking.payment).toBeNull();
    expect(booking.items.map((i) => [i.serviceId, i.price])).toEqual([
      [corte, 10000],
      [barba, 5000],
    ]);
    await settle();
    expect(confirmed).toEqual([null]); // NotificationsService se salta null
    // Recepción (ALL) se entera; la dueña la anotó ella misma
    expect(staffNotified).toEqual([email('reception')]);
  });

  it('con correo le manda la confirmación y usa el cliente que ya existía', async () => {
    const existing = await prisma.customer.create({
      data: { businessId, name: 'Marta', email: email('marta') },
    });
    const r = await bookings.createFromPanel(users.owner, {
      serviceIds: [corte],
      memberId: beto,
      startsAt: at('10:00'),
      name: 'Marta Pérez',
      email: email('marta'),
    });
    const booking = await prisma.booking.findUniqueOrThrow({
      where: { id: r.id },
      include: { customer: true },
    });
    expect(booking.customerId).toBe(existing.id);
    expect(booking.customer.name).toBe('Marta Pérez');
    await settle();
    expect(confirmed).toEqual([email('marta')]);
    // Beto (OWN) atiende y recepción recibe todas
    expect(staffNotified.sort()).toEqual(
      [email('reception'), email('staff')].sort(),
    );
  });

  it('dos clientes sin correo son dos clientes distintos', async () => {
    const a = await bookings.createFromPanel(users.owner, {
      serviceIds: [corte],
      memberId: beto,
      startsAt: at('11:00'),
      name: 'Sin correo',
    });
    const b = await bookings.createFromPanel(users.owner, {
      serviceIds: [corte],
      memberId: beto,
      startsAt: at('11:30'),
      name: 'Sin correo',
    });
    const [ca, cb] = await Promise.all(
      [a.id, b.id].map((id) =>
        prisma.booking.findUniqueOrThrow({ where: { id } }),
      ),
    );
    expect(ca.customerId).not.toBe(cb.customerId);
    await settle();
  });

  it('el profesional la anota para sí, aunque no diga para quién', async () => {
    const r = await bookings.createFromPanel(users.staff, {
      serviceIds: [corte],
      startsAt: at('12:00'),
      name: 'Cliente de Beto',
    });
    expect(r.memberId).toBe(beto);
    await settle();
    // A Beto no: la anotó él. La dueña y recepción reciben todas
    expect(staffNotified.sort()).toEqual(
      [email('owner'), email('reception')].sort(),
    );
  });

  it('el profesional no la anota en la agenda de otro (404)', async () => {
    await expect(
      bookings.createFromPanel(users.staff, {
        serviceIds: [corte],
        memberId: ana,
        startsAt: at('12:00'),
        name: 'Cliente',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('recepción la anota en la agenda de cualquiera', async () => {
    const r = await bookings.createFromPanel(users.reception, {
      serviceIds: [corte],
      memberId: ana,
      startsAt: at('12:00'),
      name: 'Cliente',
    });
    expect(r.memberId).toBe(ana);
    await settle();
    expect(staffNotified).toEqual([email('owner')]);
  });

  it('el dueño y recepción tienen que decir para quién (400)', async () => {
    for (const user of [users.owner, users.reception]) {
      await expect(
        bookings.createFromPanel(user, {
          serviceIds: [corte],
          startsAt: at('13:00'),
          name: 'Cliente',
        }),
      ).rejects.toThrow(BadRequestException);
    }
  });

  it('un miembro de otro negocio responde 404', async () => {
    await expect(
      bookings.createFromPanel(users.owner, {
        serviceIds: [corte],
        memberId: outsider,
        startsAt: at('13:00'),
        name: 'Cliente',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('quien no atiende o no hace todos los servicios responde 409', async () => {
    for (const [memberId, serviceIds, message] of [
      [recepcion, [corte], 'No atiende clientes'],
      [beto, [corte, barba], 'Esa agenda no tiene todos esos servicios'],
    ] as const) {
      const attempt = bookings.createFromPanel(users.owner, {
        serviceIds: [...serviceIds],
        memberId,
        startsAt: at('13:00'),
        name: 'Cliente',
      });
      await expect(attempt).rejects.toThrow(ConflictException);
      await expect(attempt).rejects.toThrow(message);
    }
  });

  it('a un miembro desactivado no se le anota (409)', async () => {
    await prisma.member.update({
      where: { id: beto },
      data: { active: false },
    });
    try {
      await expect(
        bookings.createFromPanel(users.owner, {
          serviceIds: [corte],
          memberId: beto,
          startsAt: at('13:00'),
          name: 'Cliente',
        }),
      ).rejects.toThrow('No atiende clientes');
    } finally {
      await prisma.member.update({
        where: { id: beto },
        data: { active: true },
      });
    }
  });

  it('solo en las horas libres: fuera del horario, sobre un bloqueo o una reserva, 409', async () => {
    await prisma.timeBlock.create({
      data: {
        businessId,
        memberId: ana,
        startsAt: new Date(at('15:00')),
        endsAt: new Date(at('16:00')),
      },
    });
    for (const time of ['08:00', '17:45', '15:00', '10:30']) {
      await expect(
        bookings.createFromPanel(users.owner, {
          serviceIds: [corte],
          memberId: ana,
          startsAt: at(time),
          name: 'Cliente',
        }),
      ).rejects.toThrow('Esa hora no está disponible');
    }
    expect(
      await prisma.booking.count({
        where: { businessId, startsAt: new Date(at('15:00')) },
      }),
    ).toBe(0);
  });
});
