import { ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { MembersService } from '../members/members.service';
import type { PrismaService } from '../prisma/prisma.service';
import { noStorage } from '../storage/testing';
import { PUSH_SUBSCRIPTION_TTL_MS, PushService } from './push.service';

// Avisos push contra PostgreSQL, sin un servicio de push real: el envío se
// reemplaza por uno que anota a quién iba y responde lo que la prueba pida
const prisma = new PrismaClient();
const db = prisma as unknown as PrismaService;
const config = (vars: Record<string, string>) =>
  ({ get: (k: string) => vars[k] }) as unknown as ConfigService;
const VAPID = { VAPID_PUBLIC_KEY: 'clave-publica', VAPID_PRIVATE_KEY: 'x' };

const push = new PushService(db, config(VAPID));
const delivered: { endpoint: string; payload: string }[] = [];
// Código con que responde el servicio de push a cada endpoint (por defecto 201)
const failWith = new Map<string, number>();
push.transport = ((sub: { endpoint: string }, payload: string) => {
  const status = failWith.get(sub.endpoint);
  if (status)
    return Promise.reject(
      Object.assign(new Error('x'), { statusCode: status }),
    );
  delivered.push({ endpoint: sub.endpoint, payload });
  return Promise.resolve({ statusCode: 201, body: '', headers: {} });
}) as unknown as PushService['transport'];

const run = Date.now().toString(36);
const endpoint = (name: string) =>
  `https://fcm.googleapis.com/fcm/send/${name}-${run}`;
const keys = { p256dh: 'BPub_key-1', auth: 'auth_1' };
const message = {
  title: 'Nueva reserva',
  body: 'Corte · hoy, 10:00',
  url: '/dashboard/agenda?date=2033-01-01',
  tag: 'booking-x',
};

let businessId: string;
const users: Record<'ana' | 'beto', { userId: string; memberId: string }> =
  {} as never;

beforeAll(async () => {
  businessId = (
    await prisma.business.create({
      data: { name: 'Push', slug: `int-push-${run}` },
    })
  ).id;
  for (const [name, role] of [
    ['ana', 'OWNER'],
    ['beto', 'STAFF'],
  ] as const) {
    const user = await prisma.user.create({
      data: { email: `push-${name}-${run}@test.local`, name, password: 'x' },
    });
    const member = await prisma.member.create({
      data: { role, displayName: name, userId: user.id, businessId },
    });
    users[name] = { userId: user.id, memberId: member.id };
  }
});

afterAll(async () => {
  await prisma.member.deleteMany({ where: { businessId } });
  await prisma.user.deleteMany({
    where: { id: { in: Object.values(users).map((u) => u.userId) } },
  });
  await prisma.business.delete({ where: { id: businessId } });
  await prisma.$disconnect();
});

beforeEach(async () => {
  delivered.length = 0;
  failWith.clear();
  await prisma.pushSubscription.deleteMany({
    where: { member: { businessId } },
  });
});

const owners = (e: string) =>
  prisma.pushSubscription.findUnique({ where: { endpoint: e } });

describe('PushService.subscribe y unsubscribe', () => {
  it('guarda el equipo del miembro y al volver a llamarlo lo renueva', async () => {
    await push.subscribe(users.ana.userId, {
      endpoint: endpoint('a'),
      ...keys,
      browser: 'iOS 18',
    });
    const first = await owners(endpoint('a'));
    expect(first).toMatchObject({
      memberId: users.ana.memberId,
      browser: 'iOS 18',
    });

    await prisma.pushSubscription.update({
      where: { endpoint: endpoint('a') },
      data: { lastSeenAt: new Date(2020, 0, 1) },
    });
    await push.subscribe(users.ana.userId, {
      endpoint: endpoint('a'),
      ...keys,
    });
    const again = await owners(endpoint('a'));
    expect(again!.id).toBe(first!.id);
    expect(again!.lastSeenAt.getFullYear()).toBeGreaterThan(2020);
  });

  // Un equipo compartido: quien activa los avisos ahí es quien los recibe
  it('si otra cuenta los activa en el mismo equipo, pasa a ser suyo', async () => {
    await push.subscribe(users.ana.userId, {
      endpoint: endpoint('b'),
      ...keys,
    });
    await push.subscribe(users.beto.userId, {
      endpoint: endpoint('b'),
      ...keys,
    });
    expect((await owners(endpoint('b')))!.memberId).toBe(users.beto.memberId);
  });

  it('renovar solo vale para el mismo miembro y una suscripción vigente', async () => {
    await push.subscribe(users.ana.userId, {
      endpoint: endpoint('r'),
      ...keys,
    });
    expect(await push.renew(users.ana.userId, endpoint('r'))).toEqual({
      active: true,
    });
    // otra cuenta en el mismo equipo no se la queda sin activarla
    expect(await push.renew(users.beto.userId, endpoint('r'))).toEqual({
      active: false,
    });
    expect((await owners(endpoint('r')))!.memberId).toBe(users.ana.memberId);
    // vencida (30 días sin abrir el panel) ya no revive
    await prisma.pushSubscription.update({
      where: { endpoint: endpoint('r') },
      data: {
        lastSeenAt: new Date(Date.now() - PUSH_SUBSCRIPTION_TTL_MS - 1000),
      },
    });
    expect(await push.renew(users.ana.userId, endpoint('r'))).toEqual({
      active: false,
    });
    // y una que el backend ya borró, tampoco
    expect(await push.renew(users.ana.userId, endpoint('nunca'))).toEqual({
      active: false,
    });
  });

  it('cada uno borra solo los suyos', async () => {
    await push.subscribe(users.ana.userId, {
      endpoint: endpoint('c'),
      ...keys,
    });
    await push.unsubscribe(users.beto.userId, endpoint('c'));
    expect(await owners(endpoint('c'))).not.toBeNull();
    await push.unsubscribe(users.ana.userId, endpoint('c'));
    expect(await owners(endpoint('c'))).toBeNull();
  });

  it('sin las claves VAPID no se pueden activar (503) y la clave pública es null', async () => {
    const off = new PushService(db, config({}));
    await expect(
      off.subscribe(users.ana.userId, { endpoint: endpoint('d'), ...keys }),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(off.publicKey()).toEqual({ publicKey: null });
    expect(push.publicKey()).toEqual({ publicKey: 'clave-publica' });
  });
});

describe('PushService.notify', () => {
  it('envía el aviso a todos los equipos de esos miembros, y solo a ellos', async () => {
    await push.subscribe(users.ana.userId, {
      endpoint: endpoint('a1'),
      ...keys,
    });
    await push.subscribe(users.ana.userId, {
      endpoint: endpoint('a2'),
      ...keys,
    });
    await push.subscribe(users.beto.userId, {
      endpoint: endpoint('b1'),
      ...keys,
    });

    await push.notify([users.ana.memberId], message);

    expect(delivered.map((d) => d.endpoint).sort()).toEqual([
      endpoint('a1'),
      endpoint('a2'),
    ]);
    expect(JSON.parse(delivered[0].payload)).toEqual(message);
  });

  it('borra el equipo que ya no existe (404 o 410) y sigue con los demás', async () => {
    for (const e of ['gone', 'missing', 'ok']) {
      await push.subscribe(users.ana.userId, {
        endpoint: endpoint(e),
        ...keys,
      });
    }
    failWith.set(endpoint('gone'), 410);
    failWith.set(endpoint('missing'), 404);

    await push.notify([users.ana.memberId], message);

    expect(delivered.map((d) => d.endpoint)).toEqual([endpoint('ok')]);
    expect(await owners(endpoint('gone'))).toBeNull();
    expect(await owners(endpoint('missing'))).toBeNull();
    expect(await owners(endpoint('ok'))).not.toBeNull();
  });

  it('una falla pasajera no borra el equipo ni lanza', async () => {
    await push.subscribe(users.ana.userId, {
      endpoint: endpoint('busy'),
      ...keys,
    });
    failWith.set(endpoint('busy'), 503);
    await expect(
      push.notify([users.ana.memberId], message),
    ).resolves.toBeUndefined();
    expect(await owners(endpoint('busy'))).not.toBeNull();
  });

  // Un equipo donde el panel no se abrió en lo que dura la sesión ya no tiene
  // sesión: no debe seguir recibiendo reservas
  it('no envía a un equipo que el panel no renovó en 30 días, y lo borra', async () => {
    await push.subscribe(users.ana.userId, {
      endpoint: endpoint('old'),
      ...keys,
    });
    await prisma.pushSubscription.update({
      where: { endpoint: endpoint('old') },
      data: {
        lastSeenAt: new Date(Date.now() - PUSH_SUBSCRIPTION_TTL_MS - 1000),
      },
    });

    await push.notify([users.ana.memberId], message);

    expect(delivered).toEqual([]);
    expect(await owners(endpoint('old'))).toBeNull();
  });

  it('sin las claves VAPID no envía nada', async () => {
    await push.subscribe(users.ana.userId, {
      endpoint: endpoint('e'),
      ...keys,
    });
    const off = new PushService(db, config({}));
    off.transport = push.transport;
    await off.notify([users.ana.memberId], message);
    expect(delivered).toEqual([]);
  });
});

describe('quitar el acceso', () => {
  it('desactivar al miembro borra los avisos de todos sus equipos', async () => {
    await push.subscribe(users.beto.userId, {
      endpoint: endpoint('f'),
      ...keys,
    });
    const members = new MembersService(db, noStorage);
    await members.update(users.ana.userId, users.beto.memberId, {
      active: false,
    });
    try {
      expect(
        await prisma.pushSubscription.count({
          where: { memberId: users.beto.memberId },
        }),
      ).toBe(0);
    } finally {
      await prisma.member.update({
        where: { id: users.beto.memberId },
        data: { active: true },
      });
    }
  });
});
