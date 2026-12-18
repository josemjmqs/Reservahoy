import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import { MembersService } from '../members/members.service';
import { noStorage } from '../storage/testing';
import { ACCESS_REVOKED, AuthService } from './auth.service';

// Registro, inicio de sesión y restablecer contraseña contra PostgreSQL;
// el correo se reemplaza por un registro en memoria
const prisma = new PrismaClient();
const jwt = new JwtService({ secret: 'test-secret' });
const resets: { to: string; token: string }[] = [];
const notifications = {
  emailVerification: () => Promise.resolve(),
  passwordReset: (to: string, _name: string, token: string) => {
    resets.push({ to, token });
    return Promise.resolve();
  },
} as unknown as NotificationsService;
const auth = new AuthService(
  prisma as unknown as PrismaService,
  jwt,
  notifications,
);

const run = Date.now().toString(36);
const email = `auth-${run}@test.local`;
const slug = `int-auth-${run}`;
const extraSlugs: string[] = [];
let userId: string;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const register = (over: Partial<Parameters<AuthService['register']>[0]>) =>
  auth.register({
    name: 'Dueña',
    email,
    password: 'password123',
    businessName: 'Negocio Auth',
    slug,
    ...over,
  });
// Pide un enlace y devuelve el token que viajó en el correo
const requestReset = async () => {
  await auth.forgotPassword(email);
  return resets.filter((r) => r.to === email).at(-1)!.token;
};

