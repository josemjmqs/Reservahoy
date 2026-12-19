import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'crypto';
import { AvailabilityService } from '../availability/availability.service';
import { ChargesService, HOLD_MS } from '../bookings/charges.service';
import { deleteBusiness } from '../business/business-deletion';
import { CustomersService } from '../customers/customers.service';
import { BusinessExportService } from '../export/business-export.service';
import type {
  NotificationsService,
  PaymentAccountDisconnectedEmailData,
  UnmatchedOrderPaymentCustomerEmailData,
  UnmatchedOrderPaymentOwnerEmailData,
} from '../notifications/notifications.service';
import { PaymentsService } from '../payments/payments.service';
import { fakeMercadoPago } from '../payments/testing';
import { encryptToken } from '../payments/token-cipher';
import type { PrismaService } from '../prisma/prisma.service';
import type { StorageService } from '../storage/storage.service';
import { OrdersService } from './orders.service';
import {
  ORDERS_PER_EMAIL_PER_HOUR,
  PublicOrdersService,
} from './public-orders.service';
import { recordedOrderNotices } from './testing';

// El cobro de un pedido de productos contra PostgreSQL, con Mercado Pago
// simulado (docs/plan-cobro-pedidos.md). La mayoría crea el pedido por pagar
// con Prisma y su order con ChargesService.start (pendingOrder); "pedir en un
// negocio que cobra" pasa por PublicOrdersService.create (4e)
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
const config = { get: (k: string) => ENV[k] } as unknown as ConfigService;
// Los correos se anotan; salen sin esperar (until)
const sent: { kind: string; data: unknown }[] = [];
const record =
  (kind: string) =>
  (data: unknown): Promise<void> => {
    sent.push({ kind, data });
    return Promise.resolve();
  };
const notifications = {
  paymentAccountDisconnected: record('paymentAccountDisconnected'),
  unmatchedOrderPaymentForCustomer: record('unmatchedOrderPaymentForCustomer'),
  unmatchedOrderPaymentForOwner: record('unmatchedOrderPaymentForOwner'),
} as unknown as NotificationsService;
const ofKind = <T>(kind: string) =>
  sent.filter((s) => s.kind === kind).map((s) => s.data as T);
async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) {
    await new Promise((r) => setTimeout(r, 20));
  }
}

const run = Date.now().toString(36);
const SELLER = `order-charges-${run}`;
const { mp, http } = fakeMercadoPago(run, SELLER);
const payments = new PaymentsService(db, notifications, config);
payments.http = http;
const charges = new ChargesService(db, payments, notifications, config);
const { notices, calls } = recordedOrderNotices();
const storage = { urlFor: () => null } as unknown as StorageService;
// Registra el aviso del pedido pagado en ChargesService
const publicOrders = new PublicOrdersService(
  db,
  new AvailabilityService(db, storage),
  notices,
  charges,
);
const panelOrders = new OrdersService(db, notices);
const exports = new BusinessExportService(db);
const customers = new CustomersService(db);

let businessId: string;
let ownerUserId: string;
let productId: string;
let n = 0;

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

// Un pedido por pagar, como lo deja PublicOrdersService.create:
// 2 × $5.000 con abono del 30%
async function pendingOrder(email = `order-charge-${n++}-${run}@test.local`) {
  const customer = await prisma.customer.upsert({
    where: { businessId_email: { businessId, email } },
    update: {},
    create: { businessId, email, name: 'Clienta Pérez', phone: '+56911112222' },
  });
  const order = await prisma.order.create({
    data: {
      businessId,
      customerId: customer.id,
      status: 'PENDING',
      items: {
        create: { productId, position: 0, quantity: 2, unitPrice: 5000 },
      },
    },
  });
  const payment = await prisma.payment.create({
    data: {
      businessId,
      productOrderId: order.id,
      amount: 3000,
      total: 10000,
      policyText: 'Se devuelve si no se preparó.',
      expiresAt: new Date(Date.now() + HOLD_MS),
    },
  });
  const checkoutUrl = await charges.start(payment.id);
  return { order, payment, checkoutUrl, customer };
}
const orderRow = (id: string) =>
  prisma.order.findUniqueOrThrow({ where: { id } });
const paymentRow = (id: string) =>
  prisma.payment.findUniqueOrThrow({ where: { id } });
const mpOrder = async (paymentId: string) =>
  mp.orders.get((await paymentRow(paymentId)).orderId!)!;
