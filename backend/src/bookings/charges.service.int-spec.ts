import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { createHmac, randomBytes } from 'crypto';
import { DateTime } from 'luxon';
import { AgendaService } from '../agenda/agenda.service';
import { AvailabilityService } from '../availability/availability.service';
import type {
  BookingEmailData,
  CancelledByBusinessEmailData,
  NotificationsService,
  PaidCancelledOwnerEmailData,
  PaymentAccountDisconnectedEmailData,
  UnmatchedPaymentCustomerEmailData,
  UnmatchedPaymentOwnerEmailData,
} from '../notifications/notifications.service';
import { PaymentsService } from '../payments/payments.service';
import { encryptToken } from '../payments/token-cipher';
import type { PrismaService } from '../prisma/prisma.service';
import { noPush } from '../push/testing';
import type { StorageService } from '../storage/storage.service';
import { BookingsService } from './bookings.service';
import { ChargesService, depositFor, MIN_CHARGE } from './charges.service';
import { ManageBookingService } from './manage.service';

// Cobro al reservar contra PostgreSQL, con Mercado Pago simulado
const prisma = new PrismaClient();
const db = prisma as unknown as PrismaService;
const key = randomBytes(32);
const ENV: Record<string, string> = {
  MP_CLIENT_ID: '123',
  MP_CLIENT_SECRET: 'secreto',
  PAYMENTS_ENC_KEY: key.toString('base64'),
  FRONTEND_URL: 'https://reservahoy.cl',
  MP_WEBHOOK_SECRET: 'secreto-avisos',
};
const config = (vars: Record<string, string>) =>
  ({ get: (k: string) => vars[k] }) as unknown as ConfigService;

const confirmed: BookingEmailData[] = [];
const unmatched = {
  customer: [] as UnmatchedPaymentCustomerEmailData[],
  owner: [] as UnmatchedPaymentOwnerEmailData[],
};
const cancelledByBusiness: CancelledByBusinessEmailData[] = [];
const paidCancelled: PaidCancelledOwnerEmailData[] = [];
const disconnected: PaymentAccountDisconnectedEmailData[] = [];
const notifications = {
  bookingConfirmed: (d: BookingEmailData) => {
    confirmed.push(d);
    return Promise.resolve();
  },
  unmatchedPaymentForCustomer: (d: UnmatchedPaymentCustomerEmailData) => {
    unmatched.customer.push(d);
    return Promise.resolve();
  },
  unmatchedPaymentForOwner: (d: UnmatchedPaymentOwnerEmailData) => {
    unmatched.owner.push(d);
    return Promise.resolve();
  },
  newBookingForStaff: () => Promise.resolve(),
  bookingCancelledByBusiness: (d: CancelledByBusinessEmailData) => {
    cancelledByBusiness.push(d);
    return Promise.resolve();
  },
  paidBookingCancelledForOwner: (d: PaidCancelledOwnerEmailData) => {
    paidCancelled.push(d);
    return Promise.resolve();
  },
  paymentAccountDisconnected: (d: PaymentAccountDisconnectedEmailData) => {
    disconnected.push(d);
    return Promise.resolve();
  },
} as unknown as NotificationsService;

// Mercado Pago simulado: las orders que se crearon y lo que respondería
const SELLER = '777';
interface FakeOrder {
  id: string;
  status: string;
  reference: string;
  amount: number;
  userId: string;
  // Devoluciones hechas desde la cuenta del negocio
  refunds?: number[];
  // Cómo va un contracargo: in_process (por defecto), settled o reimbursed
  chargeback?: string;
}
const mp = {
  orders: new Map<string, FakeOrder>(),
  created: [] as Record<string, unknown>[],
  down: false,
  unauthorized: false,
  // Lo que pasa justo al cancelar (para simular un pago en ese momento)
  onCancel: null as ((o: FakeOrder) => void) | null,
};
const orderJson = (o: FakeOrder) => ({
  id: o.id,
  status: o.status,
  status_detail:
    o.status === 'processed'
      ? o.refunds?.length
        ? 'partially_refunded'
        : 'accredited'
      : o.status === 'charged_back'
        ? (o.chargeback ?? 'in_process')
        : null,
  user_id: o.userId,
  external_reference: o.reference,
  total_amount: String(o.amount),
  currency: 'CLP',
  checkout_url: `https://mp.test/checkout/${o.id}`,
  transactions: {
    payments:
      o.status === 'created' || o.status === 'canceled'
        ? []
        : [{ id: `PAY-${o.id}`, status: o.status }],
    refunds: (o.refunds ?? []).map((amount, i) => ({
      id: `REF${i}-${o.id}`,
      transaction_id: `PAY-${o.id}`,
      amount: amount.toFixed(2),
      status: 'processed',
    })),
  },
});
const mpError = (status: number, code: string) =>
  Response.json({ errors: [{ code }] }, { status });

function fakeHttp(url: string, init?: RequestInit): Response {
  if (mp.down) throw new TypeError('fetch failed');
  if (mp.unauthorized) return mpError(401, 'invalid_credentials');
  const path = url.replace('https://api.mercadopago.com/v1/orders', '');
  const method = init?.method ?? 'GET';
  if (method === 'POST' && path === '') {
    const body = JSON.parse(init?.body as string) as {
      external_reference: string;
      total_amount: string;
    };
    mp.created.push(body);
    const o: FakeOrder = {
      id: `ORD${mp.orders.size + 1}-${run}`,
      status: 'created',
      reference: body.external_reference,
      amount: Number(body.total_amount),
      userId: SELLER,
    };
    mp.orders.set(o.id, o);
    return Response.json(orderJson(o), { status: 201 });
  }
  const [, id, action] = path.split('/');
  const o = mp.orders.get(id);
  if (!o) return mpError(404, 'order_not_found');
  if (action === 'cancel') {
    mp.onCancel?.(o);
    if (o.status === 'canceled') return mpError(409, 'order_already_canceled');
    if (o.status !== 'created') return mpError(409, 'cannot_cancel_order');
    o.status = 'canceled';
  }
  return Response.json(orderJson(o));
}

const storage = { urlFor: () => null } as unknown as StorageService;
const availability = new AvailabilityService(db, storage);
const payments = new PaymentsService(db, notifications, config(ENV));
payments.http = (async (url: string, init?: RequestInit) =>
  fakeHttp(url, init)) as unknown as typeof fetch;
const charges = new ChargesService(db, payments, notifications, config(ENV));
const bookings = new BookingsService(
  db,
  availability,
  notifications,
  noPush,
  charges,
);
const manage = new ManageBookingService(db, charges);
const agenda = new AgendaService(db, notifications, charges);

const run = Date.now().toString(36);
const tz = 'America/Santiago';
const slug = `int-charge-${run}`;
const day = DateTime.now().setZone(tz).plus({ weeks: 2 }).startOf('week');
const date = day.toISODate()!;
const at = (time: string) =>
  DateTime.fromISO(`${date}T${time}`, { zone: tz }).toUTC().toISO()!;

let businessId: string;
let ownerUserId: string;
let staffUserId: string | null = null;
let corte: string; // $20.000
let lavado: string; // sin precio
let n = 0;
const customer = () => ({
  name: 'Clienta Pérez',
  email: `charge-${n++}-${run}@test.local`,
});

const book = (time: string, extra: Record<string, unknown> = {}) =>
  bookings.create(slug, {
    serviceIds: [corte, lavado],
    startsAt: at(time),
    ...customer(),
    ...extra,
  });
const paymentOf = (bookingId: string) =>
  prisma.payment.findUniqueOrThrow({ where: { bookingId } });
const bookingOf = (id: string) =>
  prisma.booking.findUniqueOrThrow({ where: { id } });
const orderOf = async (bookingId: string) =>
  mp.orders.get((await paymentOf(bookingId)).orderId!)!;
const free = async (time: string) =>
  (await availability.getSlots(slug, [corte], date)).slots.includes(at(time));
