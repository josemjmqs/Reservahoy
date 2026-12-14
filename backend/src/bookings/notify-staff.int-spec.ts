import { PrismaClient, type NotifyScope } from '@prisma/client';
import { DateTime } from 'luxon';
import type { AvailabilityService } from '../availability/availability.service';
import type {
  NewBookingEmailData,
  NotificationsService,
} from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { PushMessage } from '../push/push-message';
import type { PushService } from '../push/push.service';
import { BookingsService } from './bookings.service';

// Aviso por correo de reservas nuevas, contra PostgreSQL y con el correo simulado
const prisma = new PrismaClient();
const sent: NewBookingEmailData[] = [];
const notifications = {
  newBookingForStaff: (data: NewBookingEmailData) => {
    sent.push(data);
    return Promise.resolve();
  },
} as unknown as NotificationsService;
// Avisos push simulados: a qué miembros y con qué texto
const pushed: { memberIds: string[]; message: PushMessage }[] = [];
const push = {
  notify: (memberIds: string[], message: PushMessage) => {
    if (memberIds.length) pushed.push({ memberIds, message });
    return Promise.resolve();
  },
} as unknown as PushService;
const bookings = new BookingsService(
  prisma as unknown as PrismaService,
  {} as AvailabilityService,
  notifications,
  push,
);
const run = Date.now().toString(36);

let businessId: string;
let bookingId: string;
const userIds: string[] = [];

const setScope = (displayName: string, newBookingsScope: NotifyScope) =>
  prisma.member.updateMany({
    where: { businessId, displayName },
    data: { newBookingsScope },
  });

beforeAll(async () => {
  businessId = (
    await prisma.business.create({
      data: { name: 'Barbería Aviso', slug: `int-notify-${run}` },
    })
  ).id;

  const user = (x: string) =>
    prisma.user.create({
      data: { email: `notify-${x}-${run}@test.local`, name: x, password: 'x' },
    });
  const [owner, off, inactive] = await Promise.all(
    ['dueña', 'apagado', 'inactivo'].map(user),
  );
  userIds.push(owner.id, off.id, inactive.id);

  const ownerMember = await prisma.member.create({
    data: {
      role: 'OWNER',
      newBookingsScope: 'ALL',
      displayName: 'Ana',
      userId: owner.id,
      businessId,
    },
  });
  await prisma.member.createMany({
    data: [
      // tiene cuenta pero desactivó los avisos
      {
        role: 'STAFF',
        displayName: 'Beto',
        userId: off.id,
        businessId,
        newBookingsScope: 'NONE',
      },
      // ya no trabaja en el negocio
      {
        role: 'STAFF',
        displayName: 'Caro',
        userId: inactive.id,
        businessId,
        active: false,
      },
      // sin cuenta: no tiene a quién escribirle
      { role: 'STAFF', displayName: 'Dani', businessId },
    ],
  });

  const [corte, barba] = await Promise.all(
    ['Corte', 'Barba'].map((name) =>
      prisma.service.create({ data: { name, durationMin: 30, businessId } }),
    ),
  );
  const customer = await prisma.customer.create({
    data: {
      name: 'Valentina',
      email: `notify-c-${run}@test.local`,
      phone: '+56 9 1111 2222',
      businessId,
    },
  });
  const startsAt = DateTime.fromISO('2033-05-04T10:00', {
    zone: 'America/Santiago',
  });
  bookingId = (
    await prisma.booking.create({
      data: {
        startsAt: startsAt.toJSDate(),
        endsAt: startsAt.plus({ hours: 1 }).toJSDate(),
        notes: 'Llego en bici',
        businessId,
        memberId: ownerMember.id,
        customerId: customer.id,
        items: {
          create: [
            { serviceId: barba.id, position: 1 },
            { serviceId: corte.id, position: 0 },
          ],
        },
      },
    })
  ).id;
});

