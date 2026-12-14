import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'crypto';
import { BusinessService } from '../business/business.service';
import type {
  NotificationsService,
  PaymentAccountDisconnectedEmailData,
} from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { StorageService } from '../storage/storage.service';
import { CONNECT_TTL_MS, PaymentsService } from './payments.service';
import { decryptToken } from './token-cipher';

// Conexión con Mercado Pago contra PostgreSQL, con Mercado Pago simulado
const prisma = new PrismaClient();
const db = prisma as unknown as PrismaService;
const key = randomBytes(32);
const ENV = {
  MP_CLIENT_ID: '123',
  MP_CLIENT_SECRET: 'secreto',
  PAYMENTS_ENC_KEY: key.toString('base64'),
  FRONTEND_URL: 'https://reservahoy.cl',
};
const config = (vars: Record<string, string>) =>
  ({ get: (k: string) => vars[k] }) as unknown as ConfigService;

const emails: PaymentAccountDisconnectedEmailData[] = [];
const notifications = {
  paymentAccountDisconnected: (d: PaymentAccountDisconnectedEmailData) => {
    emails.push(d);
    return Promise.resolve();
  },
} as unknown as NotificationsService;
const payments = new PaymentsService(db, notifications, config(ENV));
const business = new BusinessService(db, {
  urlFor: () => null,
} as unknown as StorageService);

// Lo que responde Mercado Pago y cuántas veces lo llamaron
let calls = 0;
let mpUserId = 0;
let reply: () => Promise<Response> | Response;
// Los permisos que informa Mercado Pago (scope); undefined: no los informa
let scope: string | undefined;
const ok = () =>
  Response.json({
    access_token: `access-${calls}`,
    refresh_token: `refresh-${calls}`,
    expires_in: 15_552_000,
    user_id: mpUserId,
    scope,
  });
payments.http = (async () => {
  calls += 1;
  return reply();
}) as unknown as typeof fetch;

const run = Date.now().toString(36);
const runId = Date.now();
type Who = 'ana' | 'socio' | 'beto' | 'otra';
const userIds = {} as Record<Who, string>;
const memberIds = {} as Record<Who, string>;
const businessIds: string[] = [];

beforeAll(async () => {
  for (const x of ['a', 'b']) {
    const b = await prisma.business.create({
      data: { name: `Pagos ${x}`, slug: `int-payments-${x}-${run}` },
    });
    businessIds.push(b.id);
  }
  for (const [name, role, i] of [
    ['ana', 'OWNER', 0],
    ['socio', 'OWNER', 0],
    ['beto', 'STAFF', 0],
    ['otra', 'OWNER', 1],
  ] as const) {
    const user = await prisma.user.create({
      data: { email: `pay-${name}-${run}@test.local`, name, password: 'x' },
    });
    const member = await prisma.member.create({
      data: {
        role,
        displayName: name,
        userId: user.id,
        businessId: businessIds[i],
      },
    });
    userIds[name] = user.id;
    memberIds[name] = member.id;
  }
});

beforeEach(async () => {
  emails.length = 0;
  calls = 0;
  mpUserId = runId;
  reply = ok;
  scope = 'offline_access read write';
  await prisma.paymentAccount.deleteMany({
    where: { businessId: { in: businessIds } },
  });
  await prisma.paymentConnectAttempt.deleteMany({
    where: { memberId: { in: Object.values(memberIds) } },
  });
  await prisma.business.updateMany({
    where: { id: { in: businessIds } },
    data: { depositPercent: null, paymentPolicy: null },
  });
});

afterAll(async () => {
  await prisma.member.deleteMany({
    where: { businessId: { in: businessIds } },
  });
  await prisma.user.deleteMany({
    where: { id: { in: Object.values(userIds) } },
  });
  await prisma.business.deleteMany({ where: { id: { in: businessIds } } });
  await prisma.$disconnect();
});

const startState = async (who: Who) => {
  const { url } = await payments.start(userIds[who]);
  return new URL(url).searchParams.get('state')!;
};
const connect = async (who: Who) =>
  payments.connect(userIds[who], 'TG-1', await startState(who));
const stored = () =>
  prisma.paymentAccount.findUniqueOrThrow({
    where: { businessId: businessIds[0] },
  });
