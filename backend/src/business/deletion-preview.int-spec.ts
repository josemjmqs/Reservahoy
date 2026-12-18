import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PrismaClient } from '@prisma/client';
import { deleteBusiness } from './business-deletion';
import {
  deletionBlockers,
  deletionPreview,
  type DeletionPreview,
} from './deletion-preview';

// Qué se borraría y qué lo impide, contra PostgreSQL, y el script del
// operador (prisma/delete-business.mts) de punta a punta
const prisma = new PrismaClient();
const run = Date.now().toString(36);
const NOW = new Date('2031-03-10T15:00:00Z');
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);

const slugs: string[] = [];

// Un negocio con dueña con cuenta, un profesional sin cuenta, un servicio
// con foto, un producto y una clienta; las reservas las suma cada prueba
async function business(x: string, demo = false) {
  const slug = `int-preview-${x}-${run}`;
  slugs.push(slug);
  const b = await prisma.business.create({
    data: {
      name: `Vista ${x}`,
      slug,
      demo,
      logoKey: 'logos/whatever/l.webp',
    },
  });
  const user = await prisma.user.create({
    data: { email: `preview-${x}-${run}@test.local`, name: x, password: 'x' },
  });
  const owner = await prisma.member.create({
    data: {
      role: 'OWNER',
      displayName: 'Dueña',
      userId: user.id,
      businessId: b.id,
    },
  });
  // Con foto, como una cancha
  await prisma.member.create({
    data: {
      role: 'STAFF',
      displayName: 'Profe',
      imageKey: 'members/whatever/cancha.webp',
      businessId: b.id,
    },
  });
  await prisma.service.create({
    data: {
      name: 'Corte',
      durationMin: 30,
      imageKey: 'seed/cortes/degradado.webp',
      businessId: b.id,
    },
  });
  const product = await prisma.product.create({
    data: { name: 'Cera', price: 5000, businessId: b.id },
  });
  const customer = await prisma.customer.create({
    data: {
      name: 'Clienta',
      email: `client-${x}-${run}@test.local`,
      businessId: b.id,
    },
  });
  // Un pedido sin retirar y uno retirado
  for (const status of ['READY', 'PICKED_UP'] as const) {
    await prisma.order.create({
      data: {
        status,
        businessId: b.id,
        customerId: customer.id,
        items: {
          create: [
            {
              productId: product.id,
              position: 0,
              quantity: 1,
              unitPrice: 5000,
            },
          ],
        },
      },
    });
  }
  let n = 0;
  const booking = async (
    hours: number,
    status: 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED',
    payment?: {
      status: 'PENDING' | 'APPROVED' | 'UNMATCHED';
      amount: number;
      resolvedAt?: Date;
    },
  ) => {
    // Cada reserva a otra hora: la restricción de solape no deja dos juntas
    const startsAt = at(hours + n++ / 10);
    await prisma.booking.create({
      data: {
        startsAt,
        endsAt: new Date(startsAt.getTime() + 5 * 60_000),
        status,
        businessId: b.id,
        memberId: owner.id,
        customerId: customer.id,
        payment: payment && {
          create: {
            ...payment,
            total: payment.amount,
            policyText: 'Sin devolución',
            expiresAt: at(1),
            businessId: b.id,
          },
        },
      },
    });
  };
  // Un pedido con su pago (docs/plan-cobro-pedidos.md)
  const order = async (
    status: 'PENDING' | 'NEW' | 'READY' | 'PICKED_UP' | 'CANCELLED',
    payment: {
      status: 'PENDING' | 'APPROVED' | 'UNMATCHED';
      amount: number;
      resolvedAt?: Date;
    },
  ) => {
    await prisma.order.create({
      data: {
        status,
        businessId: b.id,
        customerId: customer.id,
        payment: {
          create: {
            ...payment,
            total: payment.amount,
            policyText: 'Sin devolución',
            expiresAt: at(1),
            businessId: b.id,
          },
        },
      },
    });
  };
  return { id: b.id, slug, booking, order };
}

afterAll(async () => {
  for (const slug of slugs) {
    const b = await prisma.business.findUnique({ where: { slug } });
    if (b) await deleteBusiness(prisma, b.id);
  }
  await prisma.$disconnect();
});