const pay = async (paymentId: string) => {
  (await mpOrder(paymentId)).status = 'processed';
};
const announced = () => calls.filter(([kind]) => kind === 'received');

beforeAll(async () => {
  businessId = (
    await prisma.business.create({
      data: { name: 'Almacén Luna', slug: `int-order-charge-${run}` },
    })
  ).id;
  ownerUserId = (
    await prisma.user.create({
      data: {
        email: `order-charge-owner-${run}@test.local`,
        name: 'Dueña',
        password: 'x',
        emailVerifiedAt: new Date(),
      },
    })
  ).id;
  await prisma.member.create({
    data: {
      role: 'OWNER',
      displayName: 'Ana',
      businessId,
      userId: ownerUserId,
    },
  });
  productId = (
    await prisma.product.create({
      data: { businessId, name: 'Pan amasado', price: 5000 },
    })
  ).id;
});

beforeEach(async () => {
  calls.length = 0;
  sent.length = 0;
  mp.created.length = 0;
  mp.down = false;
  mp.unauthorized = false;
  mp.onCancel = null;
  await connect();
  await prisma.business.update({
    where: { id: businessId },
    data: {
      depositPercent: 30,
      paymentPolicy: 'Se devuelve si no se preparó.',
    },
  });
});

afterAll(async () => {
  charges.onModuleDestroy();
  await deleteBusiness(prisma, businessId);
  await prisma.user.deleteMany({ where: { id: ownerUserId } });
  await prisma.$disconnect();
});

