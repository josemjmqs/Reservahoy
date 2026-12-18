import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaClient, type BusinessKind } from '@prisma/client';
import { AvailabilityService } from '../availability/availability.service';
import { deleteBusiness } from '../business/business-deletion';
import type { PrismaService } from '../prisma/prisma.service';
import type { StorageService } from '../storage/storage.service';
import type { CreateOrderDto } from './dto/create-order.dto';
import {
  ORDERS_PER_EMAIL_PER_HOUR,
  PublicOrdersService,
} from './public-orders.service';
import { recordedOrderNotices } from './testing';

// Pedir, ver y cancelar un pedido desde la página pública, contra PostgreSQL
// (docs/plan-productos.md, PR 3a-2)
const prisma = new PrismaClient();
const db = prisma as unknown as PrismaService;
const storage = { urlFor: () => null } as unknown as StorageService;
// Los avisos se anotan (lo que dicen, en order-notices.service.int-spec.ts)
const { notices, calls } = recordedOrderNotices();
const orders = new PublicOrdersService(
  db,
  new AvailabilityService(db, storage),
  notices,
);
beforeEach(() => {
  calls.length = 0;
});
const run = Date.now().toString(36);
const mail = (x: string) => `public-orders-${x}-${run}@test.local`;
const slug = (x: string) => `int-public-orders-${x}-${run}`;

const businessIds: string[] = [];
let businessId: string;
let filterId: string;
let oilId: string;
let inactiveId: string;
let otherProductId: string;

// Un negocio con un dueño, verificado o no
async function business(
  x: string,
  opts: { verified?: boolean; demo?: boolean; kind?: BusinessKind } = {},
) {
  const user = await prisma.user.create({
    data: {
      email: mail(`${x}-owner`),
      name: 'Dueña',
      password: 'x',
      emailVerifiedAt: opts.verified === false ? null : new Date(),
    },
  });
  const b = await prisma.business.create({
    data: {
      name: `Pedidos ${x}`,
      slug: slug(x),
      demo: opts.demo ?? false,
      phone: '+56 9 1111 2222',
      address: 'Av. Siempre Viva 742',
      kind: opts.kind ?? 'MECHANIC',
      members: {
        create: [{ role: 'OWNER', displayName: 'Dueña', userId: user.id }],
      },
    },
  });
  businessIds.push(b.id);
  return b.id;
}

const product = (
  data: { name: string; price: number; active?: boolean },
  id = businessId,
) => prisma.product.create({ data: { ...data, businessId: id } });

const dto = (
  x: string,
  extra: Partial<CreateOrderDto> = {},
): CreateOrderDto => ({
  products: [
    { productId: filterId, quantity: 2 },
    { productId: oilId, quantity: 1 },
  ],
  name: 'Clienta',
  email: mail(x),
  ...extra,
});

beforeAll(async () => {
  businessId = await business('main');
  filterId = (await product({ name: 'Filtro de aceite', price: 8990 })).id;
  oilId = (await product({ name: 'Aceite 5W-30', price: 15000 })).id;
  inactiveId = (await product({ name: 'Viejo', price: 1000, active: false }))
    .id;
  const otherId = await business('other');
  otherProductId = (await product({ name: 'Ajeno', price: 500 }, otherId)).id;
});

afterAll(async () => {
  const users = await prisma.member.findMany({
    where: { businessId: { in: businessIds } },
    select: { userId: true },
  });
  for (const id of businessIds) await deleteBusiness(prisma, id);
  // deleteBusiness ya se lleva las cuentas; por si una prueba falló a medias
  await prisma.user.deleteMany({
    where: { id: { in: users.flatMap((u) => (u.userId ? [u.userId] : [])) } },
  });
  await prisma.$disconnect();
});

