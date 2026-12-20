import { ConflictException, ForbiddenException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient } from '@prisma/client';
import { AgendaService } from '../agenda/agenda.service';
import { AvailabilityService } from '../availability/availability.service';
import { BookingsService } from '../bookings/bookings.service';
import { BusinessService } from '../business/business.service';
import { InvitationsService } from '../invitations/invitations.service';
import { MembersService } from '../members/members.service';
import type {
  CancelledByBusinessEmailData,
  NotificationsService,
} from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import { OrdersService } from '../orders/orders.service';
import type { OrderNoticesService } from '../orders/order-notices.service';
import { noOrderNotices } from '../orders/testing';
import { noPush } from '../push/testing';
import { ProductsService } from '../products/products.service';
import { ServicesService } from '../services/services.service';
import { SettingsService } from '../settings/settings.service';
import type { StorageService } from '../storage/storage.service';
import { TimeBlocksService } from '../time-blocks/time-blocks.service';
import { WorkingHoursService } from '../working-hours/working-hours.service';

// Qué puede hacer recepción (docs/plan-recepcion.md): la agenda y los bloqueos
// de todo el negocio, ver los horarios y recibir todos los avisos; nada de lo
// que es solo del dueño. Rita es recepción (con cuenta, no atiende); Ana y
// Beto, profesionales que atienden
const prisma = new PrismaClient();
const db = prisma as unknown as PrismaService;
const cancelledEmails: CancelledByBusinessEmailData[] = [];
const notifications = {
  bookingCancelledByBusiness: (data: CancelledByBusinessEmailData) => {
    cancelledEmails.push(data);
    return Promise.resolve();
  },
  bookingConfirmed: () => Promise.resolve(),
  newBookingForStaff: () => Promise.resolve(),
} as unknown as NotificationsService;
const settle = () => new Promise((r) => setTimeout(r, 300));
// Sin R2: el rol se revisa antes que la subida (403, no 503)
const storage = {
  enabled: false,
  urlFor: () => null,
} as unknown as StorageService;

const agenda = new AgendaService(db, notifications);
const hours = new WorkingHoursService(db);
const blocks = new TimeBlocksService(db);
const services = new ServicesService(db, storage);
const products = new ProductsService(db, storage);
const orders = new OrdersService(db, noOrderNotices);
const members = new MembersService(db, storage);
const settings = new SettingsService(db);
const bookings = new BookingsService(
  db,
  new AvailabilityService(db, storage),
  notifications,
  noPush,
);
const business = new BusinessService(db, storage);
const invitations = new InvitationsService(
  db,
  notifications,
  new JwtService({ secret: 'test' }),
);
const run = Date.now().toString(36);

let businessId: string;
let ownerUserId: string;
let ritaUserId: string;
let ritaId: string;
let anaId: string;
let betoId: string;
let serviceId: string;
let productId: string;
let anaBookingId: string;
let betoBookingId: string;
let betoBlockId: string;
let businessBlockId: string;

const at = (iso: string) => new Date(iso);
const forbidden = (p: Promise<unknown>) =>
  expect(p).rejects.toBeInstanceOf(ForbiddenException);