// Deja la conexión con pocos días por delante, para que toque renovarla
const nearExpiry = () =>
  prisma.paymentAccount.update({
    where: { businessId: businessIds[0] },
    data: { expiresAt: new Date(Date.now() + 5 * 86_400_000) },
  });
const until = async (done: () => boolean) => {
  for (let i = 0; i < 50 && !done(); i++) {
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe('PaymentsService: permisos y configuración', () => {
  it('un profesional recibe 403 en todo, también sin configurar', async () => {
    const off = new PaymentsService(db, notifications, config({}));
    // Una a una: creadas todas antes de esperarlas, una que falla antes de
    // su turno queda como rechazo sin manejar y la prueba falla a veces
    for (const s of [payments, off]) {
      for (const call of [
        () => s.account(userIds.beto),
        () => s.start(userIds.beto),
        () => s.connect(userIds.beto, 'TG-1', 'a'.repeat(64)),
        () => s.disconnect(userIds.beto),
      ]) {
        await expect(call()).rejects.toBeInstanceOf(ForbiddenException);
      }
    }
  });

  it('sin las claves no está disponible y conectar responde 503', async () => {
    for (const vars of [
      {},
      { ...ENV, MP_CLIENT_SECRET: '' },
      { ...ENV, PAYMENTS_ENC_KEY: 'mala' },
    ]) {
      const off = new PaymentsService(db, notifications, config(vars));
      expect(await off.account(userIds.ana)).toEqual({
        available: false,
        account: null,
      });
      await expect(off.start(userIds.ana)).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    }
  });
});

describe('PaymentsService: conectar', () => {
  it('conecta la cuenta con los tokens cifrados y nunca los responde', async () => {
    expect(await payments.account(userIds.ana)).toEqual({
      available: true,
      account: null,
    });
    await connect('ana');
    const row = await stored();
    expect(row.accessToken).not.toContain('access-1');
    expect(decryptToken(key, row.accessToken!)).toBe('access-1');
    expect(decryptToken(key, row.refreshToken!)).toBe('refresh-1');

    const result = await payments.account(userIds.ana);
    expect(result.account).toEqual({
      mpUserId: String(runId),
      connectedAt: row.connectedAt,
      needsReconnect: false,
      scopes: ['offline_access', 'read', 'write'],
    });
    // El otro negocio no la ve
    expect((await payments.account(userIds.otra)).account).toBeNull();
    // Del state queda solo el hash y el intento se borra al usarlo
    expect(
      await prisma.paymentConnectAttempt.count({
        where: { memberId: memberIds.ana },
      }),
    ).toBe(0);
  });

  it('el state es de un solo uso: de dos a la vez conecta una', async () => {
    const state = await startState('ana');
    const results = await Promise.allSettled([
      payments.connect(userIds.ana, 'TG-1', state),
      payments.connect(userIds.ana, 'TG-1', state),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(calls).toBe(1);
  });

  it('solo lo termina quien lo empezó: ni el otro dueño ni otro negocio', async () => {
    const state = await startState('ana');
    for (const who of ['socio', 'otra'] as const) {
      await expect(
        payments.connect(userIds[who], 'TG-1', state),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    expect(calls).toBe(0);
  });

  it('empezar de nuevo anula el intento anterior, y a los 10 minutos vence', async () => {
    const first = await startState('ana');
    const second = await startState('ana');
    await expect(
      payments.connect(userIds.ana, 'TG-1', first),
    ).rejects.toBeInstanceOf(BadRequestException);
    const { expiresAt } = await prisma.paymentConnectAttempt.findFirstOrThrow({
      where: { memberId: memberIds.ana },
    });
    expect(expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(
      CONNECT_TTL_MS,
    );
    await prisma.paymentConnectAttempt.updateMany({
      where: { memberId: memberIds.ana },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expect(
      payments.connect(userIds.ana, 'TG-1', second),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(calls).toBe(0);
  });

  it('si Mercado Pago lo rechaza responde 400, y si no responde 503, sin guardar nada', async () => {
    reply = () => Response.json({ error: 'invalid_grant' }, { status: 400 });
    await expect(connect('ana')).rejects.toBeInstanceOf(BadRequestException);
    reply = () => Promise.reject(new Error('sin red'));
    await expect(connect('ana')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect((await payments.account(userIds.ana)).account).toBeNull();
  });

  it('una cuenta de Mercado Pago es de un solo negocio (409)', async () => {
    await connect('ana');
    await expect(connect('otra')).rejects.toBeInstanceOf(ConflictException);
    // Reconectar el mismo negocio sí se puede
    await connect('ana');
    expect(decryptToken(key, (await stored()).accessToken!)).toBe('access-3');
  });
});

describe('PaymentsService: renovar', () => {
  it('con meses por delante no llama a Mercado Pago', async () => {
    await connect('ana');
    await payments.account(userIds.ana);
    expect(calls).toBe(1);
  });

  it('con menos de un mes guarda los dos tokens nuevos, una sola vez aunque lo pidan dos', async () => {
    await connect('ana');
    await nearExpiry();
    await Promise.all([
      payments.account(userIds.ana),
      payments.account(userIds.socio),
    ]);
    expect(calls).toBe(2);
    const row = await stored();
    expect(decryptToken(key, row.accessToken!)).toBe('access-2');
    expect(decryptToken(key, row.refreshToken!)).toBe('refresh-2');
    expect(row.expiresAt.getTime()).toBeGreaterThan(
      Date.now() + 170 * 86_400_000,
    );
  });

  it('si no responde queda como estaba', async () => {
    await connect('ana');
    await nearExpiry();
    reply = () => new Response('{}', { status: 500 });
    expect(await payments.account(userIds.ana)).toMatchObject({
      account: { needsReconnect: false },
    });
    expect(decryptToken(key, (await stored()).refreshToken!)).toBe('refresh-1');
    expect(emails).toHaveLength(0);
  });

  it('si lo rechaza borra los tokens, pide reconectar y avisa una vez a cada dueño', async () => {
    await connect('ana');
    await nearExpiry();
    reply = () => Response.json({ error: 'invalid_grant' }, { status: 400 });
    const results = await Promise.all([
      payments.account(userIds.ana),
      payments.account(userIds.socio),
    ]);
    for (const r of results) expect(r.account?.needsReconnect).toBe(true);
    await until(() => emails.length >= 2);
    expect(emails.map((e) => e.to).sort()).toEqual([
      `pay-ana-${run}@test.local`,
      `pay-socio-${run}@test.local`,
    ]);
    expect(await stored()).toMatchObject({
      accessToken: null,
      refreshToken: null,
    });
    // Reconectar la deja funcionando
    reply = ok;
    await connect('ana');
    expect(await payments.account(userIds.ana)).toMatchObject({
      account: { needsReconnect: false },
    });
  });
});

describe('PaymentsService: los permisos que entregó Mercado Pago', () => {
  it('se guardan al conectar y cambian al renovar', async () => {
    await connect('ana');
    expect((await stored()).scope).toBe('offline_access read write');
    await nearExpiry();
    scope = 'offline_access read write payments';
    expect((await payments.account(userIds.ana)).account?.scopes).toEqual([
      'offline_access',
      'read',
      'write',
      'payments',
    ]);
  });

  it('si no los informa quedan vacíos y no se vuelve a preguntar', async () => {
    scope = undefined;
    await connect('ana');
    expect((await stored()).scope).toBe('');
    expect((await payments.account(userIds.ana)).account?.scopes).toEqual([]);
    expect(calls).toBe(1);
  });

  it('una cuenta conectada antes de guardarlos los sabe renovando una vez', async () => {
    await connect('ana');
    // Como quedaron tras la migración
    await prisma.paymentAccount.update({
      where: { businessId: businessIds[0] },
      data: { scope: null },
    });
    const [ana, socio] = await Promise.all([
      payments.account(userIds.ana),
      payments.account(userIds.socio),
    ]);
    expect(ana.account?.scopes).toEqual(['offline_access', 'read', 'write']);
    expect(socio.account?.scopes).toEqual(['offline_access', 'read', 'write']);
    expect(calls).toBe(2);
    const row = await stored();
    expect(decryptToken(key, row.accessToken!)).toBe('access-2');
    expect(row.scope).toBe('offline_access read write');
    await payments.account(userIds.ana);
    expect(calls).toBe(2);
  });

  it('si Mercado Pago no responde al preguntarlos, siguen sin saberse y la cuenta sirve igual', async () => {
    await connect('ana');
    await prisma.paymentAccount.update({
      where: { businessId: businessIds[0] },
      data: { scope: null },
    });
    reply = () => new Response('{}', { status: 500 });
    expect((await payments.account(userIds.ana)).account).toMatchObject({
      needsReconnect: false,
      scopes: null,
    });
    expect((await payments.tokenFor(businessIds[0]))?.token).toBe('access-1');
    expect(emails).toHaveLength(0);
  });
});

describe('PaymentsService: reconectar tras un rechazo', () => {
  const rechecks: [string, Date][] = [];
  beforeEach(() => {
    rechecks.length = 0;
    payments.setAfterReconnect((businessId, since) => {
      rechecks.push([businessId, since]);
      return Promise.resolve();
    });
  });
  afterAll(() => payments.setAfterReconnect(() => Promise.resolve()));
  // El aviso del rechazo (dos dueñas) sale sin esperar y apaga el cobro: se
  // espera para que no se cuele en la prueba siguiente
  const reject = async () => {
    const before = emails.length;
    await payments.rejectAccount(businessIds[0]);
    await until(() => emails.length === before + 2);
  };

  it('la misma cuenta revisa los pagos desde que se cortó; otra cuenta o sin rechazo, no', async () => {
    await connect('ana');
    // Conectar de nuevo sin rechazo no revisa nada
    await connect('ana');
    expect(rechecks).toEqual([]);

    await reject();
    const { disconnectedAt } = await stored();
    await connect('ana');
    expect(rechecks).toEqual([[businessIds[0], disconnectedAt]]);

    // Otra cuenta no puede consultar las orders de la anterior
    await reject();
    mpUserId = runId + 1;
    await connect('ana');
    expect(rechecks).toHaveLength(1);
  });

  it('si la revisión falla, la conexión queda hecha igual', async () => {
    payments.setAfterReconnect(() => Promise.reject(new Error('caída')));
    await connect('ana');
    await reject();
    await expect(connect('ana')).resolves.toEqual({ ok: true });
    expect(await payments.account(userIds.ana)).toMatchObject({
      account: { needsReconnect: false },
    });
  });
});

describe('Cobro al reservar (PATCH /business)', () => {
  const policy = 'Se devuelve avisando 24 horas antes.';

  it('pide la cuenta conectada (409) y la política (400)', async () => {
    await expect(
      business.update(userIds.ana, {
        depositPercent: 30,
        paymentPolicy: policy,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await connect('ana');
    await expect(
      business.update(userIds.ana, { depositPercent: 30 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    // Lo rechazado no quedó guardado
    expect(await business.get(userIds.ana)).toMatchObject({
      depositPercent: null,
      paymentPolicy: null,
    });
    expect(
      await business.update(userIds.ana, {
        depositPercent: 30,
        paymentPolicy: policy,
      }),
    ).toMatchObject({ depositPercent: 30, paymentPolicy: policy });
  });

  it('con el cobro activo no se puede borrar la política, y sin cobro sí', async () => {
    await connect('ana');
    await business.update(userIds.ana, {
      depositPercent: 100,
      paymentPolicy: policy,
    });
    await expect(
      business.update(userIds.ana, { paymentPolicy: null }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(
      await business.update(userIds.ana, {
        depositPercent: null,
        paymentPolicy: null,
      }),
    ).toMatchObject({ depositPercent: null, paymentPolicy: null });
  });

  it('un profesional no lo cambia (403)', async () => {
    await expect(
      business.update(userIds.beto, { depositPercent: null }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('desconectar borra la cuenta y vuelve al pago en el local, sin tocar al otro negocio', async () => {
    await connect('ana');
    mpUserId = runId + 1;
    await connect('otra');
    await business.update(userIds.ana, {
      depositPercent: 30,
      paymentPolicy: policy,
    });
    await payments.disconnect(userIds.socio);
    expect((await payments.account(userIds.ana)).account).toBeNull();
    expect(await business.get(userIds.ana)).toMatchObject({
      depositPercent: null,
      paymentPolicy: policy,
    });
    expect((await payments.account(userIds.otra)).account).not.toBeNull();
  });

  it('activar el cobro y desconectar a la vez nunca deja un cobro sin cuenta', async () => {
    for (let i = 0; i < 5; i++) {
      await connect('ana');
      await Promise.allSettled([
        business.update(userIds.ana, {
          depositPercent: 30,
          paymentPolicy: policy,
        }),
        payments.disconnect(userIds.socio),
      ]);
      expect((await payments.account(userIds.ana)).account).toBeNull();
      expect((await business.get(userIds.ana)).depositPercent).toBeNull();
    }
  });
});
