import {
  ConflictException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type Payment, type PaymentStatus } from '@prisma/client';
import * as Sentry from '@sentry/nestjs';
import { agendaDate } from '../agenda/agenda-day';
import { businessHours } from '../agenda/business-hours';
import { NotificationsService } from '../notifications/notifications.service';
import {
  cancelOrder,
  createOrder,
  getOrder,
  MercadoPagoError,
  ORDER_TTL_MIN,
  verifyWebhook,
  type MercadoPagoOrder,
  type WebhookSignature,
} from '../payments/mercado-pago';
import { PaymentsService } from '../payments/payments.service';
import { PrismaService } from '../prisma/prisma.service';

// La order vence a los 15 minutos (ORDER_TTL_MIN) y la hora se retiene 20:
// así alcanza a llegar el pago hecho en el último minuto (docs/plan-pagos.md)
export { ORDER_TTL_MIN };
export const HOLD_MS = 20 * 60 * 1000;
// Si Mercado Pago no responde al vencer: 3 reintentos en 5 minutos y después
// se libera la hora igual
export const RELEASE_RETRIES = 3;
export const RELEASE_RETRY_MS = 100_000;

const UNAVAILABLE =
  'No pudimos conectar con Mercado Pago. Intenta de nuevo en unos minutos';

// Mercado Pago no acepta pagos de menos de $1.000 en Chile (con ningún medio:
// tarjetas, débito ni dinero en cuenta; su ayuda, "monto mínimo y máximo que
// puedo pagar", revisada el 5 de diciembre de 2026)
export const MIN_CHARGE = 1000;

// Lo que suma una reserva: cada servicio con su precio (null si no tiene) y
// cada producto por su cantidad (docs/plan-productos.md). Igual que
// bookingAmounts en lib/payments.ts del frontend
export function bookingAmounts(
  servicePrices: (number | null)[],
  products: { price: number; quantity: number }[],
): (number | null)[] {
  return [...servicePrices, ...products.map((p) => p.price * p.quantity)];
}

// Lo que se paga al reservar: el porcentaje sobre la suma de los servicios con
// precio (los que no tienen no suman) y los productos (bookingAmounts),
// redondeado al peso. Un abono menor que
// MIN_CHARGE sube a MIN_CHARGE, y si la reserva entera cuesta menos, no se
// cobra nada en línea (amount 0: se paga en el local), porque Mercado Pago lo
// rechazaría y la hora quedaría retenida sin que nadie pueda pagarla
export function depositFor(prices: (number | null)[], percent: number) {
  const total = prices.reduce<number>((sum, p) => sum + (p ?? 0), 0);
  if (total < MIN_CHARGE) return { total, amount: 0 };
  const amount = Math.round((total * percent) / 100);
  return { total, amount: Math.max(amount, MIN_CHARGE) };
}

export interface Quote {
  amount: number;
  total: number;
  policyText: string;
}

// De quién es un pago: una reserva o un pedido de productos (el CHECK
// payment_one_owner de la base exige exactamente uno)
export type PaymentOwner = { bookingId: string } | { productOrderId: string };