beforeAll(async () => {
  businessId = (
    await prisma.business.create({
      data: { name: 'Recepción', slug: `int-reception-${run}` },
    })
  ).id;
  [ownerUserId, ritaUserId] = await Promise.all(
    ['owner', 'rita'].map(async (key) => {
      const user = await prisma.user.create({
        data: {
          email: `reception-${key}-${run}@test.local`,
          name: key,
          password: 'x',
          emailVerifiedAt: new Date(),
        },
      });
      return user.id;
    }),
  );
  await prisma.member.create({
    data: {
      role: 'OWNER',
      newBookingsScope: 'ALL',
      displayName: 'Dueña',
      userId: ownerUserId,
      businessId,
    },
  });
  ritaId = (
    await prisma.member.create({
      data: {
        role: 'RECEPTION',
        bookable: false,
        displayName: 'Rita',
        userId: ritaUserId,
        businessId,
      },
    })
  ).id;
  [anaId, betoId] = await Promise.all(
    ['Ana', 'Beto'].map(
      async (displayName) =>
        (
          await prisma.member.create({
            data: { role: 'STAFF', displayName, businessId },
          })
        ).id,
    ),
  );
  serviceId = (
    await prisma.service.create({
      data: { name: 'Corte', durationMin: 30, businessId },
    })
  ).id;
  productId = (
    await prisma.product.create({
      data: { name: 'Cera', price: 8990, businessId },
    })
  ).id;
  await prisma.workingHours.createMany({
    data: [anaId, betoId].map((memberId) => ({
      weekday: 1,
      opensAt: '09:00',
      closesAt: '18:00',
      memberId,
    })),
  });
  const customerId = (
    await prisma.customer.create({
      data: { name: 'C', email: `reception-c-${run}@test.local`, businessId },
    })
  ).id;
  const book = (memberId: string, hour: string) =>
    prisma.booking.create({
      data: {
        startsAt: at(`2033-03-01T${hour}:00Z`),
        endsAt: at(`2033-03-01T${hour}:30Z`),
        businessId,
        memberId,
        customerId,
      },
    });
  anaBookingId = (await book(anaId, '15')).id;
  betoBookingId = (await book(betoId, '13')).id;
  const block = (memberId: string | null) =>
    prisma.timeBlock.create({
      data: {
        startsAt: at('2033-05-01T12:00:00Z'),
        endsAt: at('2033-05-01T14:00:00Z'),
        businessId,
        memberId,
      },
    });
  betoBlockId = (await block(betoId)).id;
  businessBlockId = (await block(null)).id;
});

afterAll(async () => {
  await prisma.booking.deleteMany({ where: { businessId } });
  await prisma.order.deleteMany({ where: { businessId } });
  await prisma.customer.deleteMany({ where: { businessId } });
  await prisma.timeBlock.deleteMany({ where: { businessId } });
  await prisma.workingHours.deleteMany({ where: { member: { businessId } } });
  await prisma.service.deleteMany({ where: { businessId } });
  await prisma.product.deleteMany({ where: { businessId } });
  await prisma.member.deleteMany({ where: { businessId } }); // y sus invitaciones
  await prisma.user.deleteMany({
    where: { id: { in: [ownerUserId, ritaUserId] } },
  });
  await prisma.business.delete({ where: { id: businessId } });
  await prisma.$disconnect();
});

const range = ['2033-02-28', '2033-03-02'] as const;
const ids = (list: { id: string }[]) => list.map((x) => x.id).sort();

describe('agenda de recepción', () => {
  it('ve las reservas de todo el negocio y filtra por profesional', async () => {
    expect(ids(await agenda.list(ritaUserId, ...range))).toEqual(
      [anaBookingId, betoBookingId].sort(),
    );
    expect(ids(await agenda.list(ritaUserId, ...range, betoId))).toEqual([
      betoBookingId,
    ]);
  });

  it('su próxima reserva es la del negocio, sea de quien sea', async () => {
    const { booking } = await agenda.next(
      ritaUserId,
      undefined,
      at('2033-01-01'),
    );
    expect(booking?.id).toBe(betoBookingId);
  });

  it('cambia el estado de la reserva de cualquiera y cancela avisando al cliente', async () => {
    expect(
      (await agenda.updateStatus(ritaUserId, anaBookingId, 'NO_SHOW')).status,
    ).toBe('NO_SHOW');
    await settle();
    cancelledEmails.length = 0;
    expect(
      (
        await agenda.updateStatus(
          ritaUserId,
          betoBookingId,
          'CANCELLED',
          'Beto se enfermó',
        )
      ).status,
    ).toBe('CANCELLED');
    await settle();
    expect(cancelledEmails).toEqual([
      expect.objectContaining({ reason: 'Beto se enfermó' }),
    ]);
  });

  // Traen datos de clientes y se devuelven desde la cuenta de un dueño
  it('los pagos sin hora son solo de los dueños (403)', async () => {
    await forbidden(agenda.unmatched(ritaUserId));
    await forbidden(agenda.resolveUnmatched(ritaUserId, 'cualquiera'));
  });
});

