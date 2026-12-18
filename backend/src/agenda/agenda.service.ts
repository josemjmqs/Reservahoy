import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { BookingStatus, Prisma } from '@prisma/client';
import { DateTime } from 'luxon';
import * as Sentry from '@sentry/nestjs';
import {
  assertOwner,
  can,
  getMembership,
  isOwner,
  scopeMemberId,
} from '../auth/membership';
import { NotificationsService } from '../notifications/notifications.service';
import type { EmailPhoto } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ChargesService } from '../bookings/charges.service';
import { detectImageType } from '../storage/image-type';
import { kindFeatures } from '../business/kind-features';
import { BOOKING_PRODUCTS, productLines } from '../bookings/booking-products';
import { agendaRange, dayStartTime } from './agenda-day';
import { businessHours } from './business-hours';
import { gridDay } from './agenda-grid';

// Fotos que se pueden mandar en el correo de "servicio listo"
export const MAX_COMPLETED_PHOTOS = 4;

// Días que puede abarcar GET /agenda (el panel pide uno a la vez): sin límite,
// un rango de años traería todas las reservas del negocio en una respuesta
export const MAX_AGENDA_RANGE_DAYS = 31;

// Estados desde los que marcar Completada avisa al cliente: las activas y las
// marcadas "No se presentó" (pudo ser un error: el cliente sí vino). La misma
// regla que canComplete en el frontend (lib/types.ts): shared-rules.spec.ts
export const COMPLETABLE: BookingStatus[] = ['PENDING', 'CONFIRMED', 'NO_SHOW'];

// Una reserva por pagar (con su pago sin hacer) no se completa ni se marca
// "No se presentó": se confirma sin pago o se cancela (docs/plan-pagos.md)
const UNPAID = 'Esta reserva está por pagar: confírmala sin pago o cancélala';

const BOOKING_SELECT = {
  id: true,
  startsAt: true,
  endsAt: true,
  status: true,
  notes: true,
  items: {
    orderBy: { position: 'asc' },
    select: { service: { select: { name: true, durationMin: true } } },
  },
  products: BOOKING_PRODUCTS,
  customer: { select: { name: true, email: true, phone: true } },
  member: { select: { id: true, displayName: true } },
  // Si se cobró al reservar (docs/plan-pagos.md): por pagar hasta expiresAt,
  // pagada, o pagada sin reserva (UNMATCHED). null si no hubo cobro
  payment: {
    select: {
      status: true,
      amount: true,
      total: true,
      expiresAt: true,
      paidAt: true,
      refundedAmount: true,
    },
  },
} satisfies Prisma.BookingSelect;

type SelectedBooking = Prisma.BookingGetPayload<{
  select: typeof BOOKING_SELECT;
}>;

// La API responde los servicios planos (en orden) en vez de los items, y los
// productos con su nombre, cantidad y precio al reservar
const toAgendaBooking = ({ items, products, ...b }: SelectedBooking) => ({
  ...b,
  services: items.map((i) => i.service),
  products: productLines(products),
});

@Injectable()
export class AgendaService {
  private readonly logger = new Logger(AgendaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    // Para cancelar una reserva por pagar (docs/plan-pagos.md)
    @Optional() private readonly charges?: ChargesService,
  ) {}

  // Si se filtra por profesional, debe ser de tu negocio (404 si no)
  private async assertMember(businessId: string, memberId?: string) {
    if (!memberId) return;
    const target = await this.prisma.member.findFirst({
      where: { id: memberId, businessId },
      select: { id: true },
    });
    if (!target) throw new NotFoundException('Profesional no encontrado');
  }

  // Negocio y profesional que se consultan: un profesional (STAFF) solo ve
  // sus propias reservas
  private async scope(userId: string, requested?: string) {
    const m = await getMembership(this.prisma, userId);
    const memberId = scopeMemberId(m, requested);
    await this.assertMember(m.businessId, memberId);
    return { businessId: m.businessId, timezone: m.timezone, memberId };
  }

  // Horarios de todo el negocio, para saber dónde empieza cada día de la
  // Agenda (agendaRange)
  private hours(businessId: string) {
    return businessHours(this.prisma, businessId);
  }

  // Hora en que empieza cada día de la semana en la Agenda (0 = domingo): el
  // último cierre de madrugada del día anterior, o las 00:00. Con esto el
  // panel sabe qué día es "Hoy": entre la medianoche y ese cierre sigue
  // siendo el día anterior (docs/plan-medianoche.md). Son solo horas, de los
  // horarios de todo el negocio, como agendaRange: cualquier miembro las ve
  async dayStarts(userId: string) {
    const m = await getMembership(this.prisma, userId);
    const hours = await this.hours(m.businessId);
    return {
      dayStarts: Array.from({ length: 7 }, (_, weekday) =>
        dayStartTime(hours, weekday),
      ),
    };
  }