afterAll(async () => {
  await prisma.booking.deleteMany({ where: { businessId } });
  await prisma.customer.deleteMany({ where: { businessId } });
  await prisma.service.deleteMany({ where: { businessId } });
  await prisma.member.deleteMany({ where: { businessId } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await prisma.business.delete({ where: { id: businessId } });
  await prisma.$disconnect();
});

beforeEach(() => {
  sent.length = 0;
  pushed.length = 0;
});

// Nombre visible de cada miembro que recibió un push, con el texto que le llegó
async function pushedTo() {
  const members = await prisma.member.findMany({
    where: { id: { in: pushed.flatMap((p) => p.memberIds) } },
    select: { id: true, displayName: true },
  });
  const name = (id: string) => members.find((m) => m.id === id)!.displayName;
  return pushed
    .flatMap((p) => p.memberIds.map((id) => ({ to: name(id), ...p.message })))
    .sort((a, b) => a.to.localeCompare(b.to));
}

describe('BookingsService.notifyStaff', () => {
  it('escribe solo a miembros activos, con cuenta y con los avisos activados', async () => {
    await bookings.notifyStaff(bookingId);
    expect(sent.map((s) => s.recipientName)).toEqual(['dueña']);
  });

  it('incluye los datos de la reserva con los servicios en orden', async () => {
    await bookings.notifyStaff(bookingId);
    expect(sent[0]).toMatchObject({
      to: `notify-dueña-${run}@test.local`,
      businessName: 'Barbería Aviso',
      customerName: 'Valentina',
      customerPhone: '+56 9 1111 2222',
      serviceName: 'Corte + Barba',
      memberName: 'Ana',
      notes: 'Llego en bici',
      timezone: 'America/Santiago',
    });
  });

  it('nombra los productos sumados a la reserva, en orden', async () => {
    const [cera, balsamo] = await Promise.all(
      ['Cera mate', 'Bálsamo'].map((name) =>
        prisma.product.create({ data: { name, price: 1, businessId } }),
      ),
    );
    await prisma.bookingProduct.createMany({
      data: [
        {
          bookingId,
          productId: balsamo.id,
          position: 1,
          quantity: 1,
          unitPrice: 9990,
        },
        {
          bookingId,
          productId: cera.id,
          position: 0,
          quantity: 2,
          unitPrice: 8990,
        },
      ],
    });
    try {
      await bookings.notifyStaff(bookingId);
      expect(sent[0].products).toEqual([
        { name: 'Cera mate', quantity: 2, unitPrice: 8990 },
        { name: 'Bálsamo', quantity: 1, unitPrice: 9990 },
      ]);
    } finally {
      await prisma.bookingProduct.deleteMany({ where: { bookingId } });
    }
  });

  it('no escribe a nadie si todos desactivaron los avisos', async () => {
    await prisma.member.updateMany({
      where: { businessId },
      data: { newBookingsScope: 'NONE' },
    });
    await bookings.notifyStaff(bookingId);
    expect(sent).toEqual([]);
    await prisma.member.updateMany({
      where: { businessId, displayName: 'Ana' },
      data: { newBookingsScope: 'ALL' },
    });
  });

  it('nunca lanza, aunque la reserva no exista', async () => {
    await expect(bookings.notifyStaff('no-existe')).resolves.toBeUndefined();
    expect(sent).toEqual([]);
  });
});

// Un profesional con cuenta solo ve su agenda: tampoco debe recibir por correo
// los datos de clientes que reservaron con otro
describe('BookingsService.notifyStaff con profesionales con cuenta', () => {
  let eliBookingId: string;

  beforeAll(async () => {
    const eliUser = await prisma.user.create({
      data: {
        email: `notify-eli-${run}@test.local`,
        name: 'eli',
        password: 'x',
      },
    });
    userIds.push(eliUser.id);
    const eli = await prisma.member.create({
      data: {
        role: 'STAFF',
        displayName: 'Eli',
        userId: eliUser.id,
        businessId,
      },
    });
    const { customerId, items } = await prisma.booking.findUniqueOrThrow({
      where: { id: bookingId },
      select: { customerId: true, items: { select: { serviceId: true } } },
    });
    const startsAt = DateTime.fromISO('2033-05-05T10:00', {
      zone: 'America/Santiago',
    });
    eliBookingId = (
      await prisma.booking.create({
        data: {
          startsAt: startsAt.toJSDate(),
          endsAt: startsAt.plus({ hours: 1 }).toJSDate(),
          businessId,
          memberId: eli.id,
          customerId,
          items: { create: { serviceId: items[0].serviceId, position: 0 } },
        },
      })
    ).id;
  });

  it('no recibe el aviso de una reserva de otro profesional', async () => {
    await bookings.notifyStaff(bookingId); // reserva con Ana (la dueña)
    expect(sent.map((s) => s.recipientName)).toEqual(['dueña']);
  });

  it('sí recibe el de su propia reserva, igual que los dueños', async () => {
    await bookings.notifyStaff(eliBookingId);
    expect(sent.map((s) => s.recipientName).sort()).toEqual(['dueña', 'eli']);
    expect(sent.every((s) => s.memberName === 'Eli')).toBe(true);
  });

  // El push llega a los mismos que el correo; se ve en la pantalla bloqueada,
  // así que solo lleva servicio, día y hora (y el profesional, a los dueños)
  it('el push llega a los mismos, sin datos del cliente', async () => {
    await bookings.notifyStaff(eliBookingId);
    const got = await pushedTo();
    expect(got.map((p) => p.to)).toEqual(['Ana', 'Eli']);
    expect(got[0]).toMatchObject({
      title: 'Nueva reserva',
      // la reserva de Eli tiene uno de los servicios (beforeAll toma el primero
      // que devuelve la base, sin orden)
      body: expect.stringMatching(
        /^(Corte|Barba) · jueves 5 de mayo, 10:00 · con Eli$/,
      ),
      url: '/dashboard/agenda?date=2033-05-05',
      tag: `booking-${eliBookingId}`,
    });
    expect(got[1].body).toMatch(/^(Corte|Barba) · jueves 5 de mayo, 10:00$/);
    const text = JSON.stringify(got);
    for (const secret of ['Valentina', '1111', 'notify-c-', 'bici']) {
      expect(text).not.toContain(secret);
    }
  });

  it('con NONE no recibe ni las suyas', async () => {
    await setScope('Eli', 'NONE');
    await bookings.notifyStaff(eliBookingId);
    expect(sent.map((s) => s.recipientName)).toEqual(['dueña']);
    expect((await pushedTo()).map((p) => p.to)).toEqual(['Ana']);
    await setScope('Eli', 'OWN');
  });

  // ALL solo vale para un dueño; la API no deja elegirlo a un profesional,
  // pero si lo tuviera (p. ej. un dueño que pasa a STAFF) recibe solo las suyas
  it('un profesional con ALL sigue recibiendo solo las suyas', async () => {
    await setScope('Eli', 'ALL');
    await bookings.notifyStaff(bookingId); // reserva con Ana
    expect(sent.map((s) => s.recipientName)).toEqual(['dueña']);
    await setScope('Eli', 'OWN');
  });
});

describe('BookingsService.notifyStaff con un dueño que elige solo las suyas', () => {
  beforeAll(() => setScope('Ana', 'OWN'));
  afterAll(() => setScope('Ana', 'ALL'));

  it('recibe las reservas que atiende', async () => {
    await bookings.notifyStaff(bookingId); // reserva con Ana
    expect(sent.map((s) => s.recipientName)).toEqual(['dueña']);
  });

  it('no recibe las de otro profesional', async () => {
    const other = await prisma.booking.findFirstOrThrow({
      where: { businessId, member: { displayName: 'Eli' } },
      select: { id: true },
    });
    await bookings.notifyStaff(other.id);
    expect(sent.map((s) => s.recipientName)).toEqual(['eli']);
  });
});

// Recepción (docs/plan-recepcion.md) maneja la agenda de todo el negocio: con
// "Recibir" (ALL) le llegan todas, y el push lleva el nombre del profesional
describe('BookingsService.notifyStaff a recepción', () => {
  let ritaId: string;

  beforeAll(async () => {
    const ritaUser = await prisma.user.create({
      data: {
        email: `notify-rita-${run}@test.local`,
        name: 'rita',
        password: 'x',
      },
    });
    userIds.push(ritaUser.id);
    ritaId = (
      await prisma.member.create({
        data: {
          role: 'RECEPTION',
          bookable: false,
          newBookingsScope: 'ALL',
          displayName: 'Rita',
          userId: ritaUser.id,
          businessId,
        },
      })
    ).id;
  });

  beforeEach(() => {
    sent.length = 0;
    pushed.length = 0;
  });

  it('con ALL recibe el correo y el push de cualquier reserva', async () => {
    await bookings.notifyStaff(bookingId);
    expect(sent.map((m) => m.to)).toContain(`notify-rita-${run}@test.local`);
    const toRita = pushed.find((p) => p.memberIds.includes(ritaId));
    expect(toRita?.message.body).toContain('Ana');
  });

  it('con NONE no recibe nada', async () => {
    await setScope('Rita', 'NONE');
    await bookings.notifyStaff(bookingId);
    expect(sent.map((m) => m.to)).not.toContain(
      `notify-rita-${run}@test.local`,
    );
    expect(pushed.some((p) => p.memberIds.includes(ritaId))).toBe(false);
  });
});

// Horario pasada la medianoche (docs/plan-medianoche.md): Ana atiende el
// miércoles 4 de mayo de 20:00 a 01:00, así que una reserva el jueves 5 a las
// 00:30 está en la Agenda del miércoles. El correo y el push dicen la fecha
// real, y sus enlaces abren el miércoles, donde aparece
describe('reserva de madrugada', () => {
  let nightId: string;
  let anaId: string;

  beforeAll(async () => {
    anaId = (
      await prisma.member.findFirstOrThrow({
        where: { businessId, displayName: 'Ana' },
      })
    ).id;
    await prisma.workingHours.create({
      data: {
        memberId: anaId,
        weekday: 3,
        opensAt: '20:00',
        closesAt: '01:00',
      },
    });
    const customer = await prisma.customer.findFirstOrThrow({
      where: { businessId },
    });
    const service = await prisma.service.findFirstOrThrow({
      where: { businessId },
    });
    const startsAt = DateTime.fromISO('2033-05-05T00:30', {
      zone: 'America/Santiago',
    });
    nightId = (
      await prisma.booking.create({
        data: {
          startsAt: startsAt.toJSDate(),
          endsAt: startsAt.plus({ minutes: 30 }).toJSDate(),
          businessId,
          memberId: anaId,
          customerId: customer.id,
          items: { create: { serviceId: service.id, position: 0 } },
        },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.workingHours.deleteMany({ where: { memberId: anaId } });
  });

  beforeEach(() => {
    sent.length = 0;
    pushed.length = 0;
  });

  it('el correo y el push abren la Agenda del miércoles', async () => {
    await bookings.notifyStaff(nightId);
    expect(sent.length).toBeGreaterThan(0);
    for (const s of sent) expect(s.agendaDate).toBe('2033-05-04');
    const toAna = (await pushedTo()).find((p) => p.to === 'Ana');
    expect(toAna).toMatchObject({
      body: expect.stringMatching(/jueves 5 de mayo, 00:30/),
      url: '/dashboard/agenda?date=2033-05-04',
    });
  });

  it('sin el horario de madrugada, el día calendario', async () => {
    await prisma.workingHours.deleteMany({ where: { memberId: anaId } });
    await bookings.notifyStaff(nightId);
    for (const s of sent) expect(s.agendaDate).toBe('2033-05-05');
  });
});