describe('horarios para recepción', () => {
  it('ve el horario de cualquiera', async () => {
    const beto = await hours.findAll(ritaUserId, betoId);
    expect(beto.map((h) => h.memberId)).toEqual([betoId]);
    // Sin pedir a nadie, el suyo: no atiende, no tiene
    expect(await hours.findAll(ritaUserId)).toEqual([]);
  });

  it('no cambia horarios (403)', async () => {
    const days = [{ weekday: 2, opensAt: '10:00', closesAt: '12:00' }];
    await forbidden(hours.replace(ritaUserId, { memberId: betoId, days }));
    expect(
      await prisma.workingHours.count({ where: { memberId: betoId } }),
    ).toBe(1);
  });
});

describe('bloqueos de recepción', () => {
  const day = { startDate: '2033-06-01', endDate: '2033-06-01', allDay: true };

  it('ve todos los bloqueos', async () => {
    const { blocks: list } = await blocks.list(ritaUserId);
    expect(ids(list)).toEqual([betoBlockId, businessBlockId].sort());
  });

  it('bloquea a un profesional y a todo el negocio, y los borra', async () => {
    const ana = await blocks.create(ritaUserId, { ...day, memberId: anaId });
    expect(ana.member?.id).toBe(anaId);
    const all = await blocks.create(ritaUserId, day);
    expect(all.member).toBeNull();
    await blocks.remove(ritaUserId, ana.id);
    await blocks.remove(ritaUserId, all.id);
  });

  it('borra los bloqueos que hizo un dueño', async () => {
    expect(await blocks.remove(ritaUserId, betoBlockId)).toEqual({
      id: betoBlockId,
    });
    expect(await blocks.remove(ritaUserId, businessBlockId)).toEqual({
      id: businessBlockId,
    });
  });
});

describe('ajustes de recepción', () => {
  it('puede recibir los avisos de todas las reservas', async () => {
    await settings.update(ritaUserId, 'ALL');
    expect((await settings.get(ritaUserId)).newBookings).toBe('ALL');
    await settings.update(ritaUserId, 'NONE');
    expect((await settings.get(ritaUserId)).newBookings).toBe('NONE');
  });
});

// Los pedidos los atiende el mostrador (docs/plan-productos.md): permiso
// `orders`
describe('pedidos de recepción', () => {
  let orderId: string;
  beforeAll(async () => {
    const customer = await prisma.customer.findFirstOrThrow({
      where: { businessId },
    });
    orderId = (
      await prisma.order.create({
        data: {
          businessId,
          customerId: customer.id,
          items: {
            create: [{ productId, position: 0, quantity: 2, unitPrice: 1000 }],
          },
        },
      })
    ).id;
  });

  it('ve los pedidos del negocio y los lleva hasta retirado', async () => {
    expect(ids(await orders.list(ritaUserId))).toEqual([orderId]);
    for (const status of ['READY', 'NEW', 'READY', 'PICKED_UP'] as const) {
      expect(
        await orders.updateStatus(ritaUserId, orderId, { status }),
      ).toMatchObject({ id: orderId, status });
    }
    expect(ids(await orders.list(ritaUserId, 'PICKED_UP'))).toEqual([orderId]);
    expect(await orders.list(ritaUserId)).toEqual([]);
  });

  // Decisión 3 de docs/plan-cobro-pedidos.md: recepción puede cancelar uno
  // pagado, y como no devuelve, el aviso dice que no fue un dueño
  // (OrderNoticesService avisa entonces a los dueños)
  it('cancela un pedido, y el aviso dice quién y que no es dueña', async () => {
    const by: unknown[] = [];
    const recording = new OrdersService(db, {
      cancelledByBusiness: (_id: string, who: unknown) => {
        by.push(who);
        return Promise.resolve();
      },
    } as unknown as OrderNoticesService);
    const customer = await prisma.customer.findFirstOrThrow({
      where: { businessId },
    });
    const open = () =>
      prisma.order.create({
        data: { businessId, customerId: customer.id },
        select: { id: true },
      });
    const ritas = await open();
    const owners = await open();
    await recording.updateStatus(ritaUserId, ritas.id, { status: 'CANCELLED' });
    await recording.updateStatus(ownerUserId, owners.id, {
      status: 'CANCELLED',
    });
    const owner = await prisma.member.findFirstOrThrow({
      where: { businessId, userId: ownerUserId },
    });
    expect(by).toEqual([
      { memberId: ritaId, owner: false },
      { memberId: owner.id, owner: true },
    ]);
  });
});