// Los avisos por correo salen sin esperar
async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) {
    await new Promise((r) => setTimeout(r, 20));
  }
}
const connect = () =>
  prisma.paymentAccount.upsert({
    where: { businessId },
    create: {
      businessId,
      mpUserId: SELLER,
      accessToken: encryptToken(key, 'access'),
      refreshToken: encryptToken(key, 'refresh'),
      expiresAt: new Date(Date.now() + 100 * 24 * 3600 * 1000),
    },
    update: {
      accessToken: encryptToken(key, 'access'),
      refreshToken: encryptToken(key, 'refresh'),
      disconnectedAt: null,
    },
  });

beforeAll(async () => {
  businessId = (
    await prisma.business.create({ data: { name: 'Peluquería Sol', slug } })
  ).id;
  ownerUserId = (
    await prisma.user.create({
      data: {
        email: `charge-owner-${run}@test.local`,
        name: 'Dueña',
        password: 'x',
        emailVerifiedAt: new Date(),
      },
    })
  ).id;
  corte = (
    await prisma.service.create({
      data: { name: 'Corte', durationMin: 30, price: 20000, businessId },
    })
  ).id;
  lavado = (
    await prisma.service.create({
      data: { name: 'Lavado', durationMin: 30, businessId },
    })
  ).id;
  await prisma.member.create({
    data: {
      role: 'OWNER',
      displayName: 'Ana',
      businessId,
      userId: ownerUserId,
      services: {
        create: [{ serviceId: corte }, { serviceId: lavado }],
      },
      hours: { create: { weekday: 1, opensAt: '09:00', closesAt: '18:00' } },
    },
  });
});

beforeEach(async () => {
  confirmed.length = 0;
  unmatched.customer.length = 0;
  unmatched.owner.length = 0;
  cancelledByBusiness.length = 0;
  paidCancelled.length = 0;
  disconnected.length = 0;
  mp.created.length = 0;
  mp.down = false;
  mp.unauthorized = false;
  mp.onCancel = null;
  await connect();
  await prisma.business.update({
    where: { id: businessId },
    data: { depositPercent: 30, paymentPolicy: 'Se devuelve avisando antes.' },
  });
  // Cada prueba parte con la agenda libre
  await prisma.booking.updateMany({
    where: { businessId, status: { in: ['PENDING', 'CONFIRMED'] } },
    data: { status: 'CANCELLED' },
  });
});

afterAll(async () => {
  charges.onModuleDestroy();
  await prisma.booking.deleteMany({ where: { businessId } });
  await prisma.customer.deleteMany({ where: { businessId } });
  await prisma.paymentAccount.deleteMany({ where: { businessId } });
  await prisma.workingHours.deleteMany({ where: { member: { businessId } } });
  await prisma.member.deleteMany({ where: { businessId } });
  await prisma.service.deleteMany({ where: { businessId } });
  await prisma.user.deleteMany({
    where: { id: { in: [ownerUserId, ...(staffUserId ? [staffUserId] : [])] } },
  });
  await prisma.business.delete({ where: { id: businessId } });
  await prisma.$disconnect();
});

describe('depositFor', () => {
  it('cobra el porcentaje sobre los servicios con precio, redondeado al peso', () => {
    expect(depositFor([20000, null], 30)).toEqual({
      total: 20000,
      amount: 6000,
    });
    expect(depositFor([12345], 10)).toEqual({ total: 12345, amount: 1235 });
    expect(depositFor([15000, 5000], 100)).toEqual({
      total: 20000,
      amount: 20000,
    });
    expect(depositFor([null], 50)).toEqual({ total: 0, amount: 0 });
  });

  it('nunca pide menos que el mínimo de Mercado Pago', () => {
    // Un abono que da menos sube al mínimo
    expect(depositFor([5000], 10)).toEqual({ total: 5000, amount: 1000 });
    expect(depositFor([MIN_CHARGE], 30)).toEqual({ total: 1000, amount: 1000 });
    expect(depositFor([9999], 10)).toEqual({ total: 9999, amount: 1000 });
    expect(depositFor([10010], 10)).toEqual({ total: 10010, amount: 1001 });
    // Una reserva que cuesta menos se paga entera en el local
    expect(depositFor([999], 100)).toEqual({ total: 999, amount: 0 });
    expect(depositFor([500, null], 50)).toEqual({ total: 500, amount: 0 });
  });
});