describe('cobrar un pedido', () => {
  it('a Mercado Pago van solo el monto y "Pedido en {negocio}"', async () => {
    const { payment, order, checkoutUrl } = await pendingOrder();
    expect(checkoutUrl).toMatch(/^https:\/\/mp\.test\/checkout\//);
    expect(mp.created.at(-1)).toMatchObject({
      total_amount: '3000',
      external_reference: payment.id,
      items: [{ title: 'Pedido en Almacén Luna', unit_price: '3000' }],
    });
    const sent = JSON.stringify(mp.created.at(-1));
    expect(sent).not.toContain('Pérez');
    expect(sent).not.toContain('@test.local');
    expect(sent).not.toContain('Pan amasado');
    expect(sent).not.toContain(order.manageToken);
  });

  it('al pagar queda recibido y avisa como pedido nuevo una sola vez', async () => {
    const { payment, order } = await pendingOrder();
    expect(await charges.sync(payment.id)).toBe('PENDING');
    expect(announced()).toHaveLength(0);

    await pay(payment.id);
    expect(await charges.sync(payment.id)).toBe('APPROVED');
    // El aviso de Mercado Pago repetido no vuelve a avisar
    expect(await charges.sync(payment.id)).toBe('APPROVED');
    expect((await orderRow(order.id)).status).toBe('NEW');
    expect(announced()).toEqual([['received', order.id]]);
    expect((await paymentRow(payment.id)).paidAt).not.toBeNull();
  });

  it('si Mercado Pago no responde al crear la order, el pedido se cancela (503)', async () => {
    mp.down = true;
    await expect(pendingOrder()).rejects.toThrow(ServiceUnavailableException);
    const order = await prisma.order.findFirstOrThrow({
      where: { businessId },
      orderBy: { createdAt: 'desc' },
      include: { payment: true },
    });
    expect(order.status).toBe('CANCELLED');
    expect(order.closedAt).not.toBeNull();
    expect(order.payment?.status).toBe('EXPIRED');
    expect(calls).toHaveLength(0);
  });
});

// Pedir desde la página pública en un negocio que cobra (4e):
// PublicOrdersService.create con el cobro encendido (ORDERS_CHARGED)
describe('pedir en un negocio que cobra', () => {
  const dto = (email: string, quantity = 2) => ({
    products: [{ productId, quantity }],
    name: 'Clienta Pérez',
    email,
  });
  const mail = (k: string) => `pedir-${k}-${run}@test.local`;

  it('nace por pagar, con el abono y la página de pago; avisa recién al pagar', async () => {
    const created = await publicOrders.create(
      `int-order-charge-${run}`,
      dto(mail('paga')),
    );
    expect(created.status).toBe('PENDING');
    expect(created).toMatchObject({
      total: 10000,
      payment: { amount: 3000, total: 10000 },
    });
    expect(created.payment!.checkoutUrl).toMatch(
      /^https:\/\/mp\.test\/checkout\//,
    );
    const payment = await prisma.payment.findUniqueOrThrow({
      where: { productOrderId: created.id },
    });
    expect(payment).toMatchObject({
      status: 'PENDING',
      amount: 3000,
      total: 10000,
      policyText: 'Se devuelve si no se preparó.',
    });
    expect(mp.created.at(-1)).toMatchObject({
      items: [{ title: 'Pedido en Almacén Luna', unit_price: '3000' }],
    });
    // El negocio no se entera hasta que se paga
    expect(calls).toEqual([]);

    await pay(payment.id);
    await publicOrders.syncPayment(created.manageToken);
    expect((await orderRow(created.id)).status).toBe('NEW');
    expect(announced()).toEqual([['received', created.id]]);
  });

  it('pedir de nuevo suelta el pedido anterior por pagar', async () => {
    const email = mail('de-nuevo');
    const first = await publicOrders.create(
      `int-order-charge-${run}`,
      dto(email),
    );
    const second = await publicOrders.create(
      `int-order-charge-${run}`,
      dto(email, 1),
    );
    expect((await orderRow(first.id)).status).toBe('CANCELLED');
    expect((await orderRow(second.id)).status).toBe('PENDING');
    expect(calls).toEqual([]);
  });

  it(`los que no se pagaron no cuentan para los ${ORDERS_PER_EMAIL_PER_HOUR} por hora: puede reintentar`, async () => {
    const email = mail('reintenta');
    const slug = `int-order-charge-${run}`;
    // Vuelve sin pagar varias veces: cada uno suelta el anterior
    for (let i = 0; i < ORDERS_PER_EMAIL_PER_HOUR; i++) {
      await publicOrders.create(slug, dto(email));
    }
    // Y una vez Mercado Pago no responde (503)
    mp.down = true;
    await expect(publicOrders.create(slug, dto(email))).rejects.toThrow(
      ServiceUnavailableException,
    );
    mp.down = false;

    const again = await publicOrders.create(slug, dto(email));
    expect(again.status).toBe('PENDING');
    expect(
      await prisma.order.count({ where: { businessId, customer: { email } } }),
    ).toBe(ORDERS_PER_EMAIL_PER_HOUR + 2);
  });

  it(`uno pagado sí cuenta para los ${ORDERS_PER_EMAIL_PER_HOUR} por hora`, async () => {
    const email = mail('pagados');
    const slug = `int-order-charge-${run}`;
    for (let i = 0; i < ORDERS_PER_EMAIL_PER_HOUR; i++) {
      const created = await publicOrders.create(slug, dto(email));
      const payment = await prisma.payment.findUniqueOrThrow({
        where: { productOrderId: created.id },
      });
      await pay(payment.id);
      await publicOrders.syncPayment(created.manageToken);
    }
    await expect(publicOrders.create(slug, dto(email))).rejects.toMatchObject({
      status: 429,
    });
  });

  it('si Mercado Pago no responde, responde 503 y el pedido queda cancelado, sin avisos', async () => {
    mp.down = true;
    const email = mail('caido');
    await expect(
      publicOrders.create(`int-order-charge-${run}`, dto(email)),
    ).rejects.toThrow(ServiceUnavailableException);
    const order = await prisma.order.findFirstOrThrow({
      where: { businessId, customer: { email } },
    });
    expect(order.status).toBe('CANCELLED');
    expect(calls).toEqual([]);
  });

  it('un pedido de menos de $1.000 se paga al retirar, como siempre', async () => {
    const cheap = await prisma.product.create({
      data: { businessId, name: 'Chicle', price: 500 },
    });
    const created = await publicOrders.create(`int-order-charge-${run}`, {
      products: [{ productId: cheap.id, quantity: 1 }],
      name: 'Clienta Pérez',
      email: mail('barato'),
    });
    expect(created.status).toBe('NEW');
    expect(created).not.toHaveProperty('payment');
    expect(
      await prisma.payment.count({ where: { productOrderId: created.id } }),
    ).toBe(0);
    await until(() => announced().length > 0);
    expect(announced()).toEqual([['received', created.id]]);
  });

  it('sin cobro (sin porcentaje), se paga al retirar', async () => {
    await prisma.business.update({
      where: { id: businessId },
      data: { depositPercent: null },
    });
    const created = await publicOrders.create(
      `int-order-charge-${run}`,
      dto(mail('sin-cobro')),
    );
    expect(created.status).toBe('NEW');
    expect(created).not.toHaveProperty('payment');
  });
});

describe('el enlace del pedido', () => {
  it('por pagar: el pago con la dirección para pagar, sin su id', async () => {
    const { order, checkoutUrl } = await pendingOrder();
    const view = await publicOrders.get(order.manageToken);
    expect(view.status).toBe('PENDING');
    expect(view.payment).toEqual({
      status: 'PENDING',
      amount: 3000,
      total: 10000,
      policyText: 'Se devuelve si no se preparó.',
      checkoutUrl,
      expiresAt: expect.any(Date) as Date,
      paidAt: null,
      refundedAmount: 0,
    });
    expect(view).not.toHaveProperty('paymentId');
  });

  it('"Ya pagué, revisar" lo revisa en Mercado Pago: queda recibido y avisa una vez', async () => {
    const { order, payment } = await pendingOrder();
    // Sin pagar todavía: sigue por pagar
    expect((await publicOrders.syncPayment(order.manageToken)).status).toBe(
      'PENDING',
    );
    await pay(payment.id);
    const view = await publicOrders.syncPayment(order.manageToken);
    expect(view.status).toBe('NEW');
    expect(view.payment).toMatchObject({
      status: 'APPROVED',
      checkoutUrl: null,
      paidAt: expect.any(Date) as Date,
    });
    expect(view).not.toHaveProperty('paymentId');
    await publicOrders.syncPayment(order.manageToken);
    expect(announced()).toEqual([['received', order.id]]);
  });

  it('un pedido sin cobro se revisa sin llamar a Mercado Pago', async () => {
    const customer = await prisma.customer.create({
      data: { businessId, email: `sin-cobro-${run}@test.local`, name: 'Luis' },
    });
    const order = await prisma.order.create({
      data: {
        businessId,
        customerId: customer.id,
        items: {
          create: { productId, position: 0, quantity: 1, unitPrice: 5000 },
        },
      },
    });
    mp.down = true;
    const view = await publicOrders.syncPayment(order.manageToken);
    expect(view).toMatchObject({ status: 'NEW', payment: null });
  });

  it('un enlace que no existe responde 404', async () => {
    await expect(publicOrders.syncPayment('no-existe')).rejects.toThrow(
      'Pedido no encontrado',
    );
  });
});

describe('vencimiento', () => {
  it('sin pagar: cancela la order y el pedido, sin avisos', async () => {
    const { payment, order } = await pendingOrder();
    await charges.expire(payment.id);
    expect((await mpOrder(payment.id)).status).toBe('canceled');
    expect((await paymentRow(payment.id)).status).toBe('EXPIRED');
    const row = await orderRow(order.id);
    expect(row.status).toBe('CANCELLED');
    expect(row.closedAt).not.toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('si se pagó a último minuto, queda recibido en vez de cancelarse', async () => {
    const { payment, order } = await pendingOrder();
    await pay(payment.id);
    await charges.expire(payment.id);
    expect((await paymentRow(payment.id)).status).toBe('APPROVED');
    expect((await orderRow(order.id)).status).toBe('NEW');
    expect(announced()).toEqual([['received', order.id]]);
  });

  it('un pago que llega después de vencer recupera el pedido y avisa una vez', async () => {
    const { payment, order } = await pendingOrder();
    await charges.expire(payment.id);
    // Mercado Pago acreditó un pago hecho justo antes de anular la order
    (await mpOrder(payment.id)).status = 'processed';
    expect(await charges.sync(payment.id)).toBe('APPROVED');
    expect(await charges.sync(payment.id)).toBe('APPROVED');
    const row = await orderRow(order.id);
    expect(row.status).toBe('NEW');
    expect(row.closedAt).toBeNull();
    expect(announced()).toEqual([['received', order.id]]);
  });

  it('al arrancar retoma los pedidos por pagar y vence los atrasados', async () => {
    const { payment, order } = await pendingOrder();
    await prisma.payment.update({
      where: { id: payment.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await charges.resume();
    for (let i = 0; i < 100; i++) {
      if ((await paymentRow(payment.id)).status !== 'PENDING') break;
      await new Promise((r) => setTimeout(r, 20));
    }
    expect((await paymentRow(payment.id)).status).toBe('EXPIRED');
    expect((await orderRow(order.id)).status).toBe('CANCELLED');
  });
});

describe('cancelar un pedido por pagar con el enlace', () => {
  it('primero la order, sin avisos; un pago que llegue después queda sin pedido', async () => {
    const { payment, order } = await pendingOrder();
    await expect(publicOrders.cancel(order.manageToken)).resolves.toEqual({
      status: 'CANCELLED',
    });
    expect((await mpOrder(payment.id)).status).toBe('canceled');
    expect((await paymentRow(payment.id)).status).toBe('CANCELLED');
    expect((await orderRow(order.id)).status).toBe('CANCELLED');
    expect(calls).toHaveLength(0);

    (await mpOrder(payment.id)).status = 'processed';
    expect(await charges.sync(payment.id)).toBe('UNMATCHED');
    // El aviso repetido no vuelve a avisar
    expect(await charges.sync(payment.id)).toBe('UNMATCHED');
    expect((await orderRow(order.id)).status).toBe('CANCELLED');
    expect(announced()).toHaveLength(0);

    // Al cliente y a los dueños, una vez, con los productos
    await until(() => sent.length === 2);
    const products = [{ name: 'Pan amasado', quantity: 2 }];
    const email = (
      await prisma.customer.findUniqueOrThrow({
        where: { id: order.customerId },
      })
    ).email;
    expect(
      ofKind<UnmatchedOrderPaymentCustomerEmailData>(
        'unmatchedOrderPaymentForCustomer',
      ),
    ).toEqual([
      {
        to: email,
        businessName: 'Almacén Luna',
        businessPhone: null,
        customerName: 'Clienta Pérez',
        products,
        amount: 3000,
      },
    ]);
    expect(
      ofKind<UnmatchedOrderPaymentOwnerEmailData>(
        'unmatchedOrderPaymentForOwner',
      ),
    ).toEqual([
      {
        to: `order-charge-owner-${run}@test.local`,
        recipientName: 'Ana',
        businessName: 'Almacén Luna',
        customerName: 'Clienta Pérez',
        customerEmail: email,
        customerPhone: '+56911112222',
        products,
        amount: 3000,
      },
    ]);
    expect(sent).toHaveLength(2);
  });

  it('si se paga justo al cancelar, queda pagado y se cancela como recibido', async () => {
    const { payment, order } = await pendingOrder();
    mp.onCancel = (o) => {
      o.status = 'processed';
    };
    await publicOrders.cancel(order.manageToken);
    expect((await paymentRow(payment.id)).status).toBe('APPROVED');
    expect((await orderRow(order.id)).status).toBe('CANCELLED');
    // Lo vio al pagarse: el aviso de nuevo y el de cancelado
    expect(calls).toEqual([
      ['received', order.id],
      ['cancelledByCustomer', order.manageToken],
    ]);
  });

  it('si Mercado Pago no responde, lo cancela igual (la order vence sola)', async () => {
    const { payment, order } = await pendingOrder();
    mp.down = true;
    await publicOrders.cancel(order.manageToken);
    expect((await paymentRow(payment.id)).status).toBe('CANCELLED');
    expect((await orderRow(order.id)).status).toBe('CANCELLED');
  });
});

describe('uno por pagar por cliente', () => {
  it('pedir de nuevo suelta el pedido anterior por pagar', async () => {
    const first = await pendingOrder();
    const email = first.customer.email;
    await charges.releaseCustomerPending(businessId, email, 'order');
    expect((await mpOrder(first.payment.id)).status).toBe('canceled');
    expect((await paymentRow(first.payment.id)).status).toBe('CANCELLED');
    expect((await orderRow(first.order.id)).status).toBe('CANCELLED');
  });

  it('soltar las reservas por pagar no toca un pedido', async () => {
    const { payment, order, customer } = await pendingOrder();
    await charges.releaseCustomerPending(businessId, customer.email);
    expect((await paymentRow(payment.id)).status).toBe('PENDING');
    expect((await orderRow(order.id)).status).toBe('PENDING');
    await charges.expire(payment.id);
  });
});

describe('la cuenta de Mercado Pago', () => {
  it('desconectar anula la order de un pedido por pagar y lo cancela', async () => {
    const { payment, order } = await pendingOrder();
    await payments.disconnect(ownerUserId);
    expect((await mpOrder(payment.id)).status).toBe('canceled');
    expect((await paymentRow(payment.id)).status).toBe('EXPIRED');
    expect((await orderRow(order.id)).status).toBe('CANCELLED');
  });

  it('al reconectar, un pago que llegó mientras no había token recupera el pedido', async () => {
    const { payment, order } = await pendingOrder();
    // Mercado Pago rechaza el token: el pedido vence sin poder revisarlo
    mp.unauthorized = true;
    await charges.sync(payment.id);
    const { disconnectedAt } = await prisma.paymentAccount.findUniqueOrThrow({
      where: { businessId },
    });
    expect(disconnectedAt).not.toBeNull();
    // El correo a los dueños nombra el pedido que se estaba pagando
    await until(() => sent.length === 1);
    const [notice] = ofKind<PaymentAccountDisconnectedEmailData>(
      'paymentAccountDisconnected',
    );
    expect(notice.unpaid).toEqual([]);
    expect(notice.unpaidOrders).toContainEqual({
      amount: 3000,
      products: [{ name: 'Pan amasado', quantity: 2 }],
      customerName: 'Clienta Pérez',
      customerEmail: (
        await prisma.customer.findUniqueOrThrow({
          where: { id: order.customerId },
        })
      ).email,
      customerPhone: '+56911112222',
    });
    await charges.expire(payment.id);
    expect((await orderRow(order.id)).status).toBe('CANCELLED');

    mp.unauthorized = false;
    (await mpOrder(payment.id)).status = 'processed';
    await connect();
    await charges.recheckSince(businessId, disconnectedAt!);
    expect((await paymentRow(payment.id)).status).toBe('APPROVED');
    expect((await orderRow(order.id)).status).toBe('NEW');
    expect(announced()).toEqual([['received', order.id]]);
  });
});

describe('devoluciones y contracargos', () => {
  it('devuelto entero queda REFUNDED y el pedido no cambia', async () => {
    const { payment, order } = await pendingOrder();
    await pay(payment.id);
    await charges.sync(payment.id);
    (await mpOrder(payment.id)).status = 'refunded';
    expect(await charges.sync(payment.id)).toBe('REFUNDED');
    expect((await paymentRow(payment.id)).refundedAmount).toBe(3000);
    expect((await orderRow(order.id)).status).toBe('NEW');
  });

  it('un contracargo queda CHARGED_BACK', async () => {
    const { payment } = await pendingOrder();
    await pay(payment.id);
    await charges.sync(payment.id);
    (await mpOrder(payment.id)).status = 'charged_back';
    expect(await charges.sync(payment.id)).toBe('CHARGED_BACK');
  });
});

describe('lo que no se pagó no está para el negocio', () => {
  it('ni en la lista de pedidos, ni en la de cancelados, ni en la planilla', async () => {
    const unpaid = await pendingOrder();
    const expired = await pendingOrder();
    await charges.expire(expired.payment.id);
    const paidCancelled = await pendingOrder();
    await pay(paidCancelled.payment.id);
    await charges.sync(paidCancelled.payment.id);
    await publicOrders.cancel(paidCancelled.order.manageToken);
    // Uno de antes del cobro, sin pago: se ve como siempre
    const plain = await prisma.order.create({
      data: {
        businessId,
        customerId: unpaid.customer.id,
        status: 'CANCELLED',
        closedAt: new Date(),
      },
    });

    const open = await panelOrders.list(ownerUserId);
    expect(open.map((o) => o.id)).not.toContain(unpaid.order.id);
    const cancelled = (await panelOrders.list(ownerUserId, 'CANCELLED')).map(
      (o) => o.id,
    );
    expect(cancelled).toContain(paidCancelled.order.id);
    expect(cancelled).toContain(plain.id);
    expect(cancelled).not.toContain(expired.order.id);
    expect(cancelled).not.toContain(unpaid.order.id);

    const { csv } = await exports.orders(ownerUserId);
    const rows = csv.trim().split('\n');
    // El pagado y cancelado y el de antes del cobro; los otros dos no
    const before = await prisma.order.count({
      where: {
        businessId,
        OR: [{ payment: null }, { payment: { paidAt: { not: null } } }],
      },
    });
    expect(rows).toHaveLength(before + 1);
    await charges.expire(unpaid.payment.id);
  });

  it('borrar a un cliente con un pedido por pagar responde 409', async () => {
    const { payment, customer } = await pendingOrder();
    await expect(customers.erase(ownerUserId, customer.id)).rejects.toThrow(
      new ConflictException(
        'Tiene un pedido pagándose en Mercado Pago: vuelve a intentarlo en 20 minutos',
      ),
    );
    await charges.expire(payment.id);
    await expect(
      customers.erase(ownerUserId, customer.id),
    ).resolves.toBeDefined();
  });
});
