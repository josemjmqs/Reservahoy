import { Prisma, PrismaClient } from '@prisma/client';
import { deleteBusiness } from './business-deletion';

// Borrar un negocio contra PostgreSQL: con todo lo que puede tener, no queda
// nada suyo en ninguna tabla, y otro negocio queda intacto
const prisma = new PrismaClient();
const run = Date.now().toString(36);
const mail = (x: string) => `delete-${x}-${run}@test.local`;
const day = (n: number) => new Date(Date.UTC(2031, 0, 6 + n, 13));

type Ids = {
  Business: string[];
  User: string[];
  Member: string[];
  Service: string[];
  Product: string[];
  Customer: string[];
  Booking: string[];
  Order: string[];
};

// Arma un negocio con una fila en cada tabla que puede tenerla
async function fullBusiness(x: string): Promise<Ids> {
  const business = await prisma.business.create({
    data: {
      name: `Borrar ${x}`,
      slug: `int-delete-${x}-${run}`,
      logoKey: `logos/${x}/logo.webp`,
      logoFullKey: `logos/${x}/logo-full.webp`,
    },
  });
  const businessId = business.id;
  const [owner, staff] = await Promise.all(
    ['owner', 'staff'].map((who) =>
      prisma.user.create({
        data: { email: mail(`${x}-${who}`), name: who, password: 'x' },
      }),
    ),
  );
  const ownerMember = await prisma.member.create({
    data: { role: 'OWNER', displayName: 'Dueña', userId: owner.id, businessId },
  });
  const staffMember = await prisma.member.create({
    data: { role: 'STAFF', displayName: 'Profe', userId: staff.id, businessId },
  });
  // Sin cuenta, con una invitación pendiente y una foto (como una cancha)
  const invited = await prisma.member.create({
    data: {
      role: 'STAFF',
      displayName: 'Invitada',
      imageKey: `members/${x}/cancha.webp`,
      businessId,
    },
  });
  await prisma.memberInvitation.create({
    data: {
      email: mail(`${x}-invited`),
      tokenHash: `invite-${x}-${run}`,
      expiresAt: day(7),
      memberId: invited.id,
    },
  });
  await prisma.passwordResetToken.create({
    data: {
      tokenHash: `reset-${x}-${run}`,
      expiresAt: day(1),
      userId: owner.id,
    },
  });
  await prisma.emailVerificationToken.create({
    data: {
      tokenHash: `verify-${x}-${run}`,
      expiresAt: day(1),
      userId: owner.id,
    },
  });
  await prisma.workingHours.create({
    data: {
      weekday: 1,
      opensAt: '09:00',
      closesAt: '18:00',
      memberId: staffMember.id,
    },
  });
  const service = await prisma.service.create({
    data: {
      name: 'Corte',
      durationMin: 30,
      price: 10000,
      imageKey: `services/${x}/corte.webp`,
      businessId,
      members: { create: [{ memberId: staffMember.id }] },
    },
  });
  // Sin foto: no aparece en las claves
  await prisma.service.create({
    data: { name: 'Barba', durationMin: 15, businessId },
  });
  const product = await prisma.product.create({
    data: {
      name: 'Cera',
      price: 5000,
      imageKey: `products/${x}/cera.webp`,
      businessId,
    },
  });
  const customer = await prisma.customer.create({
    data: { name: 'Cliente', email: mail(`${x}-client`), businessId },
  });
  const booking = await prisma.booking.create({
    data: {
      startsAt: day(1),
      endsAt: new Date(day(1).getTime() + 30 * 60_000),
      notes: 'Una nota',
      businessId,
      memberId: staffMember.id,
      customerId: customer.id,
      items: { create: [{ serviceId: service.id, position: 0, price: 10000 }] },
      products: {
        create: [
          { productId: product.id, position: 0, quantity: 1, unitPrice: 5000 },
        ],
      },
    },
  });
  // Un pedido con su producto, con notas del cliente
  const order = await prisma.order.create({
    data: {
      notes: 'Lo paso a buscar el viernes',
      businessId,
      customerId: customer.id,
      items: {
        create: [
          { productId: product.id, position: 0, quantity: 2, unitPrice: 5000 },
        ],
      },
    },
  });
  await prisma.payment.create({
    data: {
      amount: 15000,
      total: 15000,
      policyText: 'Sin devolución',
      expiresAt: day(1),
      bookingId: booking.id,
      businessId,
    },
  });
  // El pago del pedido (docs/plan-cobro-pedidos.md)
  await prisma.payment.create({
    data: {
      amount: 10000,
      total: 10000,
      policyText: 'Sin devolución',
      expiresAt: day(1),
      productOrderId: order.id,
      businessId,
    },
  });
  await prisma.timeBlock.create({
    data: { startsAt: day(2), endsAt: day(3), businessId },
  });
  await prisma.timeBlock.create({
    data: {
      startsAt: day(2),
      endsAt: day(3),
      businessId,
      memberId: staffMember.id,
    },
  });
  await prisma.supportRequest.create({
    data: {
      kind: 'QUESTION',
      message: 'Una duda de prueba',
      memberId: ownerMember.id,
      businessId,
    },
  });
  await prisma.pushSubscription.create({
    data: {
      endpoint: `https://fcm.googleapis.com/fcm/send/${x}-${run}`,
      p256dh: 'p',
      auth: 'a',
      memberId: staffMember.id,
    },
  });
  await prisma.paymentAccount.create({
    data: { mpUserId: `mp-${x}-${run}`, expiresAt: day(180), businessId },
  });
  await prisma.paymentConnectAttempt.create({
    data: {
      stateHash: `state-${x}-${run}`,
      verifier: 'v',
      expiresAt: day(1),
      memberId: ownerMember.id,
    },
  });
  return {
    Business: [businessId],
    User: [owner.id, staff.id],
    Member: [ownerMember.id, staffMember.id, invited.id],
    Service: [service.id],
    Product: [product.id],
    Customer: [customer.id],
    Booking: [booking.id],
    Order: [order.id],
  };
}

