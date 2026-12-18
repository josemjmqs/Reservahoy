import { PrismaClient } from '@prisma/client';
import { deleteBusiness } from '../business/business-deletion';
import type {
  NotificationsService,
  OrderCancelledEmailData,
  OrderForStaffEmailData,
  OrderPickupEmailData,
  PaidOrderCancelledOwnerEmailData,
} from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { PushMessage } from '../push/push-message';
import type { PushService } from '../push/push.service';
import { OrderNoticesService } from './order-notices.service';

// Avisos de un pedido contra PostgreSQL (docs/plan-productos.md, PR 3b): a
// quién le llega cada uno y con qué datos. Los correos y las push se anotan
const prisma = new PrismaClient();
const run = Date.now().toString(36);
const mail = (x: string) => `order-notices-${x}-${run}@test.local`;

const sent: { kind: string; data: unknown }[] = [];
const record =
  (kind: string) =>
  (data: unknown): Promise<void> => {
    sent.push({ kind, data });
    return Promise.resolve();
  };
const notifications = {
  orderReceived: record('orderReceived'),
  orderReady: record('orderReady'),
  orderCancelledByBusiness: record('orderCancelledByBusiness'),
  newOrderForStaff: record('newOrderForStaff'),
  orderCancelledByCustomer: record('orderCancelledByCustomer'),
  paidOrderCancelledForOwner: record('paidOrderCancelledForOwner'),
} as unknown as NotificationsService;
const pushes: { memberIds: string[]; message: PushMessage }[] = [];
const push = {
  notify: (memberIds: string[], message: PushMessage) => {
    pushes.push({ memberIds, message });
    return Promise.resolve();
  },
} as unknown as PushService;
const notices = new OrderNoticesService(
  prisma as unknown as PrismaService,
  notifications,
  push,
);

let businessId: string;
let ownerId: string;
let receptionId: string;
let orderId: string;
let manageToken: string;

const ofKind = <T>(kind: string) =>
  sent.filter((s) => s.kind === kind).map((s) => s.data as T);

beforeAll(async () => {
  const business = await prisma.business.create({
    data: {
      name: 'Taller Notices',
      slug: `int-order-notices-${run}`,
      phone: '+56 9 1111 2222',
      address: 'Av. Siempre Viva 742',
    },
  });
  businessId = business.id;
  const member = async (
    key: string,
    data: {
      role: 'OWNER' | 'STAFF' | 'RECEPTION';
      newBookingsScope?: 'ALL' | 'OWN' | 'NONE';
      active?: boolean;
      bookable?: boolean;
      account?: boolean;
    },
  ) => {
    const user =
      data.account === false
        ? null
        : await prisma.user.create({
            data: { email: mail(key), name: `Nombre ${key}`, password: 'x' },
          });
    const created = await prisma.member.create({
      data: {
        role: data.role,
        newBookingsScope: data.newBookingsScope ?? 'ALL',
        active: data.active ?? true,
        bookable: data.bookable ?? true,
        displayName: key,
        userId: user?.id,
        businessId,
      },
    });
    return created.id;
  };
  ownerId = await member('owner', { role: 'OWNER' });
  receptionId = await member('reception', {
    role: 'RECEPTION',
    bookable: false,
  });
  // No les llega: dueño con OWN o NONE, profesional (aunque tenga ALL),
  // desactivado, o sin cuenta
  await member('owner-own', { role: 'OWNER', newBookingsScope: 'OWN' });
  await member('owner-none', { role: 'OWNER', newBookingsScope: 'NONE' });
  const staffId = await member('staff', { role: 'STAFF' });
  await member('inactive', { role: 'OWNER', active: false });
  await member('no-account', { role: 'OWNER', account: false });

  // El horario del local sale de quienes atienden y están activos
  await prisma.workingHours.createMany({
    data: [
      ...[1, 2, 3, 4, 5].map((weekday) => ({
        weekday,
        opensAt: '09:00',
        closesAt: '18:00',
        memberId: staffId,
      })),
      { weekday: 6, opensAt: '10:00', closesAt: '14:00', memberId: ownerId },
    ],
  });

  const customer = await prisma.customer.create({
    data: {
      name: 'Clienta',
      email: mail('client'),
      phone: '+56912345678',
      businessId,
    },
  });
  const [filter, oil] = await Promise.all(
    [
      { name: 'Filtro de aceite', price: 8990 },
      { name: 'Aceite 5W-30', price: 15000 },
    ].map((p) => prisma.product.create({ data: { ...p, businessId } })),
  );
  const order = await prisma.order.create({
    data: {
      notes: 'Lo retira mi hermano',
      cancelReason: 'No llegó el repuesto',
      businessId,
      customerId: customer.id,
      items: {
        create: [
          { productId: filter.id, position: 0, quantity: 2, unitPrice: 8990 },
          { productId: oil.id, position: 1, quantity: 1, unitPrice: 15000 },
        ],
      },
    },
  });
  orderId = order.id;
  manageToken = order.manageToken;
});

