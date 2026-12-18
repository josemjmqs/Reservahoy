import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import * as Sentry from '@sentry/nestjs';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { getMembership } from './membership';
import { signSession, type SessionUser } from './session';
import { kindDefaults } from '../business/kind-defaults';
import { kindFeatures } from '../business/kind-features';
import { DEFAULT_DEMO_KIND, type DemoKind } from '../business/demos';
import { SEEN_ORDER } from '../orders/order-status';

const VERIFY_TTL_MS = 24 * 60 * 60 * 1000; // 24 horas
const VERIFY_MAX_PER_HOUR = 3;
export const ACCESS_REVOKED =
  'Tu acceso a este negocio está desactivado. Habla con el dueño.';

// Si otro registro con el mismo correo o slug entra entre la revisión previa y el
// insert, la base lo impide (índice único): se responde 409 en vez de un error 500
function conflictOnDuplicate(e: unknown): never {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
    throw new ConflictException(
      JSON.stringify(e.meta?.target ?? '').includes('email')
        ? 'Ese correo ya está registrado'
        : 'Ese slug ya está en uso',
    );
  }
  throw e;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly notifications: NotificationsService,
  ) {}

  async register(dto: RegisterDto) {
    const [emailTaken, slugTaken] = await Promise.all([
      this.prisma.user.findUnique({ where: { email: dto.email } }),
      this.prisma.business.findUnique({ where: { slug: dto.slug } }),
    ]);
    if (emailTaken)
      throw new ConflictException('Ese correo ya está registrado');
    if (slugTaken) throw new ConflictException('Ese slug ya está en uso');

    const password = await bcrypt.hash(dto.password, 10);
    const verifyToken = randomBytes(32).toString('hex');

    const user = await this.prisma
      .$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { email: dto.email, name: dto.name, password },
        });
        await tx.emailVerificationToken.create({
          data: {
            tokenHash: this.hash(verifyToken),
            expiresAt: new Date(Date.now() + VERIFY_TTL_MS),
            userId: user.id,
          },
        });
        const business = await tx.business.create({
          data: { name: dto.businessName, slug: dto.slug, kind: dto.kind },
        });
        await tx.member.create({
          data: {
            role: 'OWNER',
            newBookingsScope: 'ALL',
            bookable: kindDefaults(dto.kind).ownerBookable,
            displayName: dto.name,
            userId: user.id,
            businessId: business.id,
          },
        });
        return user;
      })
      .catch(conflictOnDuplicate);

    // sin await: el registro no espera al correo
    void this.notifications.emailVerification(
      user.email,
      user.name,
      verifyToken,
    );
    return this.signToken(user.id, user.email, user.sessionVersion);
  }

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    const valid = user && (await bcrypt.compare(dto.password, user.password));
    if (!user || !valid) {
      throw new UnauthorizedException('Credenciales inválidas');
    }
    // Sin membresía activa (lo desactivaron) no entra. Se revisa después de la
    // contraseña para no revelar qué cuentas existen
    await getMembership(this.prisma, user.id).catch((e: unknown) => {
      throw e instanceof ForbiddenException
        ? new ForbiddenException(ACCESS_REVOKED)
        : e;
    });
    return this.signToken(user.id, user.email, user.sessionVersion);
  }

  // La cuenta y su membresía activa (la misma que usa toda la API, con
  // getMembership). Sin membresía activa responde 403 y el panel cierra la sesión
  async me(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true, emailVerifiedAt: true },
    });
    if (!user) throw new UnauthorizedException();
    const m = await getMembership(this.prisma, userId);
    const member = await this.prisma.member.findUniqueOrThrow({
      where: { id: m.memberId },
      select: {
        displayName: true,
        bookable: true,
        business: {
          select: {
            name: true,
            slug: true,
            demo: true,
            kind: true,
            // ¿Vende o vendió productos? Basta con uno de cada cosa
            products: {
              where: { active: true },
              select: { id: true },
              take: 1,
            },
            orders: { where: SEEN_ORDER, select: { id: true }, take: 1 },
          },
        },
      },
    });
    const { products, orders, ...business } = member.business;
    return {
      ...user,
      membership: {
        memberId: m.memberId,
        role: m.role,
        displayName: member.displayName,
        // Si atiende: quien no atiende (el dueño de unas canchas) elige en
        // Horario de quién es el horario
        bookable: member.bookable,
        business: {
          id: m.businessId,
          ...business,
          // Si vende productos (uno activo) o ya tiene pedidos: el panel
          // muestra la pestaña Pedidos y su planilla solo entonces
          // (docs/plan-productos.md, 3c)
          // (en canchas los productos van con el arriendo: sin pedidos)
          sellsProducts:
            orders.length > 0 ||
            (products.length > 0 && kindFeatures(business.kind).productOrders),
        },
      },
    };
  }

  // Solo se guarda el hash del token, nunca el token
  private hash(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  async forgotPassword(email: string) {
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: {
        members: { select: { business: { select: { demo: true } } } },
      },
    });
    // Las cuentas demo no tienen contraseña ni correo real: no se les escribe
    const demo = user?.members.some((m) => m.business.demo) ?? false;
    if (user && !demo) {
      const token = randomBytes(32).toString('hex');
      await this.prisma.passwordResetToken.create({
        data: {
          tokenHash: this.hash(token),
          expiresAt: new Date(Date.now() + 60 * 60 * 1000), // 1 hora
          userId: user.id,
        },
      });
      // sin await: el cliente no espera al correo
      void this.notifications.passwordReset(user.email, user.name, token);
    }
    // Misma respuesta exista o no el correo: no revela qué cuentas existen
    return { ok: true };
  }

  async resetPassword(token: string, password: string) {
    const record = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash: this.hash(token) },
    });
    if (!record || record.usedAt || record.expiresAt < new Date()) {
      throw new BadRequestException('El enlace no es válido o expiró');
    }

    const hashed = await bcrypt.hash(password, 10);
    await this.prisma.$transaction([
      // subir la versión cierra las sesiones abiertas en otros dispositivos
      this.prisma.user.update({
        where: { id: record.userId },
        data: { password: hashed, sessionVersion: { increment: 1 } },
      }),
      // invalida este y cualquier otro enlace pendiente del usuario
      this.prisma.passwordResetToken.updateMany({
        where: { userId: record.userId, usedAt: null },
        data: { usedAt: new Date() },
      }),
      // y los equipos donde se cerró la sesión dejan de recibir avisos push
      // (también este: se vuelven a activar desde Ajustes)
      this.prisma.pushSubscription.deleteMany({
        where: { member: { userId: record.userId } },
      }),
    ]);
    return { ok: true };
  }

  async verifyEmail(token: string) {
    const record = await this.prisma.emailVerificationToken.findUnique({
      where: { tokenHash: this.hash(token) },
      include: { user: { select: { emailVerifiedAt: true } } },
    });
    if (!record) {
      throw new BadRequestException('El enlace no es válido o expiró');
    }
    // Abrir el enlace dos veces no es un error si la cuenta ya quedó verificada
    if (record.user.emailVerifiedAt) return { ok: true };
    if (record.usedAt || record.expiresAt < new Date()) {
      throw new BadRequestException('El enlace no es válido o expiró');
    }

    const now = new Date();
    // Solo quien pasa la cuenta de sin verificar a verificada avisa: abrir el
    // enlace dos veces a la vez no manda dos avisos de negocio nuevo
    const verified = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({
        where: { id: record.userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: now },
      });
      await tx.emailVerificationToken.updateMany({
        where: { userId: record.userId, usedAt: null },
        data: { usedAt: now },
      });
      return count === 1;
    });
    // sin await: confirmar el correo no espera al aviso
    if (verified) void this.announceNewBusiness(record.userId, now);
    return { ok: true };
  }

  // Avisa al equipo de Reservahoy (SUPPORT_EMAIL) que un negocio quedó listo
  // para recibir reservas. Nunca lanza: la cuenta ya quedó verificada
  private async announceNewBusiness(userId: string, verifiedAt: Date) {
    try {
      const owner = await this.prisma.member.findFirst({
        where: {
          userId,
          role: 'OWNER',
          active: true,
          business: { demo: false },
        },
        select: {
          user: { select: { name: true, email: true } },
          business: { select: { name: true, slug: true, createdAt: true } },
        },
      });
      if (!owner?.user) return;
      await this.notifications.newBusiness({
        businessName: owner.business.name,
        businessSlug: owner.business.slug,
        createdAt: owner.business.createdAt,
        verifiedAt,
        ownerName: owner.user.name,
        ownerEmail: owner.user.email,
      });
    } catch (e) {
      Sentry.captureException(e);
    }
  }

  async resendVerification(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException();
    if (user.emailVerifiedAt) return { ok: true, alreadyVerified: true };

    const recent = await this.prisma.emailVerificationToken.count({
      where: {
        userId,
        createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
      },
    });
    if (recent >= VERIFY_MAX_PER_HOUR) {
      throw new HttpException(
        'Ya enviamos varios correos, revisa tu bandeja o intenta en una hora',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const token = randomBytes(32).toString('hex');
    await this.prisma.emailVerificationToken.create({
      data: {
        tokenHash: this.hash(token),
        expiresAt: new Date(Date.now() + VERIFY_TTL_MS),
        userId,
      },
    });
    void this.notifications.emailVerification(user.email, user.name, token);
    return { ok: true, alreadyVerified: false };
  }

  private async signToken(
    userId: string,
    email: string,
    sessionVersion: number,
  ) {
    const accessToken = await signSession(this.jwt, {
      userId,
      email,
      sv: sessionVersion,
    });
    return { accessToken };
  }

  // Lo llama JwtStrategy en cada petición con sesión: el token deja de valer si
  // el usuario ya no existe o si cambió su contraseña después de emitirlo.
  // Los tokens anteriores a sessionVersion no traen sv y cuentan como 0
  async validateSession(payload: {
    sub: string;
    email: string;
    sv?: number;
    iat: number;
  }): Promise<SessionUser | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        sessionVersion: true,
        // Si es una cuenta del negocio demo, JwtAuthGuard solo la deja leer
        members: {
          where: { active: true, business: { demo: true } },
          select: { id: true },
          take: 1,
        },
      },
    });
    const sv = payload.sv ?? 0;
    if (!user || user.sessionVersion !== sv) return null;
    return {
      userId: payload.sub,
      email: payload.email,
      sv,
      iat: payload.iat,
      demo: user.members.length > 0,
    };
  }

  // Entrar al panel de demostración sin contraseña, como el dueño o como la
  // otra cuenta (un profesional; en canchas, recepción) de la demo del rubro
  // (prisma/demos.mts). Esas cuentas solo leen (JwtAuthGuard), así que no hay
  // contraseña que publicar
  async demoLogin(role: 'owner' | 'staff', kind: DemoKind = DEFAULT_DEMO_KIND) {
    const member = await this.prisma.member.findFirst({
      where: {
        active: true,
        role: role === 'owner' ? 'OWNER' : { not: 'OWNER' },
        business: { demo: true, kind },
        user: { isNot: null },
      },
      orderBy: { id: 'asc' },
      select: {
        user: { select: { id: true, email: true, sessionVersion: true } },
      },
    });
    if (!member?.user) {
      throw new NotFoundException('La demostración no está disponible ahora');
    }
    const { id, email, sessionVersion } = member.user;
    return this.signToken(id, email, sessionVersion);
  }
}