beforeAll(async () => {
  await register({});
  userId = (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
});

afterAll(async () => {
  const businesses = await prisma.business.findMany({
    where: { slug: { in: [slug, ...extraSlugs] } },
  });
  const ids = businesses.map((b) => b.id);
  const members = await prisma.member.findMany({
    where: { businessId: { in: ids } },
    select: { userId: true },
  });
  await prisma.member.deleteMany({ where: { businessId: { in: ids } } });
  await prisma.business.deleteMany({ where: { id: { in: ids } } });
  // los tokens se borran en cascada con el usuario
  await prisma.user.deleteMany({
    where: {
      id: {
        in: members.map((m) => m.userId).filter((id): id is string => !!id),
      },
    },
  });
  await prisma.$disconnect();
});

describe('registro', () => {
  it('crea el usuario sin verificar, su negocio y lo deja como dueño', async () => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { members: { include: { business: true } } },
    });
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.password).not.toBe('password123');
    expect(user.members).toHaveLength(1);
    expect(user.members[0].role).toBe('OWNER');
    expect(user.members[0].newBookingsScope).toBe('ALL');
    expect(user.members[0].business.slug).toBe(slug);
    // Sin rubro (un frontend anterior), queda en OTHER
    expect(user.members[0].business.kind).toBe('OTHER');
    expect(user.members[0].bookable).toBe(true);
  });

  it('en un negocio de canchas el dueño queda sin atender (las canchas se agregan después)', async () => {
    const courtsSlug = `${slug}-canchas`;
    extraSlugs.push(courtsSlug);
    await register({
      email: `auth-canchas-${run}@test.local`,
      slug: courtsSlug,
      kind: 'COURTS',
    });
    const owner = await prisma.member.findFirstOrThrow({
      where: { business: { slug: courtsSlug } },
    });
    expect(owner).toMatchObject({ role: 'OWNER', bookable: false });
  });

  it('guarda el rubro elegido al registrarse', async () => {
    const kindSlug = `${slug}-rubro`;
    extraSlugs.push(kindSlug);
    await register({
      email: `auth-rubro-${run}@test.local`,
      slug: kindSlug,
      kind: 'DENTAL',
    });
    const business = await prisma.business.findUniqueOrThrow({
      where: { slug: kindSlug },
    });
    expect(business.kind).toBe('DENTAL');
  });

  it('rechaza un correo ya registrado', async () => {
    await expect(register({ slug: `${slug}-otro` })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('rechaza un slug ya usado por otro negocio', async () => {
    await expect(
      register({ email: `auth-otro-${run}@test.local` }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('dos registros simultáneos con el mismo slug: uno entra y el otro recibe 409, no un error 500', async () => {
    const raceSlug = `${slug}-carrera`;
    extraSlugs.push(raceSlug);
    const results = await Promise.allSettled(
      ['a', 'b'].map((x) =>
        register({ email: `auth-race-${x}-${run}@test.local`, slug: raceSlug }),
      ),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected');
    expect(failed?.reason).toBeInstanceOf(ConflictException);
  });
});

describe('inicio de sesión', () => {
  it('con la contraseña correcta entrega un token con el id del usuario', async () => {
    const { accessToken } = await auth.login({
      email,
      password: 'password123',
    });
    const payload = await jwt.verifyAsync<{ sub: string; email: string }>(
      accessToken,
    );
    expect(payload).toMatchObject({ sub: userId, email });
  });

  it('contraseña incorrecta y correo inexistente dan el mismo error', async () => {
    const errors = await Promise.all(
      [
        auth.login({ email, password: 'otra-clave' }),
        auth.login({
          email: `nadie-${run}@test.local`,
          password: 'password123',
        }),
      ].map((p) =>
        p.then(
          () => null,
          (e: Error) => e,
        ),
      ),
    );
    expect(errors[0]).toBeInstanceOf(UnauthorizedException);
    expect(errors[1]).toBeInstanceOf(UnauthorizedException);
    expect(errors[0]!.message).toBe(errors[1]!.message);
  });
});

describe('restablecer contraseña', () => {
  it('un correo que no existe responde igual y no crea enlaces ni envía correos', async () => {
    const before = resets.length;
    expect(await auth.forgotPassword(`nadie-${run}@test.local`)).toEqual({
      ok: true,
    });
    expect(resets.length).toBe(before);
  });

  it('guarda solo el hash del token y el enlace vence en una hora', async () => {
    const token = await requestReset();
    const record = await prisma.passwordResetToken.findUniqueOrThrow({
      where: { tokenHash: sha256(token) },
    });
    expect(record.tokenHash).not.toBe(token);
    expect(record.userId).toBe(userId);
    const minutes = (record.expiresAt.getTime() - Date.now()) / 60000;
    expect(minutes).toBeGreaterThan(58);
    expect(minutes).toBeLessThanOrEqual(60);
  });

  it('un token válido cambia la contraseña', async () => {
    const token = await requestReset();
    await auth.resetPassword(token, 'nueva-clave-1');
    await expect(
      auth.login({ email, password: 'nueva-clave-1' }),
    ).resolves.toHaveProperty('accessToken');
    await expect(
      auth.login({ email, password: 'password123' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('el enlace sirve una sola vez', async () => {
    const token = await requestReset();
    await auth.resetPassword(token, 'nueva-clave-2');
    await expect(
      auth.resetPassword(token, 'nueva-clave-3'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('usar un enlace invalida los demás enlaces pendientes', async () => {
    const first = await requestReset();
    const second = await requestReset();
    await auth.resetPassword(second, 'nueva-clave-4');
    await expect(
      auth.resetPassword(first, 'nueva-clave-5'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza un enlace vencido', async () => {
    const token = await requestReset();
    await prisma.passwordResetToken.update({
      where: { tokenHash: sha256(token) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await expect(
      auth.resetPassword(token, 'nueva-clave-6'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza un token inventado', async () => {
    await expect(
      auth.resetPassword('a'.repeat(64), 'nueva-clave-7'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('sesiones', () => {
  type Payload = { sub: string; email: string; sv?: number; iat: number };
  const loginWith = async (password: string) => {
    const { accessToken } = await auth.login({ email, password });
    return jwt.verify<Payload>(accessToken);
  };
  const versionOf = async (id: string) =>
    (await prisma.user.findUniqueOrThrow({ where: { id } })).sessionVersion;

  it('el token del login trae la versión de sesión del usuario', async () => {
    await auth.resetPassword(await requestReset(), 'clave-sesiones-1');
    const payload = await loginWith('clave-sesiones-1');
    expect(payload.sv).toBe(await versionOf(userId));
    expect(await auth.validateSession(payload)).toMatchObject({
      userId,
      email,
      sv: payload.sv,
    });
  });

  it('cambiar la contraseña con el enlace deja fuera las sesiones abiertas', async () => {
    const before = await loginWith('clave-sesiones-1');
    const version = await versionOf(userId);

    await auth.resetPassword(await requestReset(), 'clave-sesiones-2');

    expect(await versionOf(userId)).toBe(version + 1);
    expect(await auth.validateSession(before)).toBeNull();
    // la sesión nueva, con la contraseña nueva, sí vale
    const after = await loginWith('clave-sesiones-2');
    expect(await auth.validateSession(after)).not.toBeNull();
  });

  it('cambiar la contraseña con el enlace también quita los avisos push de sus equipos', async () => {
    const { id: memberId } = await prisma.member.findFirstOrThrow({
      where: { userId },
    });
    await prisma.pushSubscription.create({
      data: {
        endpoint: `https://fcm.googleapis.com/fcm/send/auth-${run}`,
        p256dh: 'k',
        auth: 'a',
        memberId,
      },
    });

    await auth.resetPassword(await requestReset(), 'clave-sesiones-2');

    expect(await prisma.pushSubscription.count({ where: { memberId } })).toBe(0);
  });

  it('un token sin versión (anterior a este cambio) vale mientras la versión sea 0', async () => {
    const user = await prisma.user.create({
      data: { email: `old-token-${run}@test.local`, name: 'Antiguo', password: 'x' },
    });
    try {
      const old = { sub: user.id, email: user.email, iat: 0 };
      expect(await auth.validateSession(old)).toMatchObject({ sv: 0 });
      await prisma.user.update({
        where: { id: user.id },
        data: { sessionVersion: 1 },
      });
      expect(await auth.validateSession(old)).toBeNull();
    } finally {
      await prisma.user.delete({ where: { id: user.id } });
    }
  });

  it('el token de un usuario que ya no existe no vale', async () => {
    expect(
      await auth.validateSession({ sub: 'no-existe', email, sv: 0, iat: 0 }),
    ).toBeNull();
  });
});

describe('acceso desactivado', () => {
  type Payload = { sub: string; email: string; sv?: number; iat: number };
  const members = new MembersService(
    prisma as unknown as PrismaService,
    noStorage,
  );
  const staffEmail = `auth-staff-${run}@test.local`;
  const staffLogin = (password = 'clave-staff-1') =>
    auth.login({ email: staffEmail, password });
  let staffMemberId: string;
  let staffUserId: string;
  let ownerMember: { id: string; businessId: string };

  // Un profesional con cuenta en el negocio de la dueña registrada arriba (el
  // afterAll general lo borra junto con el negocio)
  beforeAll(async () => {
    const owner = await prisma.member.findFirstOrThrow({ where: { userId } });
    ownerMember = owner;
    const user = await prisma.user.create({
      data: {
        email: staffEmail,
        name: 'Pro',
        password: await bcrypt.hash('clave-staff-1', 4),
        emailVerifiedAt: new Date(),
      },
    });
    staffUserId = user.id;
    staffMemberId = (
      await prisma.member.create({
        data: {
          role: 'STAFF',
          displayName: 'Pro',
          userId: user.id,
          businessId: owner.businessId,
        },
      })
    ).id;
  });

  it('/auth/me trae la membresía activa de cada uno, con su rol', async () => {
    expect(await auth.me(userId)).toMatchObject({
      id: userId,
      email,
      membership: {
        memberId: ownerMember.id,
        role: 'OWNER',
        bookable: true,
        business: {
          id: ownerMember.businessId,
          slug,
          name: 'Negocio Auth',
          demo: false,
          kind: 'OTHER',
          sellsProducts: false,
        },
      },
    });
    const me = await auth.me(staffUserId);
    expect(me).toMatchObject({
      email: staffEmail,
      membership: {
        memberId: staffMemberId,
        role: 'STAFF',
        displayName: 'Pro',
        business: { id: ownerMember.businessId, slug },
      },
    });
    expect(me).not.toHaveProperty('members');

    // Quien no atiende lo sabe por /auth/me (Horario le deja elegir de quién)
    await prisma.member.update({
      where: { id: staffMemberId },
      data: { bookable: false },
    });
    try {
      expect((await auth.me(staffUserId)).membership.bookable).toBe(false);
    } finally {
      await prisma.member.update({
        where: { id: staffMemberId },
        data: { bookable: true },
      });
    }
  });

  it('/auth/me dice si el negocio vende productos: con uno activo (no en canchas) o con pedidos', async () => {
    const product = await prisma.product.create({
      data: {
        name: 'Filtro',
        price: 1000,
        active: false,
        businessId: ownerMember.businessId,
      },
    });
    const { kind: before } = await prisma.business.findUniqueOrThrow({
      where: { id: ownerMember.businessId },
      select: { kind: true },
    });
    try {
      const sells = async () =>
        (await auth.me(staffUserId)).membership.business.sellsProducts;
      expect(await sells()).toBe(false);
      await prisma.product.update({
        where: { id: product.id },
        data: { active: true },
      });
      expect(await sells()).toBe(true);
      // En canchas los productos van con el arriendo: sin pedidos, sin pestaña
      await prisma.business.update({
        where: { id: ownerMember.businessId },
        data: { kind: 'COURTS' },
      });
      expect(await sells()).toBe(false);
      await prisma.business.update({
        where: { id: ownerMember.businessId },
        data: { kind: before },
      });
      // Sin productos activos, pero con un pedido de antes
      await prisma.product.update({
        where: { id: product.id },
        data: { active: false },
      });
      const customer = await prisma.customer.create({
        data: { name: 'Ana sellsProducts', businessId: ownerMember.businessId },
      });
      await prisma.order.create({
        data: {
          manageToken: `auth-me-order-${Date.now()}`,
          businessId: ownerMember.businessId,
          customerId: customer.id,
          items: {
            create: [
              {
                productId: product.id,
                position: 0,
                quantity: 1,
                unitPrice: 1000,
              },
            ],
          },
        },
      });
      expect(await sells()).toBe(true);
    } finally {
      await prisma.order.deleteMany({
        where: { businessId: ownerMember.businessId },
      });
      await prisma.customer.deleteMany({
        where: {
          businessId: ownerMember.businessId,
          name: 'Ana sellsProducts',
        },
      });
      await prisma.product.delete({ where: { id: product.id } });
      await prisma.business.update({
        where: { id: ownerMember.businessId },
        data: { kind: before },
      });
    }
  });

  it('al desactivarlo se cierran sus sesiones y no puede volver a entrar', async () => {
    const session = jwt.verify<Payload>((await staffLogin()).accessToken);
    expect(await auth.validateSession(session)).not.toBeNull();

    await members.update(userId, staffMemberId, { active: false });

    expect(await auth.validateSession(session)).toBeNull();
    const error = await staffLogin().catch((e: Error) => e);
    expect(error).toBeInstanceOf(ForbiddenException);
    expect((error as Error).message).toBe(ACCESS_REVOKED);
    // con una contraseña incorrecta responde como siempre: no revela nada
    await expect(staffLogin('otra-clave')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    // y /auth/me, con una sesión que se colara, tampoco le da el negocio
    await expect(auth.me(staffUserId)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('al reactivarlo vuelve a entrar con la misma contraseña', async () => {
    await members.update(userId, staffMemberId, { active: true });
    const session = jwt.verify<Payload>((await staffLogin()).accessToken);
    expect(await auth.validateSession(session)).not.toBeNull();
  });
});