afterAll(async () => {
  await deleteBusiness(prisma, businessId);
  await prisma.$disconnect();
});

beforeEach(() => {
  sent.length = 0;
  pushes.length = 0;
});

const products = [
  { name: 'Filtro de aceite', quantity: 2, unitPrice: 8990 },
  { name: 'Aceite 5W-30', quantity: 1, unitPrice: 15000 },
];
const total = 2 * 8990 + 15000;
const customerData = {
  to: mail('client'),
  customerName: 'Clienta',
  businessName: 'Taller Notices',
  businessPhone: '+56 9 1111 2222',
  products,
  total,
  // Se paga al retirar
  paid: null,
};
const hours = ['Lunes a viernes: 09:00 a 18:00', 'Sábado: 10:00 a 14:00'];
const staffData = (
  key: 'owner' | 'reception',
  paid: { amount: number; total: number } | null = null,
): OrderForStaffEmailData => ({
  to: mail(key),
  recipientName: `Nombre ${key}`,
  businessName: 'Taller Notices',
  customerName: 'Clienta',
  customerEmail: mail('client'),
  customerPhone: '+56912345678',
  products,
  total,
  notes: 'Lo retira mi hermano',
  paid,
});
const byRecipient = (a: { to: string }, b: { to: string }) =>
  a.to.localeCompare(b.to);

describe('OrderNoticesService', () => {
  it('pedido nuevo: al cliente con el horario, y por correo y push a dueños y recepción con ALL', async () => {
    await notices.received(orderId);
    expect(ofKind<OrderPickupEmailData>('orderReceived')).toEqual([
      {
        ...customerData,
        manageToken,
        businessAddress: 'Av. Siempre Viva 742',
        hours,
      },
    ]);
    expect(
      ofKind<OrderForStaffEmailData>('newOrderForStaff').sort(byRecipient),
    ).toEqual([staffData('owner'), staffData('reception')]);
    expect(pushes).toHaveLength(1);
    expect(pushes[0].memberIds.sort()).toEqual([ownerId, receptionId].sort());
    expect(pushes[0].message).toMatchObject({
      title: 'Nuevo pedido',
      url: '/dashboard/orders',
      tag: `order-${orderId}`,
    });
    // La push no lleva datos del cliente
    expect(JSON.stringify(pushes[0].message)).not.toContain('Clienta');
  });

  it('listo para retirar: solo al cliente, con dónde y cuándo retirarlo', async () => {
    await notices.ready(orderId);
    expect(sent.map((s) => s.kind)).toEqual(['orderReady']);
    expect(ofKind<OrderPickupEmailData>('orderReady')).toEqual([
      {
        ...customerData,
        manageToken,
        businessAddress: 'Av. Siempre Viva 742',
        hours,
      },
    ]);
    expect(pushes).toEqual([]);
  });

  it('cancelado por el negocio: al cliente, con el motivo', async () => {
    await notices.cancelledByBusiness(orderId, {
      memberId: receptionId,
      owner: false,
    });
    expect(ofKind<OrderCancelledEmailData>('orderCancelledByBusiness')).toEqual(
      [
        {
          ...customerData,
          businessSlug: `int-order-notices-${run}`,
          reason: 'No llegó el repuesto',
          // Sin pagar: nada que devolver
          paid: undefined,
        },
      ],
    );
    expect(sent).toHaveLength(1);
  });

  it('cancelado por el cliente: a dueños y recepción con ALL, sin push', async () => {
    await notices.cancelledByCustomer(manageToken);
    expect(
      ofKind<OrderForStaffEmailData>('orderCancelledByCustomer').sort(
        byRecipient,
      ),
    ).toEqual([staffData('owner'), staffData('reception')]);
    expect(sent).toHaveLength(2);
    expect(pushes).toEqual([]);
  });

  it('un pedido que no existe no avisa a nadie', async () => {
    await notices.received('no-existe');
    await notices.cancelledByCustomer('no-existe');
    expect(sent).toEqual([]);
    expect(pushes).toEqual([]);
  });

  it('si un aviso falla no lanza: el pedido sigue', async () => {
    const failing = new OrderNoticesService(
      prisma as unknown as PrismaService,
      {
        orderReady: () => Promise.reject(new Error('Resend caído')),
      } as unknown as NotificationsService,
      push,
    );
    await expect(failing.ready(orderId)).resolves.toBeUndefined();
  });
});