describe('reservar con cobro', () => {
  it('sin cobro configurado se confirma como siempre y guarda el precio', async () => {
    await prisma.business.update({
      where: { id: businessId },
      data: { depositPercent: null },
    });
    const r = await book('09:00');
    expect(r.status).toBe('CONFIRMED');
    expect('payment' in r).toBe(false);
    expect(confirmed).toHaveLength(1);
    const items = await prisma.bookingItem.findMany({
      where: { bookingId: r.id },
      orderBy: { position: 'asc' },
    });
    expect(items.map((i) => i.price)).toEqual([20000, null]);
    expect(
      await prisma.payment.findUnique({ where: { bookingId: r.id } }),
    ).toBeNull();
  });

  it('con el mínimo de Mercado Pago: sube el abono, o sin cobro si cuesta menos', async () => {
    try {
      await prisma.service.update({
        where: { id: corte },
        data: { price: 3000 },
      });
      const raised = await book('09:00');
      expect(raised.status).toBe('PENDING');
      expect('payment' in raised && raised.payment).toMatchObject({
        amount: 1000,
        total: 3000,
      });
      expect(mp.created.at(-1)).toMatchObject({ total_amount: '1000' });

      await prisma.service.update({
        where: { id: corte },
        data: { price: 800 },
      });
      const created = mp.created.length;
      const cheap = await book('10:00');
      expect(cheap.status).toBe('CONFIRMED');
      expect('payment' in cheap).toBe(false);
      expect(mp.created).toHaveLength(created);
      expect(
        await prisma.payment.findUnique({ where: { bookingId: cheap.id } }),
      ).toBeNull();
    } finally {
      await prisma.service.update({
        where: { id: corte },
        data: { price: 20000 },
      });
    }
  });

  it('queda por pagar, ocupa la hora y no avisa hasta que se pague', async () => {
    const r = await book('09:00');
    expect(r.status).toBe('PENDING');
    expect('payment' in r && r.payment).toEqual({
      amount: 6000,
      total: 20000,
      checkoutUrl: expect.stringMatching(/^https:\/\/mp\.test\/checkout\//),
    });
    expect(confirmed).toHaveLength(0);
    expect(await free('09:00')).toBe(false);

    const payment = await paymentOf(r.id);
    expect(payment).toMatchObject({
      status: 'PENDING',
      amount: 6000,
      total: 20000,
      policyText: 'Se devuelve avisando antes.',
    });
    // La hora se retiene 20 minutos
    const held = payment.expiresAt.getTime() - payment.createdAt.getTime();
    expect(held).toBeGreaterThan(19 * 60_000);
    expect(held).toBeLessThan(21 * 60_000);
  });

  it('con productos: el total y el abono los suman por su cantidad', async () => {
    const filtro = await prisma.product.create({
      data: { name: 'Filtro', price: 8990, businessId },
    });
    const r = await book('10:30', {
      products: [{ productId: filtro.id, quantity: 2 }],
    });
    // Corte $20.000 + Lavado sin precio + 2 × $8.990 = $37.980; 30% = $11.394
    expect(r.status).toBe('PENDING');
    expect('payment' in r && r.payment).toMatchObject({
      amount: 11394,
      total: 37980,
    });
    expect(await paymentOf(r.id)).toMatchObject({
      amount: 11394,
      total: 37980,
    });
    // A Mercado Pago, como siempre, solo el monto y el negocio
    expect(mp.created.at(-1)).toMatchObject({
      total_amount: '11394',
      items: [{ title: 'Reserva en Peluquería Sol', unit_price: '11394' }],
    });
    expect(JSON.stringify(mp.created.at(-1))).not.toContain('Filtro');
  });

  it('un producto basta para llegar al mínimo de Mercado Pago', async () => {
    try {
      await prisma.service.update({
        where: { id: corte },
        data: { price: 500 },
      });
      const cera = await prisma.product.create({
        data: { name: 'Cera', price: 600, businessId },
      });
      // $500 solo no se cobra en línea; con la cera ($1.100) sí, el mínimo
      const r = await book('11:00', {
        products: [{ productId: cera.id, quantity: 1 }],
      });
      expect(r.status).toBe('PENDING');
      expect('payment' in r && r.payment).toMatchObject({
        amount: 1000,
        total: 1100,
      });
    } finally {
      await prisma.service.update({
        where: { id: corte },
        data: { price: 20000 },
      });
    }
  });

  it('a Mercado Pago solo van el monto y el negocio, sin datos del cliente', async () => {
    const r = await book('09:30');
    const sent = JSON.stringify(mp.created.at(-1));
    expect(mp.created.at(-1)).toMatchObject({
      total_amount: '6000',
      external_reference: (await paymentOf(r.id)).id,
      expiration_time: 'PT15M',
      items: [{ title: 'Reserva en Peluquería Sol', unit_price: '6000' }],
      config: {
        online: { success_url: 'https://reservahoy.cl/pago' },
        payment_method: { not_allowed_types: ['ticket', 'atm'] },
      },
    });
    expect(sent).not.toContain('Pérez');
    expect(sent).not.toContain('@test.local');
    expect(sent).not.toContain('Corte');
    expect(sent).not.toContain((await bookingOf(r.id)).manageToken);
  });

  it('con los cobros apagados (MP_ENABLED=false) se reserva sin cobro', async () => {
    const off = new PaymentsService(
      db,
      notifications,
      config({ ...ENV, MP_ENABLED: 'false' }),
    );
    const offBookings = new BookingsService(
      db,
      availability,
      notifications,
      noPush,
      new ChargesService(db, off, notifications, config(ENV)),
    );
    const r = await offBookings.create(slug, {
      serviceIds: [corte],
      startsAt: at('10:00'),
      ...customer(),
    });
    expect(r.status).toBe('CONFIRMED');
  });

  it('si Mercado Pago no responde, no se reserva y la hora queda libre', async () => {
    mp.down = true;
    const email = customer().email;
    await expect(book('10:30', { email })).rejects.toThrow(
      ServiceUnavailableException,
    );
    const booking = await prisma.booking.findFirstOrThrow({
      where: { businessId, customer: { email } },
      include: { payment: true },
    });
    expect(booking.status).toBe('CANCELLED');
    expect(booking.payment?.status).toBe('EXPIRED');
    expect(await free('10:30')).toBe(true);
  });

  it('si Mercado Pago rechaza el token, el negocio vuelve al pago en el local', async () => {
    mp.unauthorized = true;
    await expect(book('11:00')).rejects.toThrow(ServiceUnavailableException);
    const account = await prisma.paymentAccount.findUniqueOrThrow({
      where: { businessId },
    });
    expect(account.disconnectedAt).not.toBeNull();
    expect(account.accessToken).toBeNull();
    // afterRejected corre sin esperar: termina con el correo a los dueños.
    // Sin esperarlo, seguiría durante la prueba siguiente
    await until(() => disconnected.length === 1);
    expect(
      (await prisma.business.findUniqueOrThrow({ where: { id: businessId } }))
        .depositPercent,
    ).toBeNull();
    mp.unauthorized = false;
    const r = await book('11:00');
    expect(r.status).toBe('CONFIRMED');
  });

  it('una sola por pagar por correo: reservar de nuevo suelta la anterior', async () => {
    const email = customer().email;
    const first = await book('12:00', { email });
    const second = await book('12:00', { email });
    expect((await bookingOf(first.id)).status).toBe('CANCELLED');
    expect((await paymentOf(first.id)).status).toBe('CANCELLED');
    expect((await orderOf(first.id)).status).toBe('canceled');
    expect((await bookingOf(second.id)).status).toBe('PENDING');
    // Las que no se pagaron no cuentan para el máximo de 3 por hora
    await book('12:30', { email });
    await book('13:00', { email });
    await expect(book('13:30', { email })).resolves.toMatchObject({
      status: 'PENDING',
    });
  });
});

describe('enterarse del pago', () => {
  it('al volver el cliente se confirma y avisa una sola vez, con lo pagado', async () => {
    const r = await book('14:00');
    (await orderOf(r.id)).status = 'processed';
    const view = await manage.syncPayment(r.manageToken);
    expect(view.status).toBe('CONFIRMED');
    expect(view.payment).toMatchObject({
      status: 'APPROVED',
      amount: 6000,
      checkoutUrl: null,
    });
    const payment = await paymentOf(r.id);
    expect(payment.providerPaymentId).toBe(`PAY-${payment.orderId}`);
    expect(payment.paidAt).not.toBeNull();
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]).toMatchObject({
      serviceName: 'Corte + Lavado',
      paid: { amount: 6000, total: 20000 },
    });

    await manage.syncPayment(r.manageToken);
    await charges.expire(payment.id);
    expect(confirmed).toHaveLength(1);
  });

  it('el correo que sale al pagar nombra los productos (docs/plan-productos.md, PR 2c)', async () => {
    const filtro = await prisma.product.create({
      data: { name: 'Filtro', price: 8990, businessId },
    });
    const r = await book('15:30', {
      products: [{ productId: filtro.id, quantity: 2 }],
    });
    (await orderOf(r.id)).status = 'processed';
    const view = await manage.syncPayment(r.manageToken);
    expect(view.status).toBe('CONFIRMED');
    expect(view.products).toEqual([
      { name: 'Filtro', quantity: 2, unitPrice: 8990 },
    ]);
    // "Lavado" no tiene precio: se paga en el local y no hay total
    expect(view.total).toBeNull();
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]).toMatchObject({
      serviceName: 'Corte + Lavado',
      products: [{ name: 'Filtro', quantity: 2, unitPrice: 8990 }],
      paid: { amount: 11394, total: 37980 },
    });
  });

  it('mientras no se paga, la reserva muestra dónde pagar', async () => {
    const r = await book('14:30');
    const view = await manage.syncPayment(r.manageToken);
    expect(view.status).toBe('PENDING');
    expect(view.payment?.checkoutUrl).toMatch(/^https:\/\/mp\.test\//);
    expect('paymentId' in view).toBe(false);
  });

  it('no confirma una order que no coincide con el pago', async () => {
    const r = await book('15:00');
    const order = await orderOf(r.id);
    order.status = 'processed';
    order.amount = 100;
    await manage.syncPayment(r.manageToken);
    expect((await bookingOf(r.id)).status).toBe('PENDING');

    order.amount = 6000;
    order.userId = 'otra-cuenta';
    await manage.syncPayment(r.manageToken);
    expect((await bookingOf(r.id)).status).toBe('PENDING');
    expect(confirmed).toHaveLength(0);
  });
});

