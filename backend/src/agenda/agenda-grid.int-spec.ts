import { ForbiddenException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { DateTime } from 'luxon';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import { deleteBusiness } from '../business/business-deletion';
import { AgendaService } from './agenda.service';

// GET /agenda/grid contra PostgreSQL (docs/plan-agenda-grilla.md): un negocio
// de canchas con su dueño (no atiende), recepción, un profesional con cuenta,
// tres canchas (una con almuerzo y otra sin horario ese día) y una desactivada
// con una reserva pendiente
const prisma = new PrismaClient();
const service = new AgendaService(
  prisma as unknown as PrismaService,
  {} as NotificationsService,
);
const run = Date.now().toString(36);
const tz = 'America/Santiago';
const date = '2032-05-12'; // miércoles
const weekday = 3;
const local = (time: string, on = date) =>
  DateTime.fromISO(`${on}T${time}`, { zone: tz }).toJSDate();

let businessId: string;
let otherBusinessId: string;
const users: Record<'owner' | 'reception' | 'staff' | 'other', string> = {
  owner: '',
  reception: '',
  staff: '',
  other: '',
};
const ids: Record<
  'owner' | 'staff' | 'court1' | 'court2' | 'court3' | 'retired' | 'reception',
  string
> = {
  owner: '',
  staff: '',
  court1: '',
  court2: '',
  court3: '',
  retired: '',
  reception: '',
};
const bookingIds: Record<
  'court1' | 'late' | 'cancelled' | 'retired' | 'staff',
  string
> = {
  court1: '',
  late: '',
  cancelled: '',
  retired: '',
  staff: '',
};

beforeAll(async () => {
  const [b1, b2] = await Promise.all(
    ['a', 'b'].map((x) =>
      prisma.business.create({
        data: {
          name: `Grilla ${x}`,
          slug: `int-grid-${x}-${run}`,
          kind: 'COURTS',
        },
      }),
    ),
  );
  businessId = b1.id;
  otherBusinessId = b2.id;

  for (const key of Object.keys(users) as (keyof typeof users)[]) {
    users[key] = (
      await prisma.user.create({
        data: {
          email: `grid-${key}-${run}@test.local`,
          name: key,
          password: 'x',
        },
      })
    ).id;
  }

  const member = (data: {
    role: 'OWNER' | 'STAFF' | 'RECEPTION';
    displayName: string;
    bookable?: boolean;
    active?: boolean;
    userId?: string;
    businessId?: string;
  }) =>
    prisma.member.create({ data: { businessId, ...data } }).then((m) => m.id);

  ids.owner = await member({
    role: 'OWNER',
    displayName: 'Dueño',
    bookable: false,
    userId: users.owner,
  });
  ids.reception = await member({
    role: 'RECEPTION',
    displayName: 'Recepción',
    bookable: false,
    userId: users.reception,
  });
  ids.staff = await member({
    role: 'STAFF',
    displayName: 'Profe',
    userId: users.staff,
  });
  ids.court1 = await member({ role: 'STAFF', displayName: 'Cancha 1' });
  ids.court2 = await member({ role: 'STAFF', displayName: 'Cancha 2' });
  ids.court3 = await member({ role: 'STAFF', displayName: 'Cancha 3' });
  ids.retired = await member({
    role: 'STAFF',
    displayName: 'Cancha vieja',
    active: false,
  });
  await member({
    role: 'OWNER',
    displayName: 'Otro',
    userId: users.other,
    businessId: otherBusinessId,
  });

  await prisma.workingHours.createMany({
    data: [
      { memberId: ids.court1, weekday, opensAt: '09:00', closesAt: '23:00' },
      {
        memberId: ids.court2,
        weekday,
        opensAt: '10:00',
        closesAt: '22:00',
        breakStartsAt: '14:00',
        breakEndsAt: '15:00',
      },
      // La cancha 3 atiende otro día: el miércoles queda sin horario
      { memberId: ids.court3, weekday: 4, opensAt: '09:00', closesAt: '23:00' },
      { memberId: ids.staff, weekday, opensAt: '12:00', closesAt: '20:00' },
    ],
  });

  await prisma.timeBlock.createMany({
    data: [
      // De todo el negocio, desde el día anterior hasta las 10:00
      {
        businessId,
        startsAt: local('22:00', '2032-05-11'),
        endsAt: local('10:00'),
        reason: 'Mantención',
      },
      // Solo de la cancha 1
      {
        businessId,
        memberId: ids.court1,
        startsAt: local('16:00'),
        endsAt: local('17:00'),
        reason: 'Torneo',
      },
      // De otro negocio, el mismo día: no aparece
      {
        businessId: otherBusinessId,
        startsAt: local('00:00'),
        endsAt: local('23:00'),
        reason: 'Ajeno',
      },
    ],
  });

  const svc = await prisma.service.create({
    data: { name: 'Futbolito 1 hora', durationMin: 60, businessId },
  });
  const customer = await prisma.customer.create({
    data: { name: 'Equipo', email: `grid-c-${run}@test.local`, businessId },
  });
  const book = (
    memberId: string,
    time: string,
    status: 'CONFIRMED' | 'CANCELLED' | 'PENDING' = 'CONFIRMED',
    on = date,
  ) =>
    prisma.booking
      .create({
        data: {
          startsAt: local(time, on),
          endsAt: DateTime.fromJSDate(local(time, on))
            .plus({ hours: 1 })
            .toJSDate(),
          status,
          businessId,
          memberId,
          customerId: customer.id,
          items: { create: { serviceId: svc.id, position: 0 } },
        },
      })
      .then((b) => b.id);

  bookingIds.court1 = await book(ids.court1, '20:00');
  // Después del cierre de todas: estira el rango
  bookingIds.late = await book(ids.court2, '23:00');
  bookingIds.cancelled = await book(ids.court1, '21:00', 'CANCELLED');
  bookingIds.retired = await book(ids.retired, '19:00', 'PENDING');
  bookingIds.staff = await book(ids.staff, '13:00');
  // Otro día: no aparece
  await book(ids.court1, '20:00', 'CONFIRMED', '2032-05-13');
});

afterAll(async () => {
  await deleteBusiness(prisma, businessId);
  await deleteBusiness(prisma, otherBusinessId);
  await prisma.$disconnect();
});

describe('AgendaService.grid', () => {
  it('una columna por agenda que atiende, más la desactivada con reservas, en orden', async () => {
    const grid = await service.grid(users.owner, date);
    expect(grid.members.map((m) => m.id)).toEqual(
      [ids.staff, ids.court1, ids.court2, ids.court3, ids.retired].sort(),
    );
    // Quienes no atienden (el dueño, recepción) no son columnas
    expect(grid.members.map((m) => m.id)).not.toContain(ids.owner);
    expect(grid.members.map((m) => m.id)).not.toContain(ids.reception);
  });

  it('cada columna trae su horario del día, cortado por el almuerzo', async () => {
    const grid = await service.grid(users.owner, date);
    const col = (id: string) => grid.members.find((m) => m.id === id)!;
    expect(col(ids.court1).spans).toEqual([
      { start: local('09:00'), end: local('23:00') },
    ]);
    expect(col(ids.court2).spans).toEqual([
      { start: local('10:00'), end: local('14:00') },
      { start: local('15:00'), end: local('22:00') },
    ]);
    expect(col(ids.court3).spans).toEqual([]);
  });

  it('cada columna trae sus bloqueos y los de todo el negocio, recortados al día', async () => {
    const grid = await service.grid(users.owner, date);
    const col = (id: string) => grid.members.find((m) => m.id === id)!;
    const maintenance = {
      start: local('00:00'),
      end: local('10:00'),
      reason: 'Mantención',
    };
    expect(col(ids.court1).blocks).toEqual([
      maintenance,
      { start: local('16:00'), end: local('17:00'), reason: 'Torneo' },
    ]);
    expect(col(ids.court2).blocks).toEqual([maintenance]);
  });

  it('trae las reservas del día sin las canceladas, y estiran el rango', async () => {
    const grid = await service.grid(users.owner, date);
    expect(grid.bookings.map((b) => b.id).sort()).toEqual(
      [
        bookingIds.court1,
        bookingIds.late,
        bookingIds.retired,
        bookingIds.staff,
      ].sort(),
    );
    const late = grid.bookings.find((b) => b.id === bookingIds.late)!;
    expect(late.member).toEqual({ id: ids.court2, displayName: 'Cancha 2' });
    expect(late.services).toEqual([
      { name: 'Futbolito 1 hora', durationMin: 60 },
    ]);
    // De la primera apertura (09:00) a la reserva que termina a medianoche
    expect(grid.range).toEqual({
      start: local('09:00'),
      end: local('00:00', '2032-05-13'),
    });
  });

  it('recepción ve todas las columnas', async () => {
    const grid = await service.grid(users.reception, date);
    expect(grid.members).toHaveLength(5);
    expect(grid.bookings).toHaveLength(4);
  });

  it('el profesional solo ve su columna y sus reservas', async () => {
    const grid = await service.grid(users.staff, date);
    expect(grid.members.map((m) => m.id)).toEqual([ids.staff]);
    expect(grid.members[0].blocks).toEqual([
      { start: local('00:00'), end: local('10:00'), reason: 'Mantención' },
    ]);
    expect(grid.bookings.map((b) => b.id)).toEqual([bookingIds.staff]);
    expect(grid.range).toEqual({ start: local('12:00'), end: local('20:00') });
  });

  it('el dueño de otro negocio solo ve lo suyo', async () => {
    const grid = await service.grid(users.other, date);
    // Su propia columna (atiende), con su bloqueo y sin nada de este negocio
    expect(grid.members.map((m) => m.displayName)).toEqual(['Otro']);
    expect(grid.members[0].blocks.map((b) => b.reason)).toEqual(['Ajeno']);
    expect(grid.bookings).toEqual([]);
    expect(grid.range).toBeNull();
  });

  it('un día en que nadie atiende y sin reservas no tiene rango', async () => {
    // Viernes: solo la cancha 3 atiende los jueves
    const grid = await service.grid(users.owner, '2032-05-14');
    expect(grid.range).toBeNull();
    expect(grid.members.every((m) => m.spans.length === 0)).toBe(true);
  });

  it('sin membresía activa responde 403', async () => {
    const loose = await prisma.user.create({
      data: { email: `grid-loose-${run}@test.local`, name: 'x', password: 'x' },
    });
    try {
      await expect(service.grid(loose.id, date)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    } finally {
      await prisma.user.delete({ where: { id: loose.id } });
    }
  });
});