  async list(userId: string, from: string, to: string, requested?: string) {
    const { businessId, timezone, memberId } = await this.scope(
      userId,
      requested,
    );

    const start = DateTime.fromISO(from, { zone: timezone }).startOf('day');
    const end = DateTime.fromISO(to, { zone: timezone }).endOf('day');
    // El DTO ya rechaza los días que no existen; esto cubre a quien llame al
    // servicio sin pasar por él (una fecha inválida llegaba a Prisma: 500)
    if (!start.isValid || !end.isValid) {
      throw new BadRequestException('Fecha inválida');
    }
    if (end < start) {
      throw new BadRequestException('from debe ser anterior o igual a to');
    }
    // Días calendario, contando los dos extremos (from = to es un día)
    const days = Math.round(end.startOf('day').diff(start, 'days').days) + 1;
    if (days > MAX_AGENDA_RANGE_DAYS) {
      throw new BadRequestException(
        `El rango puede tener hasta ${MAX_AGENDA_RANGE_DAYS} días`,
      );
    }

    // Cada día es su jornada, que puede pasar la medianoche (agenda-day.ts)
    const range = agendaRange(from, to, timezone, await this.hours(businessId));
    const bookings = await this.prisma.booking.findMany({
      where: {
        businessId,
        ...(memberId && { memberId }),
        startsAt: { gte: range.start, lt: range.end },
      },
      orderBy: { startsAt: 'asc' },
      select: BOOKING_SELECT,
    });
    return bookings.map(toAgendaBooking);
  }

  // Un día de la Agenda en grilla (docs/plan-agenda-grilla.md): una columna
  // por agenda con su horario y sus bloqueos, las reservas que no están
  // canceladas y el rango de horas que se dibuja. Las columnas son quienes
  // atienden y están activos, más cualquiera que tenga reservas ese día (uno
  // desactivado con reservas pendientes): ninguna reserva queda fuera. Un
  // profesional solo ve la suya
  async grid(userId: string, date: string) {
    const { businessId, timezone, memberId } = await this.scope(userId);
    const day = DateTime.fromISO(date, { zone: timezone });
    // De 00:00 a 00:00, o corrido si un horario pasa la medianoche
    const window = agendaRange(
      date,
      date,
      timezone,
      await this.hours(businessId),
    );
    const { start: dayStart, end: dayEnd } = window;
    const onDay = {
      status: { not: BookingStatus.CANCELLED },
      startsAt: { gte: dayStart, lt: dayEnd },
    };

    const [members, bookings] = await Promise.all([
      this.prisma.member.findMany({
        where: memberId
          ? { id: memberId }
          : {
              businessId,
              OR: [
                { active: true, bookable: true },
                { bookings: { some: onDay } },
              ],
            },
        orderBy: { id: 'asc' },
        select: { id: true, displayName: true },
      }),
      this.prisma.booking.findMany({
        where: { businessId, ...(memberId && { memberId }), ...onDay },
        orderBy: { startsAt: 'asc' },
        select: BOOKING_SELECT,
      }),
    ]);
    const ids = members.map((m) => m.id);
    const [hours, blocks] = await Promise.all([
      this.prisma.workingHours.findMany({
        where: { memberId: { in: ids }, weekday: day.weekday % 7 },
      }),
      this.prisma.timeBlock.findMany({
        where: {
          businessId,
          OR: [{ memberId: null }, { memberId: { in: ids } }],
          startsAt: { lt: dayEnd },
          endsAt: { gt: dayStart },
        },
        select: { memberId: true, startsAt: true, endsAt: true, reason: true },
      }),
    ]);

    return {
      ...gridDay({
        date,
        timezone,
        window,
        members,
        hours,
        blocks,
        bookings: bookings.map((b) => ({
          memberId: b.member.id,
          startsAt: b.startsAt,
          endsAt: b.endsAt,
        })),
      }),
      bookings: bookings.map(toAgendaBooking),
    };
  }

  // Próxima reserva activa (pendiente o confirmada) que aún no empieza.
  // Se envuelve en { booking } porque Nest responde un null como cuerpo vacío
  async next(userId: string, requested?: string, now = new Date()) {
    const { businessId, memberId } = await this.scope(userId, requested);

    const booking = await this.prisma.booking.findFirst({
      where: {
        businessId,
        ...(memberId && { memberId }),
        status: { in: ['PENDING', 'CONFIRMED'] },
        startsAt: { gt: now },
      },
      orderBy: { startsAt: 'asc' },
      select: BOOKING_SELECT,
    });
    return { booking: booking ? toAgendaBooking(booking) : null };
  }