describe('PublicOrdersService.create', () => {
  it('crea un pedido recibido con los productos en orden, su precio y el total', async () => {
    const created = await orders.create(
      slug('main'),
      dto('create', { phone: '+56912345678', notes: 'Lo retiro el lunes' }),
    );
    expect(created).toEqual({
      id: expect.any(String) as string,
      status: 'NEW',
      manageToken: expect.any(String) as string,
      createdAt: expect.any(Date) as Date,
      products: [
        { name: 'Filtro de aceite', quantity: 2, unitPrice: 8990 },
        { name: 'Aceite 5W-30', quantity: 1, unitPrice: 15000 },
      ],
      total: 2 * 8990 + 15000,
    });
    const saved = await prisma.order.findUniqueOrThrow({
      where: { id: created.id },
      include: {
        customer: true,
        items: { orderBy: { position: 'asc' } },
      },
    });
    expect(saved).toMatchObject({
      businessId,
      status: 'NEW',
      notes: 'Lo retiro el lunes',
      pickupAt: null,
      customer: {
        name: 'Clienta',
        email: mail('create'),
        phone: '+56912345678',
      },
    });
    expect(
      saved.items.map(({ productId, position, quantity, unitPrice }) => ({
        productId,
        position,
        quantity,
        unitPrice,
      })),
    ).toEqual([
      { productId: filterId, position: 0, quantity: 2, unitPrice: 8990 },
      { productId: oilId, position: 1, quantity: 1, unitPrice: 15000 },
    ]);
    // Avisa al cliente y a quienes manejan los pedidos
    expect(calls).toEqual([['received', created.id]]);
  });

  it('usa el mismo cliente que sus reservas (por correo) y actualiza su nombre y teléfono', async () => {
    const existing = await prisma.customer.create({
      data: { name: 'Antes', email: mail('same'), businessId },
    });
    const created = await orders.create(
      slug('main'),
      dto('same', { name: 'Después', phone: '+56987654321' }),
    );
    const saved = await prisma.order.findUniqueOrThrow({
      where: { id: created.id },
      include: { customer: true },
    });
    expect(saved.customerId).toBe(existing.id);
    expect(saved.customer).toMatchObject({
      name: 'Después',
      phone: '+56987654321',
    });
  });

  it('un producto desactivado, de otro negocio o que no existe responde 404 y no guarda nada', async () => {
    for (const productId of [inactiveId, otherProductId, 'no-existe']) {
      await expect(
        orders.create(
          slug('main'),
          dto('not-found', { products: [{ productId, quantity: 1 }] }),
        ),
      ).rejects.toThrow(new NotFoundException('Producto no encontrado'));
    }
    expect(
      await prisma.customer.count({ where: { email: mail('not-found') } }),
    ).toBe(0);
    expect(calls).toEqual([]);
  });

  it('un producto repetido responde 400', async () => {
    await expect(
      orders.create(
        slug('main'),
        dto('repeated', {
          products: [
            { productId: filterId, quantity: 1 },
            { productId: filterId, quantity: 2 },
          ],
        }),
      ),
    ).rejects.toThrow(
      new BadRequestException('Hay productos repetidos en el pedido'),
    );
  });

  it('un negocio que no existe responde 404', async () => {
    await expect(
      orders.create(`no-existe-${run}`, dto('nobody')),
    ).rejects.toThrow(new NotFoundException('Negocio no encontrado'));
  });

  it('en una demo responde 403 DEMO_READ_ONLY y no guarda nada', async () => {
    const demoId = await business('demo', { demo: true });
    const demoProduct = await product({ name: 'Demo', price: 1000 }, demoId);
    const attempt = orders.create(
      slug('demo'),
      dto('demo', { products: [{ productId: demoProduct.id, quantity: 1 }] }),
    );
    await expect(attempt).rejects.toThrow(ForbiddenException);
    await expect(attempt).rejects.toMatchObject({
      response: { code: 'DEMO_READ_ONLY' },
    });
    expect(await prisma.order.count({ where: { businessId: demoId } })).toBe(0);
    expect(calls).toEqual([]);
  });

  it('en canchas los productos van con el arriendo: responde 400 y no guarda nada', async () => {
    const courtsId = await business('courts', { kind: 'COURTS' });
    const ball = await product({ name: 'Pelota', price: 2000 }, courtsId);
    await expect(
      orders.create(
        slug('courts'),
        dto('courts', { products: [{ productId: ball.id, quantity: 1 }] }),
      ),
    ).rejects.toThrow(
      new BadRequestException(
        'En este negocio los productos se suman a una reserva',
      ),
    );
    expect(await prisma.order.count({ where: { businessId: courtsId } })).toBe(
      0,
    );
    expect(calls).toEqual([]);
  });

  it('un negocio sin dueño verificado no recibe pedidos (403)', async () => {
    const unverifiedId = await business('unverified', { verified: false });
    const p = await product({ name: 'Algo', price: 1000 }, unverifiedId);
    await expect(
      orders.create(
        slug('unverified'),
        dto('unverified', { products: [{ productId: p.id, quantity: 1 }] }),
      ),
    ).rejects.toThrow(
      new ForbiddenException('Este negocio todavía no recibe pedidos online'),
    );
  });

  it(`con el mismo correo, ${ORDERS_PER_EMAIL_PER_HOUR} por hora; después responde 429`, async () => {
    for (let i = 0; i < ORDERS_PER_EMAIL_PER_HOUR; i++) {
      await orders.create(slug('main'), dto('spam'));
    }
    const attempt = orders.create(slug('main'), dto('spam'));
    await expect(attempt).rejects.toThrow(HttpException);
    await expect(attempt).rejects.toMatchObject({ status: 429 });
    // Otro correo sí puede
    await expect(
      orders.create(slug('main'), dto('not-spam')),
    ).resolves.toMatchObject({ status: 'NEW' });
  });
});