// El cobro de una reserva o de un pedido en Mercado Pago (docs/plan-pagos.md y
// docs/plan-cobro-pedidos.md). La reserva o el pedido queda por pagar
// (PENDING; una reserva así ocupa la hora) hasta saber del pago, por
// cualquiera de estos caminos, que terminan en el mismo `apply`:
// - el aviso de Mercado Pago (`webhook`, POST /payments/webhook)
// - el cliente vuelve de Mercado Pago (`sync`, desde /pago)
// - vence la hora retenida (`expire`, con un temporizador por pago y una
//   revisión al arrancar): antes de liberarla se cancela la order, y si justo
//   se pagó, se confirma
// Nunca se confía en lo que llega: se consulta la order. Confirmar es un
// updateMany condicional, así que con dos procesos (un despliegue) los correos
// salen una sola vez
@Injectable()
export class ChargesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChargesService.name);
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly returnUrl: string;
  // Clave secreta de los avisos de la aplicación de Mercado Pago
  private readonly webhookSecret: string | null;
  // Los correos de una reserva confirmada (BookingsService.announce). Se
  // registra desde BookingsService para no depender uno del otro
  private announce: (bookingId: string) => Promise<void> = () =>
    Promise.resolve();
  // Los avisos de un pedido nuevo (OrderNoticesService.received), registrados
  // desde PublicOrdersService
  private announceOrder: (orderId: string) => Promise<void> = () =>
    Promise.resolve();

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly notifications: NotificationsService,
    config: ConfigService,
  ) {
    const frontendUrl =
      config.get<string>('FRONTEND_URL') ?? 'http://localhost:3001';
    this.returnUrl = `${frontendUrl}/pago`;
    this.webhookSecret = config.get<string>('MP_WEBHOOK_SECRET') || null;
    payments.setBeforeDisconnect((businessId) =>
      this.releaseOpenCharges(businessId),
    );
    payments.setAfterReconnect((businessId, since) =>
      this.recheckSince(businessId, since),
    );
  }

  setAnnouncer(announce: (bookingId: string) => Promise<void>) {
    this.announce = announce;
  }

  setOrderAnnouncer(announce: (orderId: string) => Promise<void>) {
    this.announceOrder = announce;
  }

  onModuleInit() {
    void this.resume().catch((e: unknown) => {
      Sentry.captureException(e);
      this.logger.error('No se pudieron revisar los pagos pendientes');
    });
  }

  onModuleDestroy() {
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  // Al arrancar (o tras un despliegue) se retoman los pagos pendientes: los
  // vencidos se revisan enseguida
  async resume() {
    const pending = await this.prisma.payment.findMany({
      where: { status: 'PENDING' },
      select: { id: true, expiresAt: true },
    });
    for (const p of pending) this.schedule(p.id, p.expiresAt);
  }

  // Si la reserva se cobra y cuánto. null: se reserva como siempre (sin cobro
  // configurado, cobros apagados, sin cuenta conectada o nada que cobrar)
  async quote(
    business: {
      id: string;
      depositPercent: number | null;
      paymentPolicy: string | null;
    },
    prices: (number | null)[],
  ): Promise<Quote | null> {
    if (!(await this.payments.charges(business))) return null;
    const { total, amount } = depositFor(prices, business.depositPercent!);
    if (amount <= 0) return null;
    return { amount, total, policyText: business.paymentPolicy ?? '' };
  }

  // Una sola reserva por pagar por correo y negocio: si vuelve a reservar
  // (otra hora, otros servicios), la anterior se suelta. Lo mismo con los
  // pedidos (`of`), cada uno por su lado: pedir no suelta una reserva
  async releaseCustomerPending(
    businessId: string,
    email: string,
    of: 'booking' | 'order' = 'booking',
  ) {
    const customer = { customer: { email } };
    const pending = await this.prisma.payment.findMany({
      where: {
        businessId,
        status: 'PENDING',
        ...(of === 'booking'
          ? { booking: customer }
          : { productOrder: customer }),
      },
    });
    for (const payment of pending) {
      await this.releasePayment(payment);
      await this.prisma.$transaction((tx) => cancelUnpaid(tx, payment));
    }
  }

  // Crea la order de una reserva recién guardada y responde dónde pagar. Fuera
  // de la transacción de la reserva: nunca una llamada externa adentro. Si
  // Mercado Pago falla, la reserva se cancela y no se reserva (503)
  async start(paymentId: string): Promise<string> {
    const payment = await this.prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
      include: { business: { select: { name: true } } },
    });
    try {
      const access = await this.payments.tokenFor(payment.businessId);
      if (!access) throw new MercadoPagoError(null, false);
      const order = await createOrder(
        access.token,
        {
          reference: payment.id,
          amount: payment.amount,
          title: `${payment.productOrderId ? 'Pedido' : 'Reserva'} en ${payment.business.name}`,
          expiresInMin: ORDER_TTL_MIN,
          returnUrl: this.returnUrl,
        },
        this.payments.http,
      );
      if (!order.checkoutUrl) throw new MercadoPagoError(null, false);
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { orderId: order.id, checkoutUrl: order.checkoutUrl },
      });
      this.schedule(payment.id, payment.expiresAt);
      return order.checkoutUrl;
    } catch (e) {
      if (e instanceof MercadoPagoError && e.rejected) {
        await this.payments.rejectAccount(payment.businessId);
      } else {
        Sentry.captureException(e);
      }
      await this.close(payment.id);
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
  }

  // Aviso de Mercado Pago (POST /payments/webhook): solo dice qué order mirar.
  // Lo que trae no se usa: se consulta la order con el token del negocio. Sin
  // la clave secreta responde 503 (Mercado Pago reintenta durante horas) y con
  // una firma que no coincide, 401. Un aviso de otro tipo o de una order que
  // no es nuestra responde 200 sin hacer nada. Si Mercado Pago no responde al
  // consultar, 503 para que vuelva a avisar. Un aviso repetido (o reenviado
  // por un tercero) solo vuelve a consultar: por eso no se mira el ts
  async webhook(type: string | undefined, s: WebhookSignature) {
    if (!this.webhookSecret) {
      this.logger.warn('MP_WEBHOOK_SECRET no configurada: aviso ignorado');
      throw new ServiceUnavailableException();
    }
    if (!verifyWebhook(this.webhookSecret, s)) {
      throw new UnauthorizedException();
    }
    if (type !== 'order') return;
    const payment = await this.prisma.payment.findFirst({
      where: { orderId: { equals: s.dataId, mode: 'insensitive' } },
      select: { id: true },
    });
    if (!payment) return;
    try {
      await this.sync(payment.id, true);
    } catch (e) {
      if (!(e instanceof MercadoPagoError)) throw e;
      throw new ServiceUnavailableException();
    }
  }

  // El cliente volvió de Mercado Pago, o pregunta cómo va su pago, o llegó un
  // aviso (también de una devolución o un contracargo: el aviso de la order
  // cubre todo cambio en ella). Responde el estado del pago después de revisar. Si Mercado Pago no responde, responde
  // el de antes (o lanza, con `strict`: el aviso pide que se lo repitan)
  async sync(paymentId: string, strict = false): Promise<PaymentStatus | null> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
    });
    if (!payment) return null;
    if (!payment.orderId) return payment.status;
    if (!isOpen(payment.status) && !isPaid(payment.status)) {
      return payment.status;
    }
    const access = await this.payments.tokenFor(payment.businessId);
    if (!access) return payment.status;
    try {
      const order = await getOrder(
        access.token,
        payment.orderId,
        this.payments.http,
      );
      return isOpen(payment.status)
        ? await this.apply(payment, order, access.mpUserId)
        : await this.settle(payment, order, access.mpUserId);
    } catch (e) {
      if (e instanceof MercadoPagoError) {
        if (e.rejected) {
          await this.payments.rejectAccount(payment.businessId);
          return payment.status;
        }
        this.logger.warn('No se pudo revisar un pago en Mercado Pago');
        if (strict) throw e;
        return payment.status;
      }
      throw e;
    }
  }

  // La reserva o el pedido se cancela antes de pagar (el cliente con su
  // enlace o el negocio). Primero la order, para que ya no se pueda pagar; la
  // reserva o el pedido lo cancela quien llama. Si justo se pagó, queda
  // pagado: se cancela uno pagado y el negocio devuelve según su política
  async release(owner: PaymentOwner) {
    const payment = await this.prisma.payment.findUnique({ where: owner });
    if (payment) await this.releasePayment(payment);
  }

  private async releasePayment(payment: Payment) {
    if (payment.status !== 'PENDING') return;
    this.clear(payment.id);
    const access = payment.orderId
      ? await this.payments.tokenFor(payment.businessId)
      : null;
    if (access && payment.orderId) {
      const paid = await this.cancelOrPaid(payment.orderId, access.token).catch(
        (e: unknown) => {
          // La order vence sola a los 15 minutos; un pago que llegue después
          // queda sin reserva (UNMATCHED)
          this.logger.warn('No se pudo cancelar una order en Mercado Pago');
          if (e instanceof MercadoPagoError && e.rejected) {
            void this.payments.rejectAccount(payment.businessId);
          }
          return null;
        },
      );
      if (paid) {
        await this.apply(payment, paid, access.mpUserId);
        return;
      }
    }
    await this.prisma.payment.updateMany({
      where: { id: payment.id, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
  }

  // El negocio desconecta su cuenta de Mercado Pago (PaymentsService.disconnect):
  // antes de que se borren los tokens se anulan las orders de sus reservas por
  // pagar, porque sin token un pago que llegara después no se sabría (el aviso
  // no se puede consultar) y la reserva vencería sin que nadie se enterara. La
  // hora se libera como al vencer; si justo se pagó, se confirma y avisa como
  // siempre. Dos vueltas: una reserva que ya tenía el cobro calculado puede
  // crear su order mientras tanto (si la crea después de borrar los tokens,
  // falla y no se reserva: 503). Si Mercado Pago no responde, lanza 503 y la
  // cuenta sigue conectada para intentarlo de nuevo; si rechaza el token, ya
  // no hay cómo anularlas y se sigue (queda por reconectar)
  async releaseOpenCharges(businessId: string) {
    const done: string[] = [];
    for (let round = 0; round < 2; round++) {
      const open = await this.prisma.payment.findMany({
        where: {
          businessId,
          status: 'PENDING',
          orderId: { not: null },
          id: { notIn: done },
        },
      });
      if (open.length === 0) return;
      const access = await this.payments.tokenFor(businessId);
      if (!access) return;
      for (const payment of open) {
        done.push(payment.id);
        let paid: MercadoPagoOrder | null;
        try {
          paid = await this.cancelOrPaid(payment.orderId!, access.token);
        } catch (e) {
          if (!(e instanceof MercadoPagoError)) throw e;
          if (e.rejected) {
            await this.payments.rejectAccount(businessId);
            return;
          }
          this.logger.warn('No se pudo anular una order al desconectar');
          throw new ServiceUnavailableException(UNAVAILABLE);
        }
        if (paid) await this.apply(payment, paid, access.mpUserId);
        else await this.close(payment.id);
      }
    }
  }

  // Mercado Pago rechazó el token (PaymentsService.rejectAccount) y el dueño
  // conectó de nuevo la misma cuenta: las orders que se podían pagar cuando se
  // cortó (creadas desde ORDER_TTL_MIN antes) se revisan, porque sin token no
  // se supo si alguna se pagó. Un pago que llegó recupera la reserva o queda
  // sin reserva y avisa, como siempre (sync). Si Mercado Pago no responde, se
  // sigue con las demás
  async recheckSince(businessId: string, since: Date) {
    const unknown = await this.prisma.payment.findMany({
      where: {
        businessId,
        orderId: { not: null },
        status: { in: ['PENDING', 'EXPIRED', 'CANCELLED'] },
        createdAt: { gte: new Date(since.getTime() - ORDER_TTL_MIN * 60_000) },
      },
      select: { id: true },
    });
    for (const p of unknown) await this.sync(p.id);
  }

  // El negocio confirma una reserva sin el pago ("Confirmar sin pago" en la
  // Agenda, o reactivar una que se canceló sin pagar): el pago queda WAIVED.
  // Si está por pagar, primero se cancela la order, como al vencer; si justo
  // se pagó, queda pagada y confirmada como siempre. Si no se pudo cancelar,
  // se confirma igual: un pago que llegue después la deja pagada (apply).
  // Responde null si la reserva no tiene un pago sin hacer (quien llama sigue
  // como siempre) y si no, cómo quedó la reserva. Solo una por pagar que pasa
  // a confirmada manda los correos de reserva nueva, una vez
  async confirmUnpaid(
    bookingId: string,
    retried = false,
  ): Promise<'CONFIRMED' | null> {
    const payment = await this.prisma.payment.findUnique({
      where: { bookingId },
    });
    if (!payment || !isOpen(payment.status) || payment.status === 'WAIVED') {
      return null;
    }
    if (payment.status === 'PENDING') {
      this.clear(payment.id);
      const access = payment.orderId
        ? await this.payments.tokenFor(payment.businessId)
        : null;
      if (access && payment.orderId) {
        const paid = await this.cancelOrPaid(
          payment.orderId,
          access.token,
        ).catch((e: unknown) => {
          this.logger.warn('No se pudo cancelar una order en Mercado Pago');
          if (e instanceof MercadoPagoError && e.rejected) {
            void this.payments.rejectAccount(payment.businessId);
          }
          return null;
        });
        if (paid) {
          await this.apply(payment, paid, access.mpUserId);
          return 'CONFIRMED';
        }
      }
    }
    let announce = false;
    try {
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.payment.updateMany({
          where: { id: payment.id, status: payment.status },
          data: { status: 'WAIVED' },
        });
        // Otro camino lo cambió mientras tanto (se pagó, venció): se vuelve
        // a mirar desde el principio
        if (count !== 1) throw new Changed();
        const booking = await tx.booking.updateMany({
          where: { id: bookingId, status: { in: ['PENDING', 'CANCELLED'] } },
          data: { status: 'CONFIRMED' },
        });
        announce = booking.count === 1 && payment.status === 'PENDING';
      });
    } catch (e) {
      if (e instanceof Changed && !retried) {
        return this.confirmUnpaid(bookingId, true);
      }
      if (e instanceof Changed) {
        throw new ConflictException('La reserva cambió; vuelve a intentarlo');
      }
      if (isOverlap(e)) {
        throw new ConflictException('Esa hora ya fue tomada por otra reserva');
      }
      throw e;
    }
    if (announce) await this.announce(bookingId);
    return 'CONFIRMED';
  }

  // Venció la hora retenida: si se pagó, se confirma; si no, se cancela la
  // order y recién entonces se libera la hora
  async expire(paymentId: string, attempt = 0): Promise<void> {
    this.timers.delete(paymentId);
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
    });
    if (!payment || payment.status !== 'PENDING') return;
    // Sin order (falló al crearla) o sin cómo revisarla: se libera
    const access = payment.orderId
      ? await this.payments.tokenFor(payment.businessId)
      : null;
    if (!access || !payment.orderId) {
      await this.close(payment.id);
      return;
    }
    try {
      const paid = await this.cancelOrPaid(payment.orderId, access.token);
      if (paid) {
        await this.apply(payment, paid, access.mpUserId);
        return;
      }
      await this.close(payment.id);
    } catch (e) {
      if (e instanceof MercadoPagoError && e.rejected) {
        await this.payments.rejectAccount(payment.businessId);
      } else if (attempt < RELEASE_RETRIES) {
        this.schedule(
          payment.id,
          new Date(Date.now() + RELEASE_RETRY_MS),
          attempt + 1,
        );
        return;
      } else {
        Sentry.captureException(e);
      }
      await this.close(payment.id);
    }
  }

  // Cancela la order si no está pagada. Responde la order si estaba pagada
  // (o se pagó justo al cancelar), y null si ya no se puede pagar
  private async cancelOrPaid(orderId: string, token: string) {
    const http = this.payments.http;
    const order = await getOrder(token, orderId, http);
    if (order.status === 'processed') return order;
    if (order.status !== 'created' && order.status !== 'action_required') {
      return null;
    }
    try {
      await cancelOrder(token, orderId, http);
      return null;
    } catch (e) {
      if (!(e instanceof MercadoPagoError)) throw e;
      if (e.code === 'order_already_canceled') return null;
      if (e.code !== 'cannot_cancel_order') throw e;
      // Se pagó mientras tanto
      const again = await getOrder(token, orderId, http);
      if (again.status === 'processed') return again;
      throw e;
    }
  }

  // Lo que dice Mercado Pago de la order. Solo una order pagada cambia algo, y
  // solo si es de este pago, por este monto, en pesos y a la cuenta del negocio
  private async apply(
    payment: Payment,
    order: MercadoPagoOrder,
    mpUserId: string,
  ): Promise<PaymentStatus> {
    if (order.status !== 'processed') return payment.status;
    if (!matches(payment, order, mpUserId)) return payment.status;
    this.clear(payment.id);
    const paid = { providerPaymentId: order.paymentId, paidAt: new Date() };

    // Reserva PENDING → CONFIRMED, pedido PENDING → NEW (recién ahí el
    // negocio lo ve), y los avisos de algo nuevo
    if (payment.status === 'PENDING') {
      const confirmed = await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.payment.updateMany({
          where: { id: payment.id, status: 'PENDING' },
          data: { status: 'APPROVED', ...paid },
        });
        if (count !== 1) return false;
        return confirm(tx, payment, 'PENDING');
      });
      if (confirmed) await this.announceOwner(payment);
      return this.statusOf(payment.id);
    }

    // Se pagó una reserva que el negocio ya había confirmado sin el pago:
    // queda pagada, sin correos (ya se avisó al confirmarla). Si después la
    // cancelaron, es un pago sin reserva, como abajo
    if (payment.status === 'WAIVED') {
      const { count } = await this.prisma.payment.updateMany({
        where: {
          id: payment.id,
          status: 'WAIVED',
          booking: { status: { in: ['CONFIRMED', 'COMPLETED', 'NO_SHOW'] } },
        },
        data: { status: 'APPROVED', ...paid },
      });
      if (count === 1) return this.statusOf(payment.id);
    }

    // Se pagó después de vencer: se intenta recuperar la reserva (otra pudo
    // tomar la hora) o el pedido (que no compite con nada)
    if (payment.status === 'EXPIRED') {
      try {
        const revived = await this.prisma.$transaction(async (tx) => {
          const { count } = await tx.payment.updateMany({
            where: { id: payment.id, status: 'EXPIRED' },
            data: { status: 'APPROVED', ...paid },
          });
          if (count !== 1) return false;
          if (!(await confirm(tx, payment, 'CANCELLED'))) {
            throw new NotRevived();
          }
          return true;
        });
        if (revived) await this.announceOwner(payment);
        return this.statusOf(payment.id);
      } catch (e) {
        if (!(e instanceof NotRevived) && !isOverlap(e)) throw e;
      }
    }

    // Pagó, pero la hora ya la tomó otro o una persona canceló la reserva: el
    // negocio devuelve el pago. Solo quien lo marca avisa, una vez
    const { count } = await this.prisma.payment.updateMany({
      where: {
        id: payment.id,
        status: { in: ['PENDING', 'EXPIRED', 'CANCELLED', 'WAIVED'] },
      },
      data: { status: 'UNMATCHED', ...paid },
    });
    if (count === 1) {
      Sentry.captureMessage(
        payment.bookingId
          ? 'Pago de una reserva que no se pudo confirmar'
          : 'Pago de un pedido que ya se había cancelado',
      );
      void this.notifyUnmatched(
        payment.id,
        payment.status === 'CANCELLED' || payment.status === 'WAIVED'
          ? 'cancelled'
          : 'taken',
      );
    }
    return this.statusOf(payment.id);
  }

  // Un pago ya hecho (pagado, o pagado sin reserva) que cambió en Mercado Pago:
  // el negocio lo devolvió entero (REFUNDED, ya no cambia: se deja de
  // consultar), una parte (sigue igual, con refundedAmount) o el cliente lo
  // desconoció con su banco (CHARGED_BACK). Un contracargo se disputa: si el
  // negocio la gana (reimbursed), el dinero vuelve a él y queda pagado
  private async settle(
    payment: Payment,
    order: MercadoPagoOrder,
    mpUserId: string,
  ): Promise<PaymentStatus> {
    if (!matches(payment, order, mpUserId)) return payment.status;
    const status: PaymentStatus =
      order.status === 'refunded'
        ? 'REFUNDED'
        : order.status === 'charged_back' && order.statusDetail !== 'reimbursed'
          ? 'CHARGED_BACK'
          : payment.status === 'CHARGED_BACK'
            ? 'APPROVED'
            : payment.status;
    const refundedAmount =
      order.status === 'refunded'
        ? payment.amount
        : Math.min(order.refundedAmount, payment.amount);
    if (
      status === payment.status &&
      refundedAmount === payment.refundedAmount
    ) {
      return payment.status;
    }
    // Solo desde el estado leído: dos avisos al mismo tiempo no se pisan
    await this.prisma.payment.updateMany({
      where: { id: payment.id, status: payment.status },
      data: { status, refundedAmount },
    });
    return this.statusOf(payment.id);
  }

  // Pagó sin reserva o sin pedido: correo al cliente y a los dueños (con los
  // datos del cliente, para que le devuelvan el pago o le den otra hora).
  // Nunca lanza
  private async notifyUnmatched(
    paymentId: string,
    reason: UnmatchedReason,
  ): Promise<void> {
    try {
      const payment = await this.prisma.payment.findUniqueOrThrow({
        where: { id: paymentId },
        select: {
          amount: true,
          paidAt: true,
          businessId: true,
          business: { select: { name: true, timezone: true, phone: true } },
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
      const { booking, business } = payment;
      const owners = () =>
        this.prisma.member.findMany({
          where: {
            businessId: payment.businessId,
            role: 'OWNER',
            active: true,
            userId: { not: null },
          },
          select: { displayName: true, user: { select: { email: true } } },
        });
      if (!booking) {
        // Un pedido: solo queda sin pedido si alguien lo canceló antes del
        // pago (uno vencido se recupera), así que no hay motivo que elegir
        const { customer, items } = payment.productOrder!;
        const common = {
          businessName: business.name,
          customerName: customer.name,
          products: items.map((i) => ({
            name: i.product.name,
            quantity: i.quantity,
          })),
          amount: payment.amount,
        };
        void this.notifications.unmatchedOrderPaymentForCustomer({
          ...common,
          to: customer.email,
          businessPhone: business.phone,
        });
        for (const o of await owners()) {
          void this.notifications.unmatchedOrderPaymentForOwner({
            ...common,
            to: o.user!.email,
            recipientName: o.displayName,
            customerEmail: customer.email,
            customerPhone: customer.phone,
          });
        }
        return;
      }
      const common = {
        businessName: business.name,
        customerName: booking.customer.name,
        serviceName: booking.items.map((i) => i.service.name).join(' + '),
        startsAt: booking.startsAt,
        timezone: business.timezone,
        amount: payment.amount,
        reason,
      };
      void this.notifications.unmatchedPaymentForCustomer({
        ...common,
        to: booking.customer.email,
        businessPhone: business.phone,
      });
      const day = agendaDate(
        booking.startsAt,
        business.timezone,
        await businessHours(this.prisma, payment.businessId),
      );
      for (const o of await owners()) {
        void this.notifications.unmatchedPaymentForOwner({
          ...common,
          agendaDate: day,
          to: o.user!.email,
          recipientName: o.displayName,
          memberName: booking.member.displayName,
          customerEmail: booking.customer.email,
          customerPhone: booking.customer.phone,
        });
      }
    } catch (e) {
      Sentry.captureException(e);
      this.logger.error('Error avisando un pago sin reserva');
    }
  }

  // Una reserva pagada se canceló sin que lo hiciera un dueño: el cliente con
  // su enlace (memberId null) o un profesional. Correo a los dueños con lo
  // pagado, porque la devolución la hacen ellos desde Mercado Pago. Solo las
  // pagadas; el aviso de cualquier cancelación sigue pendiente. Nunca lanza
  async notifyPaidCancellation(
    bookingId: string,
    memberId: string | null,
  ): Promise<void> {
    try {
      const payment = await this.prisma.payment.findUnique({
        where: { bookingId },
        select: {
          status: true,
          amount: true,
          policyText: true,
          businessId: true,
          business: { select: { name: true, timezone: true } },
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
        },
      });
      // Uno de un pedido lo avisa OrderNoticesService
      if (payment?.status !== 'APPROVED' || !payment.booking) return;
      const by = memberId
        ? await this.prisma.member.findUnique({
            where: { id: memberId },
            select: { displayName: true },
          })
        : null;
      const owners = await this.prisma.member.findMany({
        where: {
          businessId: payment.businessId,
          role: 'OWNER',
          active: true,
          userId: { not: null },
        },
        select: { displayName: true, user: { select: { email: true } } },
      });
      const { business } = payment;
      const booking = payment.booking;
      const day = agendaDate(
        booking.startsAt,
        business.timezone,
        await businessHours(this.prisma, payment.businessId),
      );
      for (const o of owners) {
        void this.notifications.paidBookingCancelledForOwner({
          to: o.user!.email,
          recipientName: o.displayName,
          businessName: business.name,
          customerName: booking.customer.name,
          customerEmail: booking.customer.email,
          customerPhone: booking.customer.phone,
          serviceName: booking.items.map((i) => i.service.name).join(' + '),
          memberName: booking.member.displayName,
          startsAt: booking.startsAt,
          timezone: business.timezone,
          agendaDate: day,
          amount: payment.amount,
          policy: payment.policyText,
          cancelledBy: by?.displayName ?? (memberId ? 'Un profesional' : null),
        });
      }
    } catch (e) {
      Sentry.captureException(e);
      this.logger.error('Error avisando la cancelación de una reserva pagada');
    }
  }

  private announceOwner(payment: Payment) {
    return payment.bookingId
      ? this.announce(payment.bookingId)
      : this.announceOrder(payment.productOrderId!);
  }

  private async statusOf(paymentId: string) {
    const p = await this.prisma.payment.findUniqueOrThrow({
      where: { id: paymentId },
      select: { status: true },
    });
    return p.status;
  }

  // Cierra un pago que no se hizo: libera la hora de su reserva, o cancela
  // su pedido sin avisos (el negocio nunca lo vio)
  private async close(paymentId: string) {
    this.clear(paymentId);
    await this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: paymentId },
      });
      const { count } = await tx.payment.updateMany({
        where: { id: paymentId, status: 'PENDING' },
        data: { status: 'EXPIRED' },
      });
      if (count === 1) await cancelUnpaid(tx, payment);
    });
  }

  private schedule(paymentId: string, at: Date, attempt = 0) {
    this.clear(paymentId);
    const timer = setTimeout(
      () => {
        void this.expire(paymentId, attempt).catch((e: unknown) => {
          Sentry.captureException(e);
          this.logger.error('Error al vencer un pago');
        });
      },
      Math.max(0, at.getTime() - Date.now()),
    );
    // No mantiene vivo el proceso (ni las pruebas)
    timer.unref();
    this.timers.set(paymentId, timer);
  }

  private clear(paymentId: string) {
    const timer = this.timers.get(paymentId);
    if (timer) clearTimeout(timer);
    this.timers.delete(paymentId);
  }
}