// Un pedido pagado con Mercado Pago (docs/plan-cobro-pedidos.md, 4a-3): la
// devolución la hacen los dueños, así que a ellos les llega lo pagado
describe('OrderNoticesService con un pedido pagado', () => {
  const policy = 'Se devuelve si no se preparó.';
  beforeAll(() =>
    prisma.payment.create({
      data: {
        businessId,
        productOrderId: orderId,
        status: 'APPROVED',
        amount: 9000,
        total,
        policyText: policy,
        expiresAt: new Date(),
        paidAt: new Date(),
      },
    }),
  );
  afterAll(() =>
    prisma.payment.deleteMany({ where: { productOrderId: orderId } }),
  );

  // A los dueños activos con cuenta, tengan o no los avisos de reservas
  const ownerNotice = (
    key: string,
    cancelledBy: string | null,
  ): PaidOrderCancelledOwnerEmailData => ({
    to: mail(key),
    recipientName: key,
    businessName: 'Taller Notices',
    customerName: 'Clienta',
    customerEmail: mail('client'),
    customerPhone: '+56912345678',
    products,
    amount: 9000,
    policy,
    cancelledBy,
  });
  const owners = (cancelledBy: string | null) =>
    ['owner', 'owner-none', 'owner-own']
      .map((k) => ownerNotice(k, cancelledBy))
      .sort(byRecipient);

  it('cancelado por el cliente: los dueños reciben lo pagado; recepción, el aviso de siempre', async () => {
    await notices.cancelledByCustomer(manageToken);
    expect(
      ofKind<PaidOrderCancelledOwnerEmailData>(
        'paidOrderCancelledForOwner',
      ).sort(byRecipient),
    ).toEqual(owners(null));
    expect(ofKind<OrderForStaffEmailData>('orderCancelledByCustomer')).toEqual([
      staffData('reception', { amount: 9000, total }),
    ]);
  });

  // docs/plan-cobro-pedidos.md, 4c-2: lo pagado, para decir lo que queda al
  // retirar
  it('recibido y listo: al cliente y a quienes lo entregan, con lo pagado', async () => {
    await notices.received(orderId);
    await notices.ready(orderId);
    const paid = { amount: 9000, total };
    expect(
      ofKind<OrderPickupEmailData>('orderReceived').map((d) => d.paid),
    ).toEqual([paid]);
    expect(
      ofKind<OrderPickupEmailData>('orderReady').map((d) => d.paid),
    ).toEqual([paid]);
    expect(
      ofKind<OrderForStaffEmailData>('newOrderForStaff').sort(byRecipient),
    ).toEqual([staffData('owner', paid), staffData('reception', paid)]);
  });

  it('cancelado por recepción: al cliente con lo pagado, y a los dueños diciendo quién', async () => {
    await notices.cancelledByBusiness(orderId, {
      memberId: receptionId,
      owner: false,
    });
    expect(ofKind<OrderCancelledEmailData>('orderCancelledByBusiness')).toEqual(
      [
        {
          ...customerData,
          businessSlug: `int-order-notices-${run}`,
          reason: 'No llegó el repuesto',
          paid: { amount: 9000, policy },
        },
      ],
    );
    expect(
      ofKind<PaidOrderCancelledOwnerEmailData>(
        'paidOrderCancelledForOwner',
      ).sort(byRecipient),
    ).toEqual(owners('reception'));
  });

  it('cancelado por un dueño: al cliente con lo pagado; a los dueños, nada', async () => {
    await notices.cancelledByBusiness(orderId, {
      memberId: ownerId,
      owner: true,
    });
    expect(ofKind('orderCancelledByBusiness')).toHaveLength(1);
    expect(ofKind('paidOrderCancelledForOwner')).toEqual([]);
  });

  it('devuelto desde Mercado Pago ya no se dice pagado', async () => {
    await prisma.payment.update({
      where: { productOrderId: orderId },
      data: { status: 'REFUNDED' },
    });
    await notices.cancelledByCustomer(manageToken);
    expect(ofKind('paidOrderCancelledForOwner')).toEqual([]);
    expect(ofKind('orderCancelledByCustomer')).toHaveLength(2);
    await prisma.payment.update({
      where: { productOrderId: orderId },
      data: { status: 'APPROVED' },
    });
  });
});