describe('vencimiento', () => {
  it('sin pagar: cancela la order y libera la hora', async () => {
    const r = await book('15:30');
    await charges.expire((await paymentOf(r.id)).id);
    expect((await orderOf(r.id)).status).toBe('canceled');
    expect((await paymentOf(r.id)).status).toBe('EXPIRED');
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');
    expect(await free('15:30')).toBe(true);
  });

  it('si se pagó a último minuto, se confirma en vez de liberar', async () => {
    const r = await book('16:00');
    (await orderOf(r.id)).status = 'processed';
    await charges.expire((await paymentOf(r.id)).id);
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    expect(confirmed).toHaveLength(1);
  });

  it('si se paga justo al cancelar la order, se confirma', async () => {
    const r = await book('16:30');
    mp.onCancel = (o) => {
      o.status = 'processed';
    };
    await charges.expire((await paymentOf(r.id)).id);
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    expect((await paymentOf(r.id)).status).toBe('APPROVED');
  });

  it('si Mercado Pago no responde, reintenta y después libera igual', async () => {
    const r = await book('17:00');
    const { id } = await paymentOf(r.id);
    mp.down = true;
    await charges.expire(id);
    expect((await paymentOf(r.id)).status).toBe('PENDING');
    await charges.expire(id, 3);
    expect((await paymentOf(r.id)).status).toBe('EXPIRED');
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');
  });

  it('un pago que llega después de liberar la hora recupera la reserva', async () => {
    const r = await book('17:00');
    mp.down = true;
    await charges.expire((await paymentOf(r.id)).id, 3);
    mp.down = false;
    (await orderOf(r.id)).status = 'processed';
    const view = await manage.syncPayment(r.manageToken);
    expect(view.status).toBe('CONFIRMED');
    expect(view.payment?.status).toBe('APPROVED');
    expect(confirmed).toHaveLength(1);
  });

  it('si la hora ya la tomó otro, el pago queda sin reserva (UNMATCHED)', async () => {
    const r = await book('09:00');
    mp.down = true;
    await charges.expire((await paymentOf(r.id)).id, 3);
    mp.down = false;
    await prisma.business.update({
      where: { id: businessId },
      data: { depositPercent: null },
    });
    await book('09:00'); // otra clienta toma la hora
    (await orderOf(r.id)).status = 'processed';
    const view = await manage.syncPayment(r.manageToken);
    expect(view.status).toBe('CANCELLED');
    expect(view.payment?.status).toBe('UNMATCHED');

    // Correo al cliente y a la dueña, una sola vez
    await until(() => unmatched.owner.length > 0);
    expect(unmatched.customer).toEqual([
      expect.objectContaining({
        to: expect.stringMatching(/^charge-\d+-.*@test\.local$/),
        customerName: 'Clienta Pérez',
        amount: 6000,
        serviceName: 'Corte + Lavado',
        reason: 'taken',
      }),
    ]);
    expect(unmatched.owner).toEqual([
      expect.objectContaining({
        to: `charge-owner-${run}@test.local`,
        recipientName: 'Ana',
        memberName: 'Ana',
        customerName: 'Clienta Pérez',
        amount: 6000,
        reason: 'taken',
      }),
    ]);
    await manage.syncPayment(r.manageToken);
    await new Promise((res) => setTimeout(res, 50));
    expect(unmatched.customer).toHaveLength(1);
    expect(unmatched.owner).toHaveLength(1);
    // La única confirmación es la de la otra clienta, sin pago
    expect(confirmed.filter((c) => c.paid)).toHaveLength(0);
  });

  it('al arrancar retoma los pagos pendientes y vence los atrasados', async () => {
    const r = await book('10:00');
    const { id } = await paymentOf(r.id);
    await prisma.payment.update({
      where: { id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await charges.resume();
    for (let i = 0; i < 100; i++) {
      if ((await paymentOf(r.id)).status !== 'PENDING') break;
      await new Promise((res) => setTimeout(res, 20));
    }
    expect((await paymentOf(r.id)).status).toBe('EXPIRED');
  });
});

describe('lo que ven la página pública y la agenda', () => {
  it('la página pública dice si se paga al reservar, con la misma regla que el cobro', async () => {
    const withPayments = new AvailabilityService(db, storage, payments);
    expect((await withPayments.getBusiness(slug)).deposit).toEqual({
      percent: 30,
      policy: 'Se devuelve avisando antes.',
    });
    // Sin datos internos
    const page = await withPayments.getBusiness(slug);
    expect(page).not.toHaveProperty('id');
    expect(page).not.toHaveProperty('depositPercent');
    expect(page).not.toHaveProperty('paymentPolicy');

    // Cuenta por reconectar: se reserva sin pagar
    await prisma.paymentAccount.update({
      where: { businessId },
      data: { accessToken: null, disconnectedAt: new Date() },
    });
    expect((await withPayments.getBusiness(slug)).deposit).toBeNull();
    await connect();

    // Cobros apagados
    const off = new PaymentsService(
      db,
      notifications,
      config({ ...ENV, MP_ENABLED: 'false' }),
    );
    expect(
      (await new AvailabilityService(db, storage, off).getBusiness(slug))
        .deposit,
    ).toBeNull();

    // Sin porcentaje
    await prisma.business.update({
      where: { id: businessId },
      data: { depositPercent: null },
    });
    expect((await withPayments.getBusiness(slug)).deposit).toBeNull();
  });

  it('la agenda trae el pago de cada reserva', async () => {
    const r = await book('13:00');
    const find = async () =>
      (await agenda.list(ownerUserId, date, date)).find((b) => b.id === r.id);
    expect((await find())?.payment).toMatchObject({
      status: 'PENDING',
      amount: 6000,
      total: 20000,
      paidAt: null,
    });
    (await orderOf(r.id)).status = 'processed';
    await manage.syncPayment(r.manageToken);
    expect((await find())?.payment).toMatchObject({ status: 'APPROVED' });

    await prisma.business.update({
      where: { id: businessId },
      data: { depositPercent: null },
    });
    const free = await book('15:00');
    expect(
      (await agenda.list(ownerUserId, date, date)).find((b) => b.id === free.id)
        ?.payment,
    ).toBeNull();
  });
});

describe('cancelar una reserva por pagar', () => {
  it('el cliente: primero la order, y un pago que llegue después queda sin reserva', async () => {
    const r = await book('11:30');
    await manage.cancel(r.manageToken);
    expect((await orderOf(r.id)).status).toBe('canceled');
    expect((await paymentOf(r.id)).status).toBe('CANCELLED');
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');

    (await orderOf(r.id)).status = 'processed';
    const view = await manage.syncPayment(r.manageToken);
    expect(view.status).toBe('CANCELLED');
    expect(view.payment?.status).toBe('UNMATCHED');
    await until(() => unmatched.owner.length > 0);
    expect(unmatched.customer[0]).toMatchObject({ reason: 'cancelled' });
    expect(unmatched.owner[0]).toMatchObject({ reason: 'cancelled' });
  });

  it('el negocio desde la agenda', async () => {
    const r = await book('12:00');
    await agenda.updateStatus(ownerUserId, r.id, 'CANCELLED');
    expect((await orderOf(r.id)).status).toBe('canceled');
    expect((await paymentOf(r.id)).status).toBe('CANCELLED');
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');
  });

  it('si ya se había pagado, queda pagada y se cancela igual', async () => {
    const r = await book('12:30');
    (await orderOf(r.id)).status = 'processed';
    await manage.cancel(r.manageToken);
    expect((await paymentOf(r.id)).status).toBe('APPROVED');
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');
  });
});

describe('confirmar sin pago desde la agenda', () => {
  it('por pagar: cancela la order, queda confirmada sin pago y avisa una vez', async () => {
    const r = await book('09:00');
    expect(await agenda.updateStatus(ownerUserId, r.id, 'CONFIRMED')).toEqual({
      id: r.id,
      status: 'CONFIRMED',
    });
    expect((await orderOf(r.id)).status).toBe('canceled');
    expect((await paymentOf(r.id)).status).toBe('WAIVED');
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    await until(() => confirmed.length > 0);
    expect(confirmed).toHaveLength(1);

    // Confirmar de nuevo no vuelve a avisar
    await agenda.updateStatus(ownerUserId, r.id, 'CONFIRMED');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(confirmed).toHaveLength(1);
    expect((await paymentOf(r.id)).status).toBe('WAIVED');
  });

  it('si se paga justo al cancelar la order, queda pagada', async () => {
    const r = await book('09:30');
    mp.onCancel = (o) => {
      o.status = 'processed';
    };
    await agenda.updateStatus(ownerUserId, r.id, 'CONFIRMED');
    expect((await paymentOf(r.id)).status).toBe('APPROVED');
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    await until(() => confirmed.length > 0);
    expect(confirmed).toHaveLength(1);
  });

  it('si Mercado Pago no responde se confirma igual, y un pago que llegue después la deja pagada', async () => {
    const r = await book('10:00');
    mp.down = true;
    await agenda.updateStatus(ownerUserId, r.id, 'CONFIRMED');
    expect((await paymentOf(r.id)).status).toBe('WAIVED');
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    await until(() => confirmed.length > 0);

    mp.down = false;
    (await orderOf(r.id)).status = 'processed';
    const view = await manage.syncPayment(r.manageToken);
    expect(view.status).toBe('CONFIRMED');
    expect(view.payment).toMatchObject({ status: 'APPROVED', amount: 6000 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(confirmed).toHaveLength(1);
    expect(unmatched.owner).toHaveLength(0);
  });

  it('confirmada sin pago y cancelada después: un pago tardío queda sin reserva', async () => {
    const r = await book('10:30');
    mp.down = true;
    await agenda.updateStatus(ownerUserId, r.id, 'CONFIRMED');
    await agenda.updateStatus(ownerUserId, r.id, 'CANCELLED');
    expect((await paymentOf(r.id)).status).toBe('WAIVED');

    mp.down = false;
    (await orderOf(r.id)).status = 'processed';
    expect((await manage.syncPayment(r.manageToken)).payment?.status).toBe(
      'UNMATCHED',
    );
    await until(() => unmatched.owner.length > 0);
    expect(unmatched.owner[0]).toMatchObject({ reason: 'cancelled' });
  });

  it('por pagar no se completa ni se marca "No se presentó" (409); confirmada sin pago, sí', async () => {
    const r = await book('11:00');
    for (const status of ['COMPLETED', 'NO_SHOW'])
      await expect(
        agenda.updateStatus(ownerUserId, r.id, status),
      ).rejects.toBeInstanceOf(ConflictException);
    await expect(agenda.complete(ownerUserId, r.id)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect((await bookingOf(r.id)).status).toBe('PENDING');

    await agenda.updateStatus(ownerUserId, r.id, 'CONFIRMED');
    expect(await agenda.updateStatus(ownerUserId, r.id, 'NO_SHOW')).toEqual({
      id: r.id,
      status: 'NO_SHOW',
    });
  });

  it('reactivar una cancelada sin pagar la confirma sin pago y sin correos', async () => {
    const r = await book('11:30');
    await agenda.updateStatus(ownerUserId, r.id, 'CANCELLED');
    expect((await paymentOf(r.id)).status).toBe('CANCELLED');
    await agenda.updateStatus(ownerUserId, r.id, 'CONFIRMED');
    expect((await paymentOf(r.id)).status).toBe('WAIVED');
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(confirmed).toHaveLength(0);
  });

  it('reactivar una cancelada sin pagar cuya hora ya se tomó responde 409 y no la cambia', async () => {
    const r = await book('12:00');
    await agenda.updateStatus(ownerUserId, r.id, 'CANCELLED');
    await prisma.business.update({
      where: { id: businessId },
      data: { depositPercent: null },
    });
    await book('12:00');
    await expect(
      agenda.updateStatus(ownerUserId, r.id, 'CONFIRMED'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect((await paymentOf(r.id)).status).toBe('CANCELLED');
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');
  });

  // Lo que pasa en otro camino (el aviso de Mercado Pago, el vencimiento)
  // entre que se lee el pago y se confirma: `before` corre justo antes de
  // cada transacción de ChargesService, las primeras `times` veces
  async function racing(
    times: number,
    before: (call: number) => Promise<void>,
    run: () => Promise<unknown>,
  ) {
    const original = prisma.$transaction.bind(prisma);
    let call = 0;
    const patched = (async (...args: Parameters<typeof original>) => {
      if (call < times) {
        call++;
        if (call === times) prisma.$transaction = original;
        await before(call);
      }
      return original(...args);
    }) as typeof original;
    prisma.$transaction = patched;
    try {
      return await run();
    } finally {
      prisma.$transaction = original;
    }
  }

  it('si el pago llega mientras se confirma sin pago, queda pagada (no WAIVED) y avisa una vez', async () => {
    const r = await book('13:00');
    // Mercado Pago no responde al cancelar la order, y el pago llega por
    // otro camino antes de marcarla sin pago
    mp.down = true;
    await racing(
      1,
      async () => {
        mp.down = false;
        (await orderOf(r.id)).status = 'processed';
        expect((await manage.syncPayment(r.manageToken)).status).toBe(
          'CONFIRMED',
        );
      },
      () => agenda.updateStatus(ownerUserId, r.id, 'CONFIRMED'),
    );
    expect((await paymentOf(r.id)).status).toBe('APPROVED');
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    await until(() => confirmed.length > 0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(confirmed).toHaveLength(1);
  });

  it('si la reserva cambia mientras se confirma, vuelve a mirarla y la confirma con lo nuevo', async () => {
    const r = await book('13:30');
    // Venció justo antes de confirmarla: el reintento la reactiva sin pago
    await racing(
      1,
      async () => {
        await prisma.payment.update({
          where: { bookingId: r.id },
          data: { status: 'EXPIRED' },
        });
        await prisma.booking.update({
          where: { id: r.id },
          data: { status: 'CANCELLED' },
        });
      },
      () => agenda.updateStatus(ownerUserId, r.id, 'CONFIRMED'),
    );
    expect((await paymentOf(r.id)).status).toBe('WAIVED');
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
  });

  it('si cambia otra vez en el reintento, responde 409 y no la toca', async () => {
    const r = await book('14:00');
    const next = ['EXPIRED', 'CANCELLED'] as const;
    await expect(
      racing(
        2,
        async (call) => {
          await prisma.payment.update({
            where: { bookingId: r.id },
            data: { status: next[call - 1] },
          });
          await prisma.booking.update({
            where: { id: r.id },
            data: { status: 'CANCELLED' },
          });
        },
        () => agenda.updateStatus(ownerUserId, r.id, 'CONFIRMED'),
      ),
    ).rejects.toThrow(
      new ConflictException('La reserva cambió; vuelve a intentarlo'),
    );
    expect((await paymentOf(r.id)).status).toBe('CANCELLED');
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(confirmed).toHaveLength(0);
  });
});

// Un profesional sin servicios ni horario (así las otras pruebas no le
// asignan reservas): se le pasa una reserva a mano. Se crea la primera vez
let staffMemberId = '';
async function staff() {
  if (!staffUserId) {
    staffUserId = (
      await prisma.user.create({
        data: {
          email: `charge-staff-${run}@test.local`,
          name: 'Diego',
          password: 'x',
        },
      })
    ).id;
    staffMemberId = (
      await prisma.member.create({
        data: {
          role: 'STAFF',
          displayName: 'Diego',
          businessId,
          userId: staffUserId,
        },
      })
    ).id;
  }
  return { userId: staffUserId, memberId: staffMemberId };
}

describe('cancelar una reserva pagada', () => {
  beforeAll(() => staff());

  const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

  it('el cliente con su enlace: avisa a los dueños una vez, con lo pagado y la política', async () => {
    const r = await bookPaid('09:00');
    expect(await manage.cancel(r.manageToken)).toEqual({ status: 'CANCELLED' });
    await until(() => paidCancelled.length > 0);
    expect(paidCancelled).toEqual([
      expect.objectContaining({
        to: `charge-owner-${run}@test.local`,
        recipientName: 'Ana',
        customerName: 'Clienta Pérez',
        memberName: 'Ana',
        amount: 6000,
        policy: 'Se devuelve avisando antes.',
        cancelledBy: null,
      }),
    ]);
    expect((await paymentOf(r.id)).status).toBe('APPROVED');

    // Cancelar de nuevo: 409 y ningún correo más
    await expect(manage.cancel(r.manageToken)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await settle();
    expect(paidCancelled).toHaveLength(1);
    expect(cancelledByBusiness).toHaveLength(0);
  });

  it('un dueño desde la agenda: al cliente le dice lo pagado y la política; a los dueños, nada', async () => {
    const r = await bookPaid('09:30');
    await agenda.updateStatus(ownerUserId, r.id, 'CANCELLED', 'Imprevisto');
    await until(() => cancelledByBusiness.length > 0);
    expect(cancelledByBusiness).toEqual([
      expect.objectContaining({
        reason: 'Imprevisto',
        paid: { amount: 6000, policy: 'Se devuelve avisando antes.' },
      }),
    ]);
    await settle();
    expect(paidCancelled).toHaveLength(0);
  });

  it('un profesional, una suya: avisa al cliente y a los dueños, diciendo quién la canceló', async () => {
    const r = await bookPaid('10:00');
    await prisma.booking.update({
      where: { id: r.id },
      data: { memberId: (await staff()).memberId },
    });
    await agenda.updateStatus(staffUserId!, r.id, 'CANCELLED');
    await until(
      () => paidCancelled.length > 0 && cancelledByBusiness.length > 0,
    );
    expect(paidCancelled).toEqual([
      expect.objectContaining({
        recipientName: 'Ana',
        memberName: 'Diego',
        cancelledBy: 'Diego',
        amount: 6000,
      }),
    ]);
    expect(cancelledByBusiness[0].paid).toEqual({
      amount: 6000,
      policy: 'Se devuelve avisando antes.',
    });
  });

  it('sin pagar (por pagar o confirmada sin pago) no avisa a los dueños ni habla de pago', async () => {
    const unpaid = await book('10:30');
    await manage.cancel(unpaid.manageToken);
    expect((await paymentOf(unpaid.id)).status).toBe('CANCELLED');

    const waived = await book('11:00');
    mp.down = true;
    await agenda.updateStatus(ownerUserId, waived.id, 'CONFIRMED');
    mp.down = false;
    await manage.cancel(waived.manageToken);
    expect((await paymentOf(waived.id)).status).toBe('WAIVED');

    const byOwner = await book('11:30');
    await agenda.updateStatus(ownerUserId, byOwner.id, 'CANCELLED');
    await until(() => cancelledByBusiness.length > 0);
    expect(cancelledByBusiness[0].paid).toBeUndefined();
    await settle();
    expect(paidCancelled).toHaveLength(0);
  });
});

// Firma como la de Mercado Pago: el data.id llega en mayúsculas y se firma en
// minúsculas
const signed = (dataId: string, secret = ENV.MP_WEBHOOK_SECRET) => {
  const ts = String(Math.floor(Date.now() / 1000));
  const requestId = `req-${n++}`;
  const v1 = createHmac('sha256', secret)
    .update(`id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`)
    .digest('hex');
  return { signature: `ts=${ts},v1=${v1}`, requestId, dataId };
};

// Un pago hecho: se paga en Mercado Pago y la reserva queda confirmada
async function bookPaid(time: string) {
  const r = await book(time);
  (await orderOf(r.id)).status = 'processed';
  expect((await manage.syncPayment(r.manageToken)).payment?.status).toBe(
    'APPROVED',
  );
  return r;
}

describe('devoluciones y contracargos', () => {
  it('una devolución parcial deja el pago y la reserva igual, con lo devuelto', async () => {
    const r = await bookPaid('15:30');
    const order = await orderOf(r.id);
    order.refunds = [2000];
    await charges.webhook('order', signed(order.id.toUpperCase()));
    expect(await paymentOf(r.id)).toMatchObject({
      status: 'APPROVED',
      refundedAmount: 2000,
    });
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    const listed = (await agenda.list(ownerUserId, date, date)).find(
      (b) => b.id === r.id,
    );
    expect(listed?.payment).toMatchObject({ refundedAmount: 2000 });
    expect((await manage.get(r.manageToken)).payment).toMatchObject({
      status: 'APPROVED',
      refundedAmount: 2000,
    });
  });

  it('devuelto entero queda REFUNDED y ya no se consulta', async () => {
    const r = await bookPaid('16:00');
    const order = await orderOf(r.id);
    order.refunds = [1000];
    await charges.webhook('order', signed(order.id));
    order.status = 'refunded';
    order.refunds = [1000, 5000];
    await charges.webhook('order', signed(order.id));
    expect(await paymentOf(r.id)).toMatchObject({
      status: 'REFUNDED',
      refundedAmount: 6000,
    });
    // Ya no consulta a Mercado Pago: aunque no responda, no pide que repitan
    mp.down = true;
    await expect(
      charges.webhook('order', signed(order.id)),
    ).resolves.toBeUndefined();
  });

  it('un contracargo queda CHARGED_BACK, sin correos', async () => {
    const r = await bookPaid('16:30');
    confirmed.length = 0;
    const order = await orderOf(r.id);
    order.status = 'charged_back';
    await charges.webhook('order', signed(order.id));
    expect((await paymentOf(r.id)).status).toBe('CHARGED_BACK');
    // Perdido: el dinero volvió al comprador
    order.chargeback = 'settled';
    await charges.webhook('order', signed(order.id));
    expect((await paymentOf(r.id)).status).toBe('CHARGED_BACK');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(confirmed).toHaveLength(0);
    expect(cancelledByBusiness).toHaveLength(0);
  });

  it('si el negocio gana el contracargo, el pago vuelve a quedar pagado', async () => {
    const r = await bookPaid('13:30');
    confirmed.length = 0;
    const order = await orderOf(r.id);
    order.status = 'charged_back';
    await charges.webhook('order', signed(order.id));
    expect((await paymentOf(r.id)).status).toBe('CHARGED_BACK');
    // Mientras se disputa se sigue consultando
    order.chargeback = 'reimbursed';
    await charges.webhook('order', signed(order.id));
    expect((await paymentOf(r.id)).status).toBe('APPROVED');
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(confirmed).toHaveLength(0);
  });

  it('un contracargo que ya llega resuelto a favor del negocio no cambia el pago', async () => {
    const r = await bookPaid('14:30');
    const order = await orderOf(r.id);
    order.status = 'charged_back';
    order.chargeback = 'reimbursed';
    await charges.webhook('order', signed(order.id));
    expect((await paymentOf(r.id)).status).toBe('APPROVED');
  });

  it('una order de otro monto no cambia el pago', async () => {
    const r = await bookPaid('17:00');
    const order = await orderOf(r.id);
    order.amount = 1;
    order.status = 'refunded';
    await charges.webhook('order', signed(order.id));
    expect((await paymentOf(r.id)).status).toBe('APPROVED');
  });
});

describe('desconectar la cuenta', () => {
  const account = () =>
    prisma.paymentAccount.findUnique({ where: { businessId } });
  const percent = async () =>
    (await prisma.business.findUniqueOrThrow({ where: { id: businessId } }))
      .depositPercent;

  it('anula las orders por pagar antes de borrar los tokens y libera la hora', async () => {
    const open = await book('10:00');
    // Una ya pagada no se toca
    const paidBooking = await book('11:00');
    (await orderOf(paidBooking.id)).status = 'processed';
    await charges.sync((await paymentOf(paidBooking.id)).id);
    await until(() => confirmed.length === 1);
    confirmed.length = 0;

    await payments.disconnect(ownerUserId);

    // Ya no se puede pagar: sin token, un pago después no se sabría
    expect((await orderOf(open.id)).status).toBe('canceled');
    expect((await paymentOf(open.id)).status).toBe('EXPIRED');
    expect((await bookingOf(open.id)).status).toBe('CANCELLED');
    expect(await free('10:00')).toBe(true);
    expect((await paymentOf(paidBooking.id)).status).toBe('APPROVED');
    expect((await bookingOf(paidBooking.id)).status).toBe('CONFIRMED');
    expect(await account()).toBeNull();
    expect(await percent()).toBeNull();
    expect(confirmed).toHaveLength(0);
  });

  it('si justo se pagó, la confirma y avisa una vez', async () => {
    const r = await book('10:00');
    mp.onCancel = (o) => {
      o.status = 'processed';
    };

    await payments.disconnect(ownerUserId);

    expect((await paymentOf(r.id)).status).toBe('APPROVED');
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    await until(() => confirmed.length === 1);
    expect(confirmed).toHaveLength(1);
    expect(await account()).toBeNull();
  });

  it('si Mercado Pago no responde, no desconecta (503) y el cobro queda apagado', async () => {
    const r = await book('10:00');
    mp.down = true;
    await expect(payments.disconnect(ownerUserId)).rejects.toThrow(
      ServiceUnavailableException,
    );
    // Los tokens siguen, para anularla al intentarlo de nuevo
    expect(await account()).not.toBeNull();
    expect(await percent()).toBeNull();
    expect((await paymentOf(r.id)).status).toBe('PENDING');

    mp.down = false;
    await payments.disconnect(ownerUserId);
    expect((await orderOf(r.id)).status).toBe('canceled');
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');
    expect(await account()).toBeNull();
  });

  it('si Mercado Pago ya rechaza el token, desconecta igual', async () => {
    const r = await book('10:00');
    mp.unauthorized = true;
    await payments.disconnect(ownerUserId);
    expect(await account()).toBeNull();
    // No hubo cómo anularla: queda por pagar hasta que venza
    expect((await paymentOf(r.id)).status).toBe('PENDING');
    // El aviso del rechazo sale sin esperar: que no se cuele en otra prueba
    await until(() => disconnected.length === 1);
  });
});

describe('Mercado Pago rechaza el token con reservas por pagar', () => {
  // Las de pruebas anteriores quedan fuera de la ventana de la order
  beforeEach(() =>
    prisma.payment.updateMany({
      where: { businessId },
      data: { createdAt: new Date(Date.now() - 60 * 60_000) },
    }),
  );
  const emailOf = async (bookingId: string) =>
    (
      await prisma.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: { customer: true },
      })
    ).customer.email;
  const reject = async (bookingId: string) => {
    mp.unauthorized = true;
    await charges.sync((await paymentOf(bookingId)).id);
    // El aviso a los dueños sale sin esperar
    await until(() => disconnected.length === 1);
    const account = await prisma.paymentAccount.findUniqueOrThrow({
      where: { businessId },
    });
    expect(account.disconnectedAt).not.toBeNull();
    return account.disconnectedAt!;
  };
  // Creada antes de la ventana: su order ya no se podía pagar
  const makeOld = (bookingId: string) =>
    prisma.payment.update({
      where: { bookingId },
      data: { createdAt: new Date(Date.now() - 20 * 60_000) },
    });

  it('avisa a los dueños las reservas que se estaban pagando, con los datos del cliente', async () => {
    const open = await book('10:00');
    const old = await book('11:00');
    await makeOld(old.id);
    await reject(open.id);
    await until(() => disconnected.length === 1);

    expect(disconnected).toHaveLength(1);
    expect(disconnected[0].unpaid).toEqual([
      expect.objectContaining({
        amount: 6000,
        serviceName: 'Corte + Lavado',
        memberName: 'Ana',
        customerName: 'Clienta Pérez',
        customerEmail: await emailOf(open.id),
        timezone: tz,
      }),
    ]);
  });

  it('al reconectar la misma cuenta, revisa las orders que se podían pagar', async () => {
    const expired = await book('10:00');
    const cancelled = await book('11:00');
    const old = await book('12:00');
    await makeOld(old.id);
    const since = await reject(expired.id);
    // Sin token: la hora se libera al vencer, y cancelar no anula la order
    await charges.expire((await paymentOf(expired.id)).id);
    await charges.expire((await paymentOf(old.id)).id);
    await charges.release(cancelled.id);
    await prisma.booking.update({
      where: { id: cancelled.id },
      data: { status: 'CANCELLED' },
    });
    expect((await paymentOf(expired.id)).status).toBe('EXPIRED');
    expect((await paymentOf(cancelled.id)).status).toBe('CANCELLED');

    // Mientras tanto, las tres se pagaron
    for (const b of [expired, cancelled, old]) {
      (await orderOf(b.id)).status = 'processed';
    }
    mp.unauthorized = false;
    await connect();
    await charges.recheckSince(businessId, since);

    // La que venció recupera su hora y avisa como siempre
    expect((await paymentOf(expired.id)).status).toBe('APPROVED');
    expect((await bookingOf(expired.id)).status).toBe('CONFIRMED');
    await until(() => confirmed.length === 1);
    expect(confirmed.map((c) => c.to)).toEqual([await emailOf(expired.id)]);
    // La cancelada queda sin reserva, con el aviso a los dueños
    expect((await paymentOf(cancelled.id)).status).toBe('UNMATCHED');
    await until(() => unmatched.owner.length === 1);
    expect(unmatched.owner.map((u) => u.customerEmail)).toEqual([
      await emailOf(cancelled.id),
    ]);
    // La de antes de la ventana no se consulta
    expect((await paymentOf(old.id)).status).toBe('EXPIRED');
  });
});

describe('pagos sin reserva en la agenda', () => {
  // Pagó una reserva que ya se había cancelado: queda UNMATCHED
  async function unmatchedPayment(time: string) {
    const r = await book(time);
    await manage.cancel(r.manageToken);
    (await orderOf(r.id)).status = 'processed';
    expect((await manage.syncPayment(r.manageToken)).payment?.status).toBe(
      'UNMATCHED',
    );
    return r;
  }

  it('el dueño ve los pagos sin reserva hasta marcarlos como resueltos', async () => {
    const r = await unmatchedPayment('09:00');
    const { id: paymentId } = await paymentOf(r.id);
    const listed = await agenda.unmatched(ownerUserId);
    expect(listed).toContainEqual(
      expect.objectContaining({
        id: paymentId,
        amount: 6000,
        refundedAmount: 0,
        member: { displayName: 'Ana' },
        customer: expect.objectContaining({ name: 'Clienta Pérez' }),
        services: ['Corte', 'Lavado'],
      }),
    );

    expect(await agenda.resolveUnmatched(ownerUserId, paymentId)).toEqual({
      id: paymentId,
      resolved: true,
    });
    expect((await paymentOf(r.id)).resolvedAt).toBeInstanceOf(Date);
    expect(
      (await agenda.unmatched(ownerUserId)).map((p) => p.id),
    ).not.toContain(paymentId);
    // Marcarlo de nuevo no falla
    await agenda.resolveUnmatched(ownerUserId, paymentId);
  });

  // Los pagos sin pedido se suman en la 4a-3 (docs/plan-cobro-pedidos.md):
  // hasta entonces la lista es solo de reservas y no falla con uno de pedido
  it('todavía no lista un pago sin pedido', async () => {
    const customer = await prisma.customer.create({
      data: { name: 'Pide', email: `pide-${run}@test.local`, businessId },
    });
    const order = await prisma.order.create({
      data: {
        status: 'CANCELLED',
        businessId,
        customerId: customer.id,
        payment: {
          create: {
            status: 'UNMATCHED',
            amount: 5000,
            total: 5000,
            policyText: 'Sin devolución',
            expiresAt: new Date(),
            paidAt: new Date(),
            businessId,
          },
        },
      },
      include: { payment: true },
    });
    expect(
      (await agenda.unmatched(ownerUserId)).map((p) => p.id),
    ).not.toContain(order.payment!.id);
    await prisma.order.delete({ where: { id: order.id } });
    await prisma.customer.delete({ where: { id: customer.id } });
  });

  it('devuelto desde Mercado Pago deja de aparecer solo', async () => {
    const r = await unmatchedPayment('09:30');
    const order = await orderOf(r.id);
    order.status = 'refunded';
    order.refunds = [6000];
    await charges.webhook('order', signed(order.id));
    expect((await paymentOf(r.id)).status).toBe('REFUNDED');
    expect(
      (await agenda.unmatched(ownerUserId)).map((p) => p.id),
    ).not.toContain((await paymentOf(r.id)).id);
  });

  it('un profesional no los ve ni los resuelve (403); un pago que no es sin reserva, 404', async () => {
    const { userId } = await staff();
    const r = await unmatchedPayment('10:00');
    const { id: paymentId } = await paymentOf(r.id);
    await expect(agenda.unmatched(userId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      agenda.resolveUnmatched(userId, paymentId),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect((await paymentOf(r.id)).resolvedAt).toBeNull();

    const paid = await bookPaid('10:30');
    await expect(
      agenda.resolveUnmatched(ownerUserId, (await paymentOf(paid.id)).id),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      agenda.resolveUnmatched(ownerUserId, 'no-existe'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('avisos al mismo tiempo', () => {
  // Mercado Pago puede repetir el aviso justo cuando el cliente vuelve a /pago
  // o cuando vence la hora: cada camino consulta la order por su cuenta, y la
  // reserva se confirma (o queda sin reserva) y avisa una sola vez
  const settle = () => new Promise((r) => setTimeout(r, 100));
  const notice = async (bookingId: string) =>
    charges.webhook('order', signed((await orderOf(bookingId)).id));

  it('el aviso repetido y la vuelta del cliente confirman y avisan una vez', async () => {
    const r = await book('10:00');
    (await orderOf(r.id)).status = 'processed';
    await Promise.all([
      notice(r.id),
      notice(r.id),
      manage.syncPayment(r.manageToken),
      charges.sync((await paymentOf(r.id)).id),
    ]);
    expect((await paymentOf(r.id)).status).toBe('APPROVED');
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    await until(() => confirmed.length > 0);
    await settle();
    expect(confirmed).toHaveLength(1);
  });

  it('el aviso justo al vencer la hora: confirma una vez, sin liberarla', async () => {
    const r = await book('10:00');
    (await orderOf(r.id)).status = 'processed';
    await Promise.all([
      charges.expire((await paymentOf(r.id)).id),
      notice(r.id),
    ]);
    expect((await paymentOf(r.id)).status).toBe('APPROVED');
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    expect(await free('10:00')).toBe(false);
    await until(() => confirmed.length > 0);
    await settle();
    expect(confirmed).toHaveLength(1);
  });

  it('pagada después de vencer, con la hora libre: la recupera una vez', async () => {
    const r = await book('10:00');
    await charges.expire((await paymentOf(r.id)).id);
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');
    (await orderOf(r.id)).status = 'processed';
    await Promise.all([
      notice(r.id),
      notice(r.id),
      manage.syncPayment(r.manageToken),
    ]);
    expect((await paymentOf(r.id)).status).toBe('APPROVED');
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    await until(() => confirmed.length > 0);
    await settle();
    expect(confirmed).toHaveLength(1);
  });

  it('pagada después de vencer, con la hora tomada: queda sin reserva y avisa una vez', async () => {
    const r = await book('10:00');
    await charges.expire((await paymentOf(r.id)).id);
    const other = await book('10:00');
    expect(other.status).toBe('PENDING');
    (await orderOf(r.id)).status = 'processed';
    await Promise.all([
      notice(r.id),
      notice(r.id),
      manage.syncPayment(r.manageToken),
    ]);
    expect((await paymentOf(r.id)).status).toBe('UNMATCHED');
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');
    await until(() => unmatched.owner.length > 0);
    await settle();
    expect(unmatched.owner).toHaveLength(1);
    expect(unmatched.customer).toHaveLength(1);
    expect(confirmed).toHaveLength(0);
  });
});

describe('aviso de Mercado Pago (webhook)', () => {
  it('confirma la reserva consultando la order, una sola vez', async () => {
    const r = await book('14:00');
    const order = await orderOf(r.id);
    order.status = 'processed';
    await charges.webhook('order', signed(order.id.toUpperCase()));
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    expect((await paymentOf(r.id)).status).toBe('APPROVED');
    expect(confirmed).toHaveLength(1);
    // Mercado Pago repite el aviso: no vuelve a avisar
    await charges.webhook('order', signed(order.id));
    expect(confirmed).toHaveLength(1);
  });

  it('lo que dice el aviso no cuenta: una order sin pagar sigue por pagar', async () => {
    const r = await book('14:30');
    await charges.webhook('order', signed((await orderOf(r.id)).id));
    expect((await bookingOf(r.id)).status).toBe('PENDING');
  });

  it('rechaza una firma que no coincide (401) y no consulta nada', async () => {
    const r = await book('15:00');
    const order = await orderOf(r.id);
    order.status = 'processed';
    await expect(
      charges.webhook('order', signed(order.id, 'otra-clave')),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      charges.webhook('order', { ...signed(order.id), dataId: 'ORD-OTRA' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect((await bookingOf(r.id)).status).toBe('PENDING');
  });

  it('sin la clave secreta responde 503, así Mercado Pago reintenta', async () => {
    const { MP_WEBHOOK_SECRET: _, ...noSecret } = ENV;
    const unset = new ChargesService(
      db,
      payments,
      notifications,
      config(noSecret),
    );
    await expect(
      unset.webhook('order', signed('ORD-X')),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('otro tipo de aviso o una order que no es nuestra: 200 sin hacer nada', async () => {
    const r = await book('15:30');
    const order = await orderOf(r.id);
    order.status = 'processed';
    await expect(
      charges.webhook('payment', signed(order.id)),
    ).resolves.toBeUndefined();
    expect((await bookingOf(r.id)).status).toBe('PENDING');
    await expect(
      charges.webhook('order', signed('ORD-DE-OTRA-APP')),
    ).resolves.toBeUndefined();
  });

  it('si Mercado Pago no responde al consultar, 503 para que avise de nuevo', async () => {
    const r = await book('16:00');
    const order = await orderOf(r.id);
    order.status = 'processed';
    mp.down = true;
    await expect(
      charges.webhook('order', signed(order.id)),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect((await bookingOf(r.id)).status).toBe('PENDING');
    mp.down = false;
    await charges.webhook('order', signed(order.id));
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
  });
});

describe('cuando Mercado Pago falla', () => {
  // rejectAccount corre sin esperar y termina con el correo a los dueños: se
  // espera para que no siga durante la prueba siguiente
  const disconnectedAfterReject = async () => {
    await until(() => disconnected.length === 1);
    expect(disconnected).toHaveLength(1);
    const account = await prisma.paymentAccount.findUniqueOrThrow({
      where: { businessId },
    });
    expect(account.disconnectedAt).not.toBeNull();
    expect(account.accessToken).toBeNull();
  };

  it('el cliente vuelve y Mercado Pago no responde: sigue por pagar, sin error', async () => {
    const r = await book('09:00');
    (await orderOf(r.id)).status = 'processed';
    mp.down = true;
    const view = await manage.syncPayment(r.manageToken);
    expect(view.status).toBe('PENDING');
    expect(view.payment?.status).toBe('PENDING');
    expect(confirmed).toHaveLength(0);
    // Al volver a responder, la confirma como siempre
    mp.down = false;
    expect((await manage.syncPayment(r.manageToken)).status).toBe('CONFIRMED');
  });

  it('el cliente cancela y no se puede anular la order: la reserva se cancela igual', async () => {
    const r = await book('09:30');
    mp.down = true;
    await manage.cancel(r.manageToken);
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');
    expect((await paymentOf(r.id)).status).toBe('CANCELLED');
    expect(await free('09:30')).toBe(true);
    // La order sigue abierta (vence sola): si se paga, queda sin reserva
    mp.down = false;
    expect((await orderOf(r.id)).status).toBe('created');
    (await orderOf(r.id)).status = 'processed';
    expect((await manage.syncPayment(r.manageToken)).payment?.status).toBe(
      'UNMATCHED',
    );
    await until(() => unmatched.owner.length > 0);
  });

  it('el cliente cancela y Mercado Pago rechaza el token: se cancela y la cuenta queda por reconectar', async () => {
    const r = await book('10:00');
    mp.unauthorized = true;
    await manage.cancel(r.manageToken);
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');
    expect((await paymentOf(r.id)).status).toBe('CANCELLED');
    await disconnectedAfterReject();
  });

  it('confirmar sin pago con el token rechazado: se confirma y la cuenta queda por reconectar', async () => {
    const r = await book('10:30');
    mp.unauthorized = true;
    await agenda.updateStatus(ownerUserId, r.id, 'CONFIRMED');
    expect((await paymentOf(r.id)).status).toBe('WAIVED');
    expect((await bookingOf(r.id)).status).toBe('CONFIRMED');
    await disconnectedAfterReject();
    await until(() => confirmed.length > 0);
    expect(confirmed).toHaveLength(1);
  });

  it('al vencer con el token rechazado: libera la hora sin reintentar y la cuenta queda por reconectar', async () => {
    const r = await book('11:00');
    mp.unauthorized = true;
    await charges.expire((await paymentOf(r.id)).id);
    expect((await paymentOf(r.id)).status).toBe('EXPIRED');
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');
    expect(await free('11:00')).toBe(true);
    await disconnectedAfterReject();
  });

  it('al vencer, una order que Mercado Pago ya dio por vencida no se cancela: se libera la hora', async () => {
    const r = await book('11:30');
    const order = await orderOf(r.id);
    order.status = 'expired';
    mp.onCancel = () => {
      throw new Error('no debería cancelar una order vencida');
    };
    await charges.expire((await paymentOf(r.id)).id);
    expect(order.status).toBe('expired');
    expect((await paymentOf(r.id)).status).toBe('EXPIRED');
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');
  });

  it('si Mercado Pago no deja cancelar una order que no está pagada, reintenta y después libera la hora', async () => {
    const r = await book('12:00');
    const { id } = await paymentOf(r.id);
    // El cliente está en medio del pago (por ejemplo, validando con su banco)
    mp.onCancel = (o) => {
      o.status = 'action_required';
    };
    await charges.expire(id);
    expect((await paymentOf(r.id)).status).toBe('PENDING');
    expect((await bookingOf(r.id)).status).toBe('PENDING');
    await charges.expire(id, 3);
    expect((await paymentOf(r.id)).status).toBe('EXPIRED');
    expect((await bookingOf(r.id)).status).toBe('CANCELLED');
  });
});