class NotRevived extends Error {}
class Changed extends Error {}

// Lo que depende de quién es el pago, en un solo lugar
// (docs/plan-cobro-pedidos.md, "Código"). Cada cambio es condicional: solo
// pasa desde el estado esperado, y responde si pasó

// Se pagó: la reserva queda confirmada y el pedido recibido (NEW), desde por
// pagar o, si el pago llegó después de vencer, desde cancelado
async function confirm(
  tx: Prisma.TransactionClient,
  payment: Payment,
  from: 'PENDING' | 'CANCELLED',
) {
  if (payment.bookingId) {
    const { count } = await tx.booking.updateMany({
      where: { id: payment.bookingId, status: from },
      data: { status: 'CONFIRMED' },
    });
    return count === 1;
  }
  const { count } = await tx.order.updateMany({
    where: { id: payment.productOrderId!, status: from },
    data: { status: 'NEW', closedAt: null },
  });
  return count === 1;
}

// No se pagó: la reserva o el pedido por pagar se cancela
async function cancelUnpaid(tx: Prisma.TransactionClient, payment: Payment) {
  if (payment.bookingId) {
    await tx.booking.updateMany({
      where: { id: payment.bookingId, status: 'PENDING' },
      data: { status: 'CANCELLED' },
    });
    return;
  }
  await tx.order.updateMany({
    where: { id: payment.productOrderId!, status: 'PENDING' },
    data: { status: 'CANCELLED', closedAt: new Date() },
  });
}