describe('PublicOrdersService.get', () => {
  it('muestra el estado, los productos con el precio al pedir, el total y el local, sin los datos del cliente', async () => {
    const { id, manageToken } = await orders.create(
      slug('main'),
      dto('get', { notes: 'Nota privada' }),
    );
    // El precio cambia después de pedir: el pedido guarda el de antes
    await prisma.product.update({
      where: { id: oilId },
      data: { price: 99999 },
    });
    await prisma.order.update({
      where: { id },
      data: { status: 'READY', readyAt: new Date('2030-01-01T12:00:00Z') },
    });
    // El horario de la dueña, que atiende: lunes a viernes y el sábado corto
    const owner = await prisma.member.findFirstOrThrow({
      where: { businessId },
    });
    await prisma.workingHours.createMany({
      data: [
        ...[1, 2, 3, 4, 5].map((weekday) => ({
          weekday,
          opensAt: '09:00',
          closesAt: '18:00',
          memberId: owner.id,
        })),
        { weekday: 6, opensAt: '10:00', closesAt: '14:00', memberId: owner.id },
      ],
    });
    try {
      const order = await orders.get(manageToken);
      expect(order).toEqual({
        status: 'READY',
        createdAt: expect.any(Date) as Date,
        readyAt: new Date('2030-01-01T12:00:00Z'),
        closedAt: null,
        cancelReason: null,
        pickupAt: null,
        products: [
          { name: 'Filtro de aceite', quantity: 2, unitPrice: 8990 },
          { name: 'Aceite 5W-30', quantity: 1, unitPrice: 15000 },
        ],
        total: 2 * 8990 + 15000,
        business: {
          name: 'Pedidos main',
          slug: slug('main'),
          timezone: 'America/Santiago',
          phone: '+56 9 1111 2222',
          address: 'Av. Siempre Viva 742',
          kind: 'MECHANIC',
          hours: [
            { days: 'Lunes a viernes', from: '09:00', to: '18:00' },
            { days: 'Sábado', from: '10:00', to: '14:00' },
          ],
        },
        payment: null,
      });
    } finally {
      await prisma.workingHours.deleteMany({ where: { memberId: owner.id } });
      await prisma.product.update({
        where: { id: oilId },
        data: { price: 15000 },
      });
    }
  });

  it('un enlace que no existe responde 404', async () => {
    await expect(orders.get('no-existe')).rejects.toThrow(
      new NotFoundException('Pedido no encontrado'),
    );
  });
});