describe('lo que es solo del dueño', () => {
  it('ve los servicios, los productos y el equipo, pero no los cambia', async () => {
    expect(ids(await services.findAll(ritaUserId))).toEqual([serviceId]);
    expect(ids(await products.findAll(ritaUserId))).toEqual([productId]);
    expect((await members.list(ritaUserId)).length).toBe(4);
    await forbidden(
      services.create(ritaUserId, { name: 'Nuevo', durationMin: 30 }),
    );
    await forbidden(services.update(ritaUserId, serviceId, { name: 'X' }));
    await forbidden(
      products.create(ritaUserId, { name: 'Nuevo', price: 1000 }),
    );
    await forbidden(members.create(ritaUserId, { displayName: 'Intrusa' }));
    await forbidden(members.update(ritaUserId, anaId, { active: false }));
    // La foto de quien atiende, tampoco (403 antes que R2, aunque no esté)
    await forbidden(
      members.setImage(ritaUserId, anaId, { buffer: Buffer.from('x') }),
    );
    await forbidden(members.removeImage(ritaUserId, anaId));
  });

  // Que a nadie se le ocurra subirse de rol desde recepción
  it('no invita, no cambia los datos del negocio ni a sí misma', async () => {
    await forbidden(
      invitations.create(ritaUserId, anaId, `reception-ana-${run}@test.local`),
    );
    await forbidden(business.update(ritaUserId, { name: 'Otro' }));
    // Ni el plazo para cancelar con el enlace (docs/plan-cancelacion.md)
    await forbidden(business.update(ritaUserId, { cancelNoticeMinutes: null }));
    await forbidden(members.update(ritaUserId, ritaId, { bookable: true }));
    const rita = await prisma.member.findUniqueOrThrow({
      where: { id: ritaId },
    });
    expect(rita).toMatchObject({ role: 'RECEPTION', bookable: false });
  });
});

// Reservas anotadas desde la Agenda (docs/plan-reservas-panel.md): un lunes a
// las 10:00 de Santiago, dentro del horario de los dos
describe('anotar una reserva, recepción', () => {
  beforeAll(() =>
    prisma.memberService.createMany({
      data: [anaId, betoId].map((memberId) => ({ memberId, serviceId })),
    }),
  );

  it('la anota en la agenda de cualquiera que atiende', async () => {
    for (const memberId of [anaId, betoId]) {
      const r = await bookings.createFromPanel(ritaUserId, {
        serviceIds: [serviceId],
        memberId,
        startsAt: '2033-03-07T13:00:00Z',
        name: 'Cliente por teléfono',
      });
      expect(r.memberId).toBe(memberId);
    }
  });

  it('no en la suya: no atiende (409)', async () => {
    await expect(
      bookings.createFromPanel(ritaUserId, {
        serviceIds: [serviceId],
        memberId: ritaId,
        startsAt: '2033-03-07T14:00:00Z',
        name: 'Cliente',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