// Por qué un pago quedó sin reserva: una persona la canceló antes, o venció
// el tiempo para pagar y la hora la tomó otra reserva
type UnmatchedReason = 'cancelled' | 'taken';

// Estados en que un pago todavía puede llegar
const isOpen = (s: PaymentStatus) =>
  s === 'PENDING' || s === 'EXPIRED' || s === 'CANCELLED' || s === 'WAIVED';

// Pagos hechos que todavía pueden devolverse o desconocerse en Mercado Pago (o
// recuperarse, si el negocio gana el contracargo)
const isPaid = (s: PaymentStatus) =>
  s === 'APPROVED' || s === 'UNMATCHED' || s === 'CHARGED_BACK';

// La order es de este pago, por este monto, en pesos y a la cuenta del
// negocio: si no, no cambia nada (y se avisa a Sentry)
function matches(payment: Payment, order: MercadoPagoOrder, mpUserId: string) {
  const ok =
    order.reference === payment.id &&
    order.totalAmount === payment.amount &&
    order.currency === 'CLP' &&
    order.userId === mpUserId;
  if (!ok) {
    Sentry.captureMessage('Order de Mercado Pago que no coincide con el pago');
  }
  return ok;
}

// La hora la tomó otra reserva (booking_no_overlap) o chocaron dos a la vez
function isOverlap(e: unknown) {
  if (
    !(e instanceof Prisma.PrismaClientKnownRequestError) &&
    !(e instanceof Prisma.PrismaClientUnknownRequestError)
  ) {
    return false;
  }
  const text = `${e.message} ${JSON.stringify((e as { meta?: unknown }).meta ?? {})}`;
  return ['booking_no_overlap', '23P01', '40P01', 'deadlock'].some((s) =>
    text.includes(s),
  );
}