  // Pagos que llegaron sin reserva (UNMATCHED: la hora la tomó otro o se
  // canceló antes) o sin pedido (se canceló antes) y que ningún dueño marcó
  // como resueltos. La Agenda los muestra fijos hasta que el dueño devuelva el
  // pago o le dé otra hora. Solo los dueños: traen datos de clientes de todo
  // el negocio. `kind` dice de qué es cada uno: los de un pedido traen los
  // productos en vez de la hora, quien atiende y los servicios
  async unmatched(userId: string) {
    const m = await getMembership(this.prisma, userId);
    assertOwner(m);
    const payments = await this.prisma.payment.findMany({
      where: {
        businessId: m.businessId,
        status: 'UNMATCHED',
        resolvedAt: null,
      },
      orderBy: { paidAt: 'asc' },
      select: {
        id: true,
        amount: true,
        refundedAmount: true,
        paidAt: true,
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
              select: { quantity: true, product: { select: { name: true } } },
            },
          },
        },
      },
    });
    return payments.map(({ booking, productOrder, ...p }) =>
      booking
        ? {
            ...p,
            kind: 'booking' as const,
            startsAt: booking.startsAt,
            member: booking.member,
            customer: booking.customer,
            services: booking.items.map((i) => i.service.name),
          }
        : {
            ...p,
            kind: 'order' as const,
            customer: productOrder!.customer,
            products: productOrder!.items.map((i) => ({
              name: i.product.name,
              quantity: i.quantity,
            })),
          },
    );
  }

  // El dueño ya devolvió el pago o le dio otra hora: deja de avisarse. Un
  // pago de otro negocio, o que no está sin reserva, responde 404
  async resolveUnmatched(userId: string, paymentId: string) {
    const m = await getMembership(this.prisma, userId);
    assertOwner(m);
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, businessId: m.businessId, status: 'UNMATCHED' },
      select: { id: true, resolvedAt: true },
    });
    if (!payment) throw new NotFoundException('Pago no encontrado');
    if (!payment.resolvedAt) {
      await this.prisma.payment.updateMany({
        where: { id: payment.id, resolvedAt: null },
        data: { resolvedAt: new Date() },
      });
    }
    return { id: payment.id, resolved: true };
  }

  // Un profesional solo cambia sus propias reservas; las de otro, 404
  private async findScoped(userId: string, id: string) {
    const m = await getMembership(this.prisma, userId);
    const booking = await this.prisma.booking.findFirst({
      where: {
        id,
        businessId: m.businessId,
        ...(!can(m, 'wholeAgenda') && { memberId: m.memberId }),
      },
      select: {
        id: true,
        payment: { select: { status: true } },
        business: { select: { kind: true } },
      },
    });
    if (!booking) throw new NotFoundException('Reserva no encontrada');
    return {
      id: booking.id,
      unpaid: booking.payment?.status === 'PENDING',
      membership: m,
      // Si al completarla se le avisa al cliente (en canchas no)
      notify: kindFeatures(booking.business.kind).completedEmail,
    };
  }

  async updateStatus(
    userId: string,
    id: string,
    status: string,
    reason?: string,
  ) {
    const { unpaid, membership, notify } = await this.findScoped(userId, id);
    if (unpaid && (status === 'COMPLETED' || status === 'NO_SHOW')) {
      throw new ConflictException(UNPAID);
    }

    // Con un pago sin hacer (por pagar, o cancelada sin pagar y reactivada):
    // "Confirmar sin pago", que primero cancela la order
    if (status === 'CONFIRMED') {
      const confirmed = await this.charges?.confirmUnpaid(id);
      if (confirmed) return { id, status: confirmed };
    }

    if (status === 'CANCELLED') {
      // Por pagar: primero la order, para que ya no se pueda pagar
      await this.charges?.release({ bookingId: id });
      // Solo quien pasa la reserva de activa a cancelada avisa al cliente, así
      // no le llegan dos correos si se cancela dos veces al mismo tiempo
      const { count } = await this.prisma.booking.updateMany({
        where: { id, status: { in: ['PENDING', 'CONFIRMED'] } },
        data: { status: 'CANCELLED' },
      });
      if (count === 1) {
        void this.notifyCancelled(id, reason?.trim() || null);
        // Pagada y cancelada por un profesional: los dueños deciden si
        // devuelven (un dueño ya lo sabe: la canceló él)
        if (!isOwner(membership)) {
          void this.charges?.notifyPaidCancellation(id, membership.memberId);
        }
        return { id, status: 'CANCELLED' as const };
      }
    }

    if (status === 'COMPLETED' && (await this.markCompleted(id, [], notify))) {
      return { id, status: 'COMPLETED' as const };
    }

    try {
      return await this.prisma.booking.update({
        where: { id },
        data: { status: status as Prisma.BookingUpdateInput['status'] },
        select: { id: true, status: true },
      });
    } catch (e) {
      // Reactivar una reserva cancelada puede chocar con otra que tomó su hora
      if (e instanceof Error && e.message.includes('booking_no_overlap')) {
        throw new ConflictException('Esa hora ya fue tomada por otra reserva');
      }
      throw e;
    }
  }

  // Completar desde el diálogo de la agenda, con fotos opcionales (JPG, PNG o
  // WebP, validadas por sus bytes) que van dentro del correo de "servicio
  // listo". No se guardan: el bucket es público y son fotos de cosas del
  // cliente. `notified` dice si se le escribió (no, si ya estaba completada o
  // cancelada)
  async complete(userId: string, id: string, files: { buffer: Buffer }[] = []) {
    const { unpaid, notify } = await this.findScoped(userId, id);
    if (unpaid) throw new ConflictException(UNPAID);
    if (files.length > MAX_COMPLETED_PHOTOS) {
      throw new BadRequestException(
        `Puedes enviar hasta ${MAX_COMPLETED_PHOTOS} fotos`,
      );
    }
    const photos = files.map((f) => {
      const type = detectImageType(f.buffer);
      if (!type) {
        throw new BadRequestException('Las fotos deben ser JPG, PNG o WebP');
      }
      return { content: f.buffer, ...type };
    });

    const done = await this.markCompleted(id, photos, notify);
    if (done) return { id, status: 'COMPLETED' as const, ...done };
    // Cancelada o ya completada: queda completada sin avisar, como con PATCH
    // status
    const updated = await this.prisma.booking.update({
      where: { id },
      data: { status: 'COMPLETED' },
      select: { id: true, status: true },
    });
    return { ...updated, notified: false };
  }

  // Igual que al cancelar: solo quien pasa la reserva a completada (desde
  // activa o "No se presentó") le avisa al cliente, así el correo sale una
  // vez. null si estaba cancelada o ya completada. Sin `notify` (un rubro sin
  // ese correo, como canchas) solo la completa
  private async markCompleted(
    id: string,
    photos: EmailPhoto[],
    notify: boolean,
  ) {
    const { count } = await this.prisma.booking.updateMany({
      where: { id, status: { in: COMPLETABLE } },
      data: { status: 'COMPLETED' },
    });
    if (count !== 1) return null;
    if (!notify) return { notified: false };
    void this.notifyCompleted(id, photos);
    return { notified: true };
  }

  // Correo al cliente de que su servicio está listo. Nunca lanza: un fallo
  // aquí no debe deshacer la reserva completada
  private async notifyCompleted(id: string, photos: EmailPhoto[]) {
    try {
      const b = await this.prisma.booking.findUniqueOrThrow({
        where: { id },
        select: {
          customer: { select: { name: true, email: true } },
          business: {
            select: { name: true, phone: true, address: true, kind: true },
          },
          items: {
            orderBy: { position: 'asc' },
            select: { service: { select: { name: true } } },
          },
          products: BOOKING_PRODUCTS,
        },
      });
      await this.notifications.bookingCompleted({
        to: b.customer.email,
        customerName: b.customer.name,
        businessName: b.business.name,
        businessKind: b.business.kind,
        businessPhone: b.business.phone,
        businessAddress: b.business.address,
        serviceName: b.items.map((i) => i.service.name).join(' + '),
        products: productLines(b.products),
        photos,
      });
    } catch (e) {
      Sentry.captureException(e);
      this.logger.error(
        'Error avisando que el servicio está listo',
        e as Error,
      );
    }
  }

  // Correo al cliente cuando el negocio cancela su reserva. Nunca lanza: un
  // fallo aquí no debe deshacer ni romper la cancelación
  private async notifyCancelled(id: string, reason: string | null) {
    try {
      const b = await this.prisma.booking.findUniqueOrThrow({
        where: { id },
        select: {
          startsAt: true,
          customer: { select: { name: true, email: true } },
          business: {
            select: { name: true, slug: true, phone: true, timezone: true },
          },
          payment: {
            select: { status: true, amount: true, policyText: true },
          },
          items: {
            orderBy: { position: 'asc' },
            select: { service: { select: { name: true } } },
          },
          products: BOOKING_PRODUCTS,
        },
      });
      await this.notifications.bookingCancelledByBusiness({
        to: b.customer.email,
        customerName: b.customer.name,
        businessName: b.business.name,
        businessSlug: b.business.slug,
        businessPhone: b.business.phone,
        serviceName: b.items.map((i) => i.service.name).join(' + '),
        products: productLines(b.products),
        startsAt: b.startsAt,
        timezone: b.business.timezone,
        reason,
        ...(b.payment?.status === 'APPROVED' && {
          paid: { amount: b.payment.amount, policy: b.payment.policyText },
        }),
      });
    } catch (e) {
      Sentry.captureException(e);
      this.logger.error('Error avisando la cancelación', e as Error);
    }
  }
}