describe('PublicOrdersService.cancel', () => {
  it('cancela uno recibido y guarda cuándo', async () => {
    const { id, manageToken } = await orders.create(
      slug('main'),
      dto('cancel-new'),
    );
    expect(await orders.cancel(manageToken)).toEqual({ status: 'CANCELLED' });
    const saved = await prisma.order.findUniqueOrThrow({ where: { id } });
    expect(saved.status).toBe('CANCELLED');
    expect(saved.closedAt).toBeInstanceOf(Date);
    expect(saved.cancelReason).toBeNull();
  });

  it('uno listo para retirar responde 409 y dice que hable con el negocio', async () => {
    const { id, manageToken } = await orders.create(
      slug('main'),
      dto('cancel-ready'),
    );
    await prisma.order.update({ where: { id }, data: { status: 'READY' } });
    calls.length = 0;
    await expect(orders.cancel(manageToken)).rejects.toThrow(
      new ConflictException(
        'El pedido ya está listo para retirar: para cancelarlo, comunícate con el negocio',
      ),
    );
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id } })).status,
    ).toBe('READY');
    expect(calls).toEqual([]);
  });

  it('uno ya cancelado o retirado responde 409, no cambia y no avisa otra vez', async () => {
    const { id, manageToken } = await orders.create(
      slug('main'),
      dto('cancel-closed'),
    );
    await orders.cancel(manageToken);
    calls.length = 0;
    await expect(orders.cancel(manageToken)).rejects.toThrow(
      new ConflictException('El pedido ya está cancelado'),
    );
    await prisma.order.update({
      where: { id },
      data: { status: 'PICKED_UP' },
    });
    await expect(orders.cancel(manageToken)).rejects.toThrow(
      new ConflictException(
        'El pedido está retirado: no se puede marcar como cancelado',
      ),
    );
    expect(
      (await prisma.order.findUniqueOrThrow({ where: { id } })).status,
    ).toBe('PICKED_UP');
    expect(calls).toEqual([]);
  });

  it('si se cancela dos veces a la vez, una pasa y la otra recibe 409', async () => {
    const { manageToken } = await orders.create(
      slug('main'),
      dto('cancel-race'),
    );
    calls.length = 0;
    const results = await Promise.allSettled([
      orders.cancel(manageToken),
      orders.cancel(manageToken),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    // Un solo aviso a quienes manejan los pedidos
    expect(calls).toEqual([['cancelledByCustomer', manageToken]]);
  });

  it('un enlace que no existe responde 404', async () => {
    await expect(orders.cancel('no-existe')).rejects.toThrow(
      new NotFoundException('Pedido no encontrado'),
    );
  });

  // Por pagar (docs/plan-cobro-pedidos.md): el negocio nunca lo vio. Con su
  // order de Mercado Pago lo prueba orders/order-charges.int-spec.ts
  it('uno por pagar se cancela sin avisar a nadie', async () => {
    const { id, manageToken } = await orders.create(
      slug('main'),
      dto('cancel-pending'),
    );
    await prisma.order.update({ where: { id }, data: { status: 'PENDING' } });
    calls.length = 0;
    expect(await orders.cancel(manageToken)).toEqual({ status: 'CANCELLED' });
    const saved = await prisma.order.findUniqueOrThrow({ where: { id } });
    expect(saved.status).toBe('CANCELLED');
    expect(saved.closedAt).not.toBeNull();
    expect(calls).toEqual([]);
  });
});
