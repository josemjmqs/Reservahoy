import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type PaymentAccount } from '@prisma/client';
import * as Sentry from '@sentry/nestjs';
import { assertOwner, getMembership } from '../auth/membership';
import { hashToken, newToken } from '../auth/one-time-token';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  authorizationUrl,
  exchangeCode,
  MercadoPagoError,
  newVerifier,
  ORDER_TTL_MIN,
  refreshTokens,
  type MercadoPagoApp,
} from './mercado-pago';
import { decryptToken, encryptToken, parseEncryptionKey } from './token-cipher';

// Lo que dura el código de Mercado Pago
export const CONNECT_TTL_MS = 10 * 60 * 1000;
// Los tokens duran 180 días: se renuevan cuando les queda menos de un mes
export const RENEW_BEFORE_MS = 30 * 24 * 60 * 60 * 1000;

const OWNER_ONLY = 'Solo el dueño puede conectar la cuenta de cobros';

// Conexión de cada negocio con su cuenta de Mercado Pago (docs/plan-pagos.md).
// Necesita MP_CLIENT_ID, MP_CLIENT_SECRET y PAYMENTS_ENC_KEY; sin ellas Ajustes
// no muestra el bloque, como los avisos push sin VAPID
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly app: MercadoPagoApp | null;
  private readonly key: Buffer | null;
  // MP_ENABLED=false corta los cobros nuevos (se reserva como sin cobro), pero
  // los ya iniciados se siguen revisando
  private readonly enabled: boolean;
  // Reemplazable en las pruebas, que no llaman a Mercado Pago
  http: typeof fetch = (...args) => fetch(...args);
  // Lo que se hace al desconectar antes de borrar los tokens: anular las
  // orders por pagar (ChargesService.releaseOpenCharges). Se registra desde
  // ChargesService, que depende de este servicio
  private beforeDisconnect: (businessId: string) => Promise<void> = () =>
    Promise.resolve();
  // Al volver a conectar la misma cuenta tras un rechazo: revisar las orders
  // que se podían pagar cuando se cortó (ChargesService.recheckSince)
  private afterReconnect: (businessId: string, since: Date) => Promise<void> =
    () => Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    config: ConfigService,
  ) {
    const clientId = config.get<string>('MP_CLIENT_ID');
    const clientSecret = config.get<string>('MP_CLIENT_SECRET');
    const key = config.get<string>('PAYMENTS_ENC_KEY');
    const frontendUrl =
      config.get<string>('FRONTEND_URL') ?? 'http://localhost:3001';
    this.key = parseEncryptionKey(key);
    this.enabled = config.get<string>('MP_ENABLED') !== 'false';
    if (key && !this.key) {
      this.logger.error(
        'PAYMENTS_ENC_KEY no son 32 bytes en base64: los cobros quedan desactivados',
      );
    }
    this.app =
      clientId && clientSecret
        ? {
            clientId,
            clientSecret,
            redirectUri: `${frontendUrl}/dashboard/settings/mercadopago`,
          }
        : null;
  }

  setBeforeDisconnect(fn: (businessId: string) => Promise<void>) {
    this.beforeDisconnect = fn;
  }

  setAfterReconnect(fn: (businessId: string, since: Date) => Promise<void>) {
    this.afterReconnect = fn;
  }

  // El rol se revisa antes que la configuración: un profesional recibe 403
  private async ownerMembership(userId: string) {
    const m = await getMembership(this.prisma, userId);
    assertOwner(m, OWNER_ONLY);
    return m;
  }

  private setup() {
    if (!this.app || !this.key) {
      throw new ServiceUnavailableException(
        'Los cobros no están disponibles por ahora',
      );
    }
    return { app: this.app, key: this.key };
  }

  // Si se puede empezar un cobro nuevo
  get chargesEnabled() {
    return this.enabled && this.app !== null && this.key !== null;
  }

  // Si una reserva nueva en el negocio se cobra: tiene porcentaje, los cobros
  // están prendidos y la cuenta conectada (no por reconectar). La misma regla
  // para cobrar (ChargesService.quote) y para mostrarlo en la página pública
  async charges(business: {
    id: string;
    depositPercent: number | null;
  }): Promise<boolean> {
    if (business.depositPercent === null || !this.chargesEnabled) return false;
    const account = await this.prisma.paymentAccount.findUnique({
      where: { businessId: business.id },
      select: { accessToken: true },
    });
    return Boolean(account?.accessToken);
  }

  // Token de acceso del negocio para cobrar o revisar un cobro, renovado si
  // hace falta. null si no hay cuenta, si hay que reconectarla o si faltan las
  // claves. Nunca sale de este proceso
  async tokenFor(businessId: string) {
    if (!this.app || !this.key) return null;
    const found = await this.prisma.paymentAccount.findUnique({
      where: { businessId },
    });
    const account = found && (await this.renewIfNeeded(found));
    if (!account?.accessToken) return null;
    return {
      token: decryptToken(this.key, account.accessToken),
      mpUserId: account.mpUserId,
    };
  }

  // Mercado Pago rechazó el token al cobrar (se quitó el permiso): como si se
  // hubiera rechazado al renovar
  async rejectAccount(businessId: string) {
    const { count } = await this.prisma.paymentAccount.updateMany({
      where: { businessId, disconnectedAt: null },
      data: {
        accessToken: null,
        refreshToken: null,
        disconnectedAt: new Date(),
      },
    });
    if (count === 1) void this.afterRejected(businessId);
  }

  // Estado de la conexión para Ajustes. Nunca responde los tokens
  async account(userId: string) {
    const { businessId } = await this.ownerMembership(userId);
    if (!this.app || !this.key) return { available: false, account: null };
    const found = await this.prisma.paymentAccount.findUnique({
      where: { businessId },
    });
    const account = found && (await this.renewIfNeeded(found));
    return {
      available: true,
      account: account && {
        mpUserId: account.mpUserId,
        connectedAt: account.connectedAt,
        // Mercado Pago ya no acepta la conexión: hay que hacerla de nuevo
        needsReconnect: account.disconnectedAt !== null,
      },
    };
  }

  // Empieza la conexión: la página de Mercado Pago donde el dueño autoriza. Una
  // sola a la vez por miembro: empezar otra anula la anterior
  async start(userId: string) {
    const { memberId } = await this.ownerMembership(userId);
    const { app, key } = this.setup();
    const state = newToken();
    const verifier = newVerifier();
    await this.prisma.$transaction([
      this.prisma.paymentConnectAttempt.deleteMany({ where: { memberId } }),
      this.prisma.paymentConnectAttempt.create({
        data: {
          stateHash: hashToken(state),
          verifier: encryptToken(key, verifier),
          expiresAt: new Date(Date.now() + CONNECT_TTL_MS),
          memberId,
        },
      }),
    ]);
    return { url: authorizationUrl(app, state, verifier) };
  }

  // Termina la conexión con lo que Mercado Pago devolvió. Solo el miembro que
  // la empezó (el state es suyo): así nadie le hace conectar otra cuenta
  async connect(userId: string, code: string, state: string) {
    const { memberId, businessId } = await this.ownerMembership(userId);
    const { app, key } = this.setup();
    const attempt = await this.prisma.paymentConnectAttempt.findFirst({
      where: {
        stateHash: hashToken(state),
        memberId,
        expiresAt: { gt: new Date() },
      },
    });
    // De un solo uso: de dos peticiones a la vez sigue solo la que lo borra
    const taken =
      attempt &&
      (await this.prisma.paymentConnectAttempt.deleteMany({
        where: { id: attempt.id },
      }));
    if (!attempt || taken?.count !== 1) {
      throw new BadRequestException(
        'La conexión venció o ya se usó. Vuelve a intentarlo desde Ajustes',
      );
    }

    const tokens = await exchangeCode(
      app,
      code,
      decryptToken(key, attempt.verifier),
      this.http,
    ).catch((e: unknown) => {
      if (e instanceof MercadoPagoError && e.rejected) {
        throw new BadRequestException(
          'Mercado Pago no aceptó la conexión. Vuelve a intentarlo desde Ajustes',
        );
      }
      Sentry.captureException(e);
      throw new ServiceUnavailableException(
        'No pudimos conectar con Mercado Pago. Vuelve a intentarlo en unos minutos',
      );
    });

    const previous = await this.prisma.paymentAccount.findUnique({
      where: { businessId },
      select: { mpUserId: true, disconnectedAt: true },
    });
    const data = {
      mpUserId: tokens.userId,
      accessToken: encryptToken(key, tokens.accessToken),
      refreshToken: encryptToken(key, tokens.refreshToken),
      expiresAt: tokens.expiresAt,
      connectedAt: new Date(),
      disconnectedAt: null,
    };
    await this.prisma.paymentAccount
      .upsert({
        where: { businessId },
        create: { businessId, ...data },
        update: data,
      })
      .catch((e: unknown) => {
        if (
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2002'
        ) {
          throw new ConflictException(
            'Esa cuenta de Mercado Pago ya está conectada a otro negocio',
          );
        }
        throw e;
      });
    // Vuelve la cuenta que Mercado Pago había rechazado: sin token no se supo
    // si se pagó alguna order que estaba abierta. Las de otra cuenta no se
    // pueden consultar (el correo del rechazo ya las listó)
    if (previous?.disconnectedAt && previous.mpUserId === tokens.userId) {
      await this.afterReconnect(businessId, previous.disconnectedAt).catch(
        (e: unknown) => {
          Sentry.captureException(e);
          this.logger.error('Error revisando los pagos al reconectar');
        },
      );
    }
    return { ok: true };
  }

  // Borra los tokens y vuelve al pago en el local: sin cuenta no hay cómo
  // cobrar al reservar. La política se conserva por si vuelve a conectarla
  async disconnect(userId: string) {
    const { businessId } = await this.ownerMembership(userId);
    // Primero se apaga el cobro, así no entran reservas por pagar nuevas. Con
    // los tokens todavía guardados se anulan las orders de las que están por
    // pagar: borrados, un cliente podría pagar después y nadie lo sabría. Si
    // Mercado Pago no responde, lanza 503 y la cuenta sigue conectada
    await this.prisma.business.update({
      where: { id: businessId },
      data: { depositPercent: null },
    });
    await this.beforeDisconnect(businessId);
    // El negocio de nuevo, en la misma transacción que la cuenta: espera a
    // quien esté activando el cobro (BusinessService.assertCanCharge) y lo
    // deja apagado
    await this.prisma.$transaction([
      this.prisma.business.update({
        where: { id: businessId },
        data: { depositPercent: null },
      }),
      this.prisma.paymentAccount.deleteMany({ where: { businessId } }),
    ]);
    return { ok: true };
  }

  private needsRenewal(a: PaymentAccount) {
    return (
      a.refreshToken !== null &&
      a.expiresAt.getTime() - Date.now() < RENEW_BEFORE_MS
    );
  }

  // Renueva los tokens si les queda menos de un mes. Con la fila bloqueada: el
  // token de renovación cambia en cada uso y dos peticiones no pueden usar el
  // mismo. Si Mercado Pago no responde, queda como estaba y se intenta la
  // próxima vez; si lo rechaza, queda por reconectar y se avisa a los dueños
  private async renewIfNeeded(account: PaymentAccount) {
    if (!this.needsRenewal(account)) return account;
    const { app, key } = this.setup();
    let rejected = false;
    const renewed = await this.prisma
      .$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT 1 FROM "PaymentAccount" WHERE "id" = ${account.id} FOR UPDATE`;
          // Otra petición pudo renovarla o desconectarla mientras se esperaba
          const current = await tx.paymentAccount.findUnique({
            where: { id: account.id },
          });
          if (!current?.refreshToken || !this.needsRenewal(current)) {
            return current;
          }
          const tokens = await refreshTokens(
            app,
            decryptToken(key, current.refreshToken),
            this.http,
          ).catch((e: unknown) => {
            if (e instanceof MercadoPagoError && e.rejected) return null;
            throw e;
          });
          rejected = tokens === null;
          return tx.paymentAccount.update({
            where: { id: account.id },
            data: tokens
              ? {
                  accessToken: encryptToken(key, tokens.accessToken),
                  refreshToken: encryptToken(key, tokens.refreshToken),
                  expiresAt: tokens.expiresAt,
                }
              : {
                  accessToken: null,
                  refreshToken: null,
                  disconnectedAt: new Date(),
                },
          });
        },
        // Más que lo que se espera a Mercado Pago (10 s)
        { timeout: 20_000, maxWait: 20_000 },
      )
      .catch((e: unknown) => {
        Sentry.captureException(e);
        this.logger.warn('No se pudo renovar una cuenta de Mercado Pago');
        rejected = false;
        return account;
      });
    if (rejected) void this.afterRejected(account.businessId);
    return renewed;
  }

  // Sin conexión no se puede cobrar: el negocio vuelve al pago en el local (así
  // sigue recibiendo reservas) y se avisa a los dueños, con las reservas cuya
  // order todavía se podía pagar: sin token, Reservahoy no sabrá si alguna se
  // pagó hasta que se conecte de nuevo la misma cuenta (afterReconnect), y
  // esas horas se liberan al vencer. Nunca lanza
  private async afterRejected(businessId: string) {
    try {
      await this.prisma.business.update({
        where: { id: businessId },
        data: { depositPercent: null },
      });
      Sentry.captureMessage('Mercado Pago rechazó la conexión de un negocio');
      const open = await this.prisma.payment.findMany({
        where: {
          businessId,
          orderId: { not: null },
          status: { in: ['PENDING', 'EXPIRED', 'CANCELLED'] },
          createdAt: { gte: new Date(Date.now() - ORDER_TTL_MIN * 60_000) },
        },
        // Las reservas por su hora; los pedidos (sin hora), por cuándo se
        // pidieron
        orderBy: [{ booking: { startsAt: 'asc' } }, { createdAt: 'asc' }],
        select: {
          amount: true,
          business: { select: { timezone: true } },
          booking: {
            select: {
              startsAt: true,
              member: { select: { displayName: true } },
              customer: { select: { name: true, email: true, phone: true } },
              items: {
                orderBy: { position: 'asc' },
                select: { service: { select: { name: true } } },
              },
            },
          },
          productOrder: {
            select: {
              customer: { select: { name: true, email: true, phone: true } },
              items: {
                orderBy: { position: 'asc' },
                select: {
                  quantity: true,
                  product: { select: { name: true } },
                },
              },
            },
          },
        },
      });
      const unpaidOrders = open.flatMap(({ amount, productOrder: o }) =>
        o
          ? [
              {
                amount,
                products: o.items.map((i) => ({
                  name: i.product.name,
                  quantity: i.quantity,
                })),
                customerName: o.customer.name,
                customerEmail: o.customer.email,
                customerPhone: o.customer.phone,
              },
            ]
          : [],
      );
      const unpaid = open.flatMap(({ amount, business, booking }) =>
        booking
          ? [
              {
                amount,
                timezone: business.timezone,
                startsAt: booking.startsAt,
                serviceName: booking.items
                  .map((i) => i.service.name)
                  .join(' + '),
                memberName: booking.member.displayName,
                customerName: booking.customer.name,
                customerEmail: booking.customer.email,
                customerPhone: booking.customer.phone,
              },
            ]
          : [],
      );
      const owners = await this.prisma.member.findMany({
        where: {
          businessId,
          role: 'OWNER',
          active: true,
          userId: { not: null },
        },
        select: {
          displayName: true,
          user: { select: { email: true } },
          business: { select: { name: true } },
        },
      });
      await Promise.all(
        owners.map((o) =>
          this.notifications.paymentAccountDisconnected({
            to: o.user!.email,
            recipientName: o.displayName,
            businessName: o.business.name,
            unpaid,
            unpaidOrders,
          }),
        ),
      );
    } catch (e) {
      Sentry.captureException(e);
      this.logger.error('Error avisando la desconexión de Mercado Pago');
    }
  }
}