type Counter = { count(args: { where: object }): Promise<number> };
const delegate = (model: string) =>
  (prisma as unknown as Record<string, Counter>)[
    model[0].toLowerCase() + model.slice(1)
  ];
// La columna que apunta a cada tabla de las que se borran
const REFERENCES: Record<string, keyof Ids> = {
  businessId: 'Business',
  userId: 'User',
  memberId: 'Member',
  serviceId: 'Service',
  productId: 'Product',
  customerId: 'Customer',
  bookingId: 'Booking',
  orderId: 'Order',
  // El pago de un pedido (Payment.orderId es la order de Mercado Pago)
  productOrderId: 'Order',
};

// Cuántas filas de cada tabla son del negocio: por su id o por una columna
// que apunta a algo suyo. Una tabla que no se puede revisar así hace fallar
// la prueba: hay que decidir si se borra con el negocio
async function remaining(ids: Ids): Promise<Record<string, number>> {
  const result: Record<string, number> = {};
  for (const model of Prisma.dmmf.datamodel.models) {
    const conditions: object[] = [];
    if (model.name in ids) {
      conditions.push({ id: { in: ids[model.name as keyof Ids] } });
    }
    for (const field of model.fields) {
      const target = REFERENCES[field.name];
      if (target && field.kind === 'scalar') {
        conditions.push({ [field.name]: { in: ids[target] } });
      }
    }
    if (conditions.length === 0) {
      throw new Error(
        `${model.name} no se relaciona con un negocio: ¿se borra con él? (business-deletion.ts)`,
      );
    }
    result[model.name] = await delegate(model.name).count({
      where: { OR: conditions },
    });
  }
  return result;
}

let deleted: Ids;
let kept: Ids;

beforeAll(async () => {
  deleted = await fullBusiness('a');
  kept = await fullBusiness('b');
});

afterAll(async () => {
  await deleteBusiness(prisma, kept.Business[0]);
  await prisma.$disconnect();
});

describe('deleteBusiness', () => {
  it('antes de borrar, el negocio tiene filas en todas las tablas', async () => {
    const before = await remaining(deleted);
    const empty = Object.entries(before).filter(([, n]) => n === 0);
    // Si falla, falta una fila de esa tabla en fullBusiness: sin ella la
    // prueba no revisa que se borre
    expect(empty).toEqual([]);
  });

  it('borra todo lo del negocio y devuelve qué borró y las fotos', async () => {
    const result = await deleteBusiness(prisma, deleted.Business[0]);
    expect(result).toEqual({
      businessId: deleted.Business[0],
      slug: `int-delete-a-${run}`,
      counts: {
        bookings: 1,
        orders: 1,
        customers: 1,
        timeBlocks: 2,
        workingHours: 1,
        services: 2,
        products: 1,
        members: 3,
        users: 2,
      },
      imageKeys: [
        'logos/a/logo.webp',
        'logos/a/logo-full.webp',
        'services/a/corte.webp',
        'products/a/cera.webp',
        'members/a/cancha.webp',
      ],
    });
    const after = await remaining(deleted);
    expect(Object.entries(after).filter(([, n]) => n > 0)).toEqual([]);
  });

  it('otro negocio queda intacto', async () => {
    const after = await remaining(kept);
    expect(Object.entries(after).filter(([, n]) => n === 0)).toEqual([]);
  });

  it('un negocio que no existe responde null', async () => {
    expect(await deleteBusiness(prisma, deleted.Business[0])).toBeNull();
  });

  it('conserva una cuenta que tiene otra membresía', async () => {
    const ids = await fullBusiness('c');
    const other = await prisma.business.create({
      data: { name: 'Otro', slug: `int-delete-other-${run}` },
    });
    const [ownerId] = ids.User;
    await prisma.member.create({
      data: {
        role: 'OWNER',
        displayName: 'También acá',
        userId: ownerId,
        businessId: other.id,
      },
    });
    const result = await deleteBusiness(prisma, ids.Business[0]);
    expect(result?.counts.users).toBe(1);
    expect(await prisma.user.count({ where: { id: ownerId } })).toBe(1);
    await deleteBusiness(prisma, other.id);
    expect(await prisma.user.count({ where: { id: ownerId } })).toBe(0);
  });
});