describe('deletionPreview', () => {
  it('cuenta lo del negocio y lista los pagos que debe', async () => {
    const b = await business('a');
    await b.booking(24, 'CONFIRMED', { status: 'APPROVED', amount: 12000 });
    await b.booking(48, 'PENDING');
    // Pagadas que ya pasaron o se cancelaron: no se deben
    await b.booking(-24, 'COMPLETED', { status: 'APPROVED', amount: 1000 });
    await b.booking(72, 'CANCELLED', { status: 'APPROVED', amount: 2000 });
    // Pagos sin hora: el resuelto ya no se debe
    await b.booking(-2, 'CANCELLED', { status: 'UNMATCHED', amount: 3000 });
    await b.booking(-3, 'CANCELLED', {
      status: 'UNMATCHED',
      amount: 4000,
      resolvedAt: NOW,
    });

    const preview = await deletionPreview(prisma, b.slug, NOW);
    expect(preview).toMatchObject({
      businessId: b.id,
      slug: b.slug,
      demo: false,
      counts: {
        members: 2,
        accounts: 1,
        customers: 1,
        bookings: 6,
        upcomingBookings: 2,
        orders: 2,
        openOrders: 1,
        services: 1,
        products: 1,
      },
      imageKeys: [
        'logos/whatever/l.webp',
        'seed/cortes/degradado.webp',
        'members/whatever/cancha.webp',
      ],
      pendingPayments: 0,
      mercadoPagoConnected: false,
    });
    expect(
      preview!.paidOwed.map(({ status, amount }) => ({ status, amount })),
    ).toEqual([
      { status: 'UNMATCHED', amount: 3000 },
      { status: 'APPROVED', amount: 12000 },
    ]);
    expect(deletionBlockers(preview!)).toEqual([
      expect.stringContaining('2 pago(s) que el negocio debe'),
    ]);
    expect(deletionBlockers(preview!, { force: true })).toEqual([]);
  });

  it('cuenta los pagos de los pedidos: por pagar, pagados sin retirar y sin pedido', async () => {
    const b = await business('pedidos');
    await b.order('PENDING', { status: 'PENDING', amount: 1000 });
    await b.order('NEW', { status: 'APPROVED', amount: 5000 });
    await b.order('READY', { status: 'APPROVED', amount: 6000 });
    // Retirado: ya no se debe
    await b.order('PICKED_UP', { status: 'APPROVED', amount: 7000 });
    await b.order('CANCELLED', { status: 'UNMATCHED', amount: 8000 });
    await b.order('CANCELLED', {
      status: 'UNMATCHED',
      amount: 9000,
      resolvedAt: NOW,
    });

    const preview = (await deletionPreview(prisma, b.slug, NOW))!;
    expect(preview.pendingPayments).toBe(1);
    expect(
      preview.paidOwed
        .map(({ status, amount, startsAt }) => ({ status, amount, startsAt }))
        .sort((x, y) => x.amount - y.amount),
    ).toEqual([
      { status: 'APPROVED', amount: 5000, startsAt: null },
      { status: 'APPROVED', amount: 6000, startsAt: null },
      { status: 'UNMATCHED', amount: 8000, startsAt: null },
    ]);
    expect(deletionBlockers(preview, { force: true })).toEqual([
      expect.stringContaining('1 reserva(s) o pedido(s) por pagar'),
    ]);
  });

  it('un slug que no existe responde null', async () => {
    expect(await deletionPreview(prisma, `no-existe-${run}`)).toBeNull();
  });
});

describe('deletionBlockers', () => {
  const base: DeletionPreview = {
    businessId: 'b',
    slug: 's',
    demo: false,
    createdAt: NOW,
    counts: {
      members: 1,
      accounts: 1,
      customers: 0,
      bookings: 0,
      upcomingBookings: 0,
      orders: 0,
      openOrders: 0,
      services: 0,
      products: 0,
    },
    imageKeys: [],
    pendingPayments: 0,
    paidOwed: [],
    mercadoPagoConnected: false,
  };

  it('sin nada pendiente se puede borrar', () => {
    expect(deletionBlockers(base)).toEqual([]);
  });

  it('la demo y las orders abiertas no se borran ni con force', () => {
    const preview = { ...base, demo: true, pendingPayments: 2 };
    expect(deletionBlockers(preview, { force: true })).toEqual([
      expect.stringContaining('Es la demo'),
      expect.stringContaining('2 reserva(s) o pedido(s) por pagar'),
    ]);
  });
});

describe('npm run delete-business', () => {
  const script = (...args: string[]) =>
    promisify(execFile)(
      process.execPath,
      [
        '--experimental-strip-types',
        '--no-warnings=ExperimentalWarning',
        'prisma/delete-business.mts',
        ...args,
      ],
      // Sin R2: sin --no-images no borra
      {
        cwd: process.cwd(),
        env: {
          PATH: process.env.PATH,
          DATABASE_URL: process.env.DATABASE_URL,
        },
      },
    );
  const exists = (slug: string) =>
    prisma.business.count({ where: { slug } }).then((n) => n === 1);

  it('sin --confirm solo muestra', async () => {
    const b = await business('dry');
    const { stdout } = await script('--slug', b.slug);
    expect(stdout).toContain(`Negocio /${b.slug}`);
    // La foto del seed no cuenta: no es del negocio
    expect(stdout).toContain('1 servicio(s), 1 producto(s), 0 foto(s)');
    expect(stdout).toContain('Solo se mostró, no se borró nada');
    expect(await exists(b.slug)).toBe(true);
  });

  it('no borra con otro slug en --confirm, sin R2 ni con pagos que se deben', async () => {
    const b = await business('refuse');
    await expect(
      script('--slug', b.slug, '--confirm', 'otro', '--no-images'),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('--confirm debe repetir el slug'),
    });
    await expect(
      script('--slug', b.slug, '--confirm', b.slug),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('Faltan las variables de R2'),
    });
    await b.booking(24 * 400, 'CONFIRMED', {
      status: 'APPROVED',
      amount: 5000,
    });
    await expect(
      script('--slug', b.slug, '--confirm', b.slug, '--no-images'),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('No se borró'),
    });
    expect(await exists(b.slug)).toBe(true);
  });

  it('no borra la demo', async () => {
    const b = await business('demo', true);
    await expect(
      script('--slug', b.slug, '--confirm', b.slug, '--no-images', '--force'),
    ).rejects.toMatchObject({
      code: 1,
      stderr: expect.stringContaining('Es la demo'),
    });
    expect(await exists(b.slug)).toBe(true);
  });

  it('con --confirm lo borra', async () => {
    const b = await business('confirm');
    const { stdout } = await script(
      '--slug',
      b.slug,
      '--confirm',
      b.slug.toUpperCase(),
      '--no-images',
    );
    expect(stdout).toContain(`Borrado /${b.slug}`);
    expect(stdout).toContain('2 miembro(s) y 1 cuenta(s)');
    expect(await exists(b.slug)).toBe(false);
  });
});
