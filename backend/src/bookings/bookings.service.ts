import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  HttpException,
  HttpStatus,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma, type BookingStatus } from '@prisma/client';
import { DateTime } from 'luxon';
import * as Sentry from '@sentry/nestjs';
import {
  AvailabilityService,
  blockFor,
} from '../availability/availability.service';
import { getMembership, rolesWith, scopeMemberId } from '../auth/membership';
import { PrismaService } from '../prisma/prisma.service';
import { BOOKING_PRODUCTS, productLines } from './booking-products';
import { BookingProductDto, CreateBookingDto } from './dto/create-booking.dto';
import { CreatePanelBookingDto } from './dto/create-panel-booking.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { agendaDate } from '../agenda/agenda-day';
import { businessHours } from '../agenda/business-hours';
import { newBookingPush } from '../push/push-message';
import { PushService } from '../push/push.service';
import { NEXT_DAY_CLOSE_MAX } from '../working-hours/overnight';
import { bookingAmounts, ChargesService, HOLD_MS } from './charges.service';

@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly notifications: NotificationsService,
    private readonly push: PushService,
    // Cobro al reservar (docs/plan-pagos.md). Opcional solo para las pruebas
    // que no lo usan: sin él, un negocio que cobra no recibe reservas (503)
    @Optional() private readonly charges?: ChargesService,
  ) {
    charges?.setAnnouncer((bookingId) => this.announce(bookingId));
  }

  async create(slug: string, dto: CreateBookingDto) {
    const business = await this.prisma.business.findUnique({ where: { slug } });
    if (!business) throw new NotFoundException('Negocio no encontrado');
    // En el negocio demo se puede probar todo el formulario, pero no se guarda:
    // si no, cualquiera vería en el panel demo los datos de quien reservó
    if (business.demo) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'DEMO_READ_ONLY',
        message:
          'Es un negocio de demostración: la reserva no se guarda. ¡Gracias por probar!',
      });
    }
    if (!(await this.availability.acceptsBookings({ id: business.id }))) {
      throw new ForbiddenException(
        'Este negocio todavía no recibe reservas online',
      );
    }

    const since = new Date(Date.now() - 60 * 60 * 1000);
    const recent = await this.prisma.booking.count({
      where: {
        businessId: business.id,
        customer: { email: dto.email },
        createdAt: { gte: since },
        // Las que no se pagaron no cuentan: el cliente puede reintentar
        NOT: { payment: { status: { in: ['EXPIRED', 'CANCELLED'] } } },
      },
    });
    if (recent >= 3) {
      throw new HttpException(
        'Demasiadas reservas con este correo, intenta más tarde',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const serviceIds = dto.serviceIds ?? (dto.serviceId ? [dto.serviceId] : []);
    // Sin servicios no hay reserva: los productos solos serán un pedido
    // (docs/plan-productos.md, PR 3), nunca una reserva vacía
    if (!serviceIds.length && dto.products?.length) {
      throw new BadRequestException(
        'Elige al menos un servicio: los productos se suman a una reserva',
      );
    }
    const services = await this.availability.resolveServices(
      business.id,
      serviceIds,
    );
    const products = await this.resolveProducts(
      business.id,
      dto.products ?? [],
    );
    const { durationMin, stepMin } = blockFor(services);

    if (business.depositPercent !== null && !this.charges) {
      throw new ServiceUnavailableException(
        'No pudimos conectar con Mercado Pago. Intenta de nuevo en unos minutos',
      );
    }
    const quote =
      (await this.charges?.quote(
        business,
        bookingAmounts(
          services.map((s) => s.price),
          products,
        ),
      )) ?? null;
    // Una sola reserva por pagar por correo: la anterior se suelta antes de
    // buscar la hora, que puede ser la misma
    if (quote) {
      await this.charges!.releaseCustomerPending(business.id, dto.email);
    }

    // Profesionales que hacen todos los servicios elegidos (o solo el elegido)
    const candidates = await this.availability.membersForServices(
      business.id,
      services.map((s) => s.id),
      dto.memberId,
    );
    if (!candidates.length) {
      throw new ConflictException(
        services.length > 1
          ? 'Ningún profesional disponible hace todos esos servicios'
          : 'Profesional no disponible',
      );
    }

    const startsAt = new Date(dto.startsAt);
    let memberId: string | null = null;
    for (const c of dto.memberId ? candidates : shuffle(candidates)) {
      if (await this.isFree(c.id, business, startsAt, durationMin, stepMin)) {
        memberId = c.id;
        break;
      }
    }
    if (!memberId) throw new ConflictException('Esa hora no está disponible');

    const endsAt = new Date(startsAt.getTime() + durationMin * 60000);

    let created: {
      id: string;
      startsAt: Date;
      endsAt: Date;
      status: BookingStatus;
      manageToken: string;
      paymentId: string | null;
    };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const customer = await tx.customer.upsert({
          where: {
            businessId_email: { businessId: business.id, email: dto.email },
          },
          update: { name: dto.name, phone: dto.phone },
          create: {
            businessId: business.id,
            name: dto.name,
            email: dto.email,
            phone: dto.phone,
          },
        });
        const booking = await tx.booking.create({
          data: {
            startsAt,
            endsAt,
            notes: dto.notes,
            // Con cobro queda por pagar: ocupa la hora hasta saber del pago
            ...(quote && { status: 'PENDING' as const }),
            businessId: business.id,
            memberId: memberId!,
            customerId: customer.id,
            items: {
              create: services.map((s, position) => ({
                serviceId: s.id,
                position,
                price: s.price,
              })),
            },
            products: {
              create: products.map((p, position) => ({
                productId: p.id,
                position,
                quantity: p.quantity,
                unitPrice: p.price,
              })),
            },
          },
        });
        const payment =
          quote &&
          (await tx.payment.create({
            data: {
              ...quote,
              expiresAt: new Date(Date.now() + HOLD_MS),
              bookingId: booking.id,
              businessId: business.id,
            },
          }));
        return { ...booking, paymentId: payment ? payment.id : null };
      });
    } catch (e) {
      if (this.isOverlap(e)) {
        throw new ConflictException('Esa hora ya fue tomada');
      }
      throw e;
    }

    const productsBooked = products.map((p) => ({
      name: p.name,
      quantity: p.quantity,
      unitPrice: p.price,
    }));
    const result = {
      id: created.id,
      startsAt: created.startsAt,
      endsAt: created.endsAt,
      status: created.status,
      manageToken: created.manageToken,
      // Para el comprobante de la página pública (PR 2e)
      products: productsBooked,
    };
    if (quote && created.paymentId) {
      // Los correos salen al pagar (announce). Si Mercado Pago falla, la
      // reserva se cancela y responde 503
      const checkoutUrl = await this.charges!.start(created.paymentId);
      return {
        ...result,
        payment: { amount: quote.amount, total: quote.total, checkoutUrl },
      };
    }

    void this.notifications.bookingConfirmed({
      to: dto.email,
      customerName: dto.name,
      businessName: business.name,
      serviceName: services.map((s) => s.name).join(' + '),
      products: productsBooked,
      startsAt: created.startsAt,
      timezone: business.timezone,
      manageToken: created.manageToken,
      businessAddress: business.address,
    });
    void this.notifyStaff(created.id);
    return result;
  }

  // Si `startsAt` es una de las horas libres del miembro: de la jornada que
  // abrió ese día o, de madrugada, de la del día anterior que pasa la
  // medianoche (docs/plan-medianoche.md). Las mismas horas que ofrece la
  // página pública
  private async isFree(
    memberId: string,
    business: { id: string; timezone: string },
    startsAt: Date,
    durationMin: number,
    stepMin: number,
  ): Promise<boolean> {
    const local = DateTime.fromJSDate(startsAt, { zone: business.timezone });
    const dates = [local.toISODate()!];
    if (local.toFormat('HH:mm') < NEXT_DAY_CLOSE_MAX) {
      dates.push(local.minus({ days: 1 }).toISODate()!);
    }
    for (const date of dates) {
      const slots = await this.availability.slotsForMember(
        memberId,
        business.id,
        business.timezone,
        date,
        durationMin,
        stepMin,
      );
      if (slots.includes(startsAt.toISOString())) return true;
    }
    return false;
  }

  // Una reserva anotada desde la Agenda (docs/plan-reservas-panel.md): la que
  // llegó por WhatsApp, por teléfono o en el mostrador. El dueño y recepción
  // la anotan para cualquiera que atiende; el profesional, para sí (otra
  // agenda, 404). En una de las horas libres de esa agenda, como en la página
  // pública, pero confirmada y sin cobro (el negocio cobra como acordó con el
  // cliente) y sin los límites de la página pública. El correo del cliente es
  // opcional: con él, se le manda la confirmación con su enlace. Al equipo se
  // le avisa como siempre, menos a quien la anotó
  async createFromPanel(userId: string, dto: CreatePanelBookingDto) {
    const m = await getMembership(this.prisma, userId);
    const memberId = scopeMemberId(m, dto.memberId);
    if (!memberId) throw new BadRequestException('Elige a quién reservar');
    const member = await this.prisma.member.findFirst({
      where: { id: memberId, businessId: m.businessId },
      select: { active: true, bookable: true },
    });
    if (!member) throw new NotFoundException('Profesional no encontrado');
    if (!member.active || !member.bookable) {
      throw new ConflictException('No atiende clientes');
    }

    const business = await this.prisma.business.findUniqueOrThrow({
      where: { id: m.businessId },
      select: { id: true, name: true, timezone: true, address: true },
    });
    const services = await this.availability.resolveServices(
      business.id,
      dto.serviceIds,
    );
    // Que haga todos los servicios
    const [candidate] = await this.availability.membersForServices(
      business.id,
      services.map((s) => s.id),
      memberId,
    );
    if (!candidate) {
      throw new ConflictException('Esa agenda no tiene todos esos servicios');
    }
    const { durationMin, stepMin } = blockFor(services);
    const startsAt = new Date(dto.startsAt);
    if (
      !(await this.isFree(memberId, business, startsAt, durationMin, stepMin))
    ) {
      throw new ConflictException('Esa hora no está disponible');
    }

    let created: {
      id: string;
      startsAt: Date;
      endsAt: Date;
      manageToken: string;
    };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        // Con correo, el mismo cliente que reservó en la página pública (se
        // actualizan su nombre y teléfono, como allá); sin correo, uno nuevo
        const customerData = { name: dto.name, phone: dto.phone };
        const customer = dto.email
          ? await tx.customer.upsert({
              where: {
                businessId_email: { businessId: business.id, email: dto.email },
              },
              update: customerData,
              create: {
                ...customerData,
                email: dto.email,
                businessId: business.id,
              },
            })
          : await tx.customer.create({
              data: { ...customerData, businessId: business.id },
            });
        return tx.booking.create({
          data: {
            startsAt,
            endsAt: new Date(startsAt.getTime() + durationMin * 60000),
            notes: dto.notes,
            businessId: business.id,
            memberId,
            customerId: customer.id,
            items: {
              create: services.map((s, position) => ({
                serviceId: s.id,
                position,
                price: s.price,
              })),
            },
          },
        });
      });
    } catch (e) {
      if (this.isOverlap(e)) {
        throw new ConflictException('Esa hora ya fue tomada');
      }
      throw e;
    }

    // Sin correo, NotificationsService no le escribe
    void this.notifications.bookingConfirmed({
      to: dto.email ?? null,
      customerName: dto.name,
      businessName: business.name,
      serviceName: services.map((s) => s.name).join(' + '),
      startsAt: created.startsAt,
      timezone: business.timezone,
      manageToken: created.manageToken,
      businessAddress: business.address,
    });
    void this.notifyStaff(created.id, m.memberId);
    return {
      id: created.id,
      startsAt: created.startsAt,
      endsAt: created.endsAt,
      status: 'CONFIRMED' as const,
      memberId,
    };
  }

  // Productos sumados a la reserva, en el orden elegido, con el precio de
  // ahora: activos y del negocio (si no, 404, como un servicio). No dependen
  // del profesional ni cambian el bloque
  private async resolveProducts(
    businessId: string,
    lines: BookingProductDto[],
  ) {
    if (!lines.length) return [];
    const ids = lines.map((l) => l.productId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Hay productos repetidos en la reserva');
    }
    const found = await this.prisma.product.findMany({
      where: { id: { in: ids }, businessId, active: true },
      select: { id: true, name: true, price: true },
    });
    if (found.length !== ids.length) {
      throw new NotFoundException('Producto no encontrado');
    }
    const byId = new Map(found.map((p) => [p.id, p]));
    return lines.map((l) => ({
      ...byId.get(l.productId)!,
      quantity: l.quantity,
    }));
  }

  // Correos de una reserva que se confirmó al pagarse (ChargesService): al
  // cliente, con lo que pagó, y al equipo. Nunca lanza
  async announce(bookingId: string): Promise<void> {
    try {
      const booking = await this.prisma.booking.findUniqueOrThrow({
        where: { id: bookingId },
        select: {
          startsAt: true,
          manageToken: true,
          customer: { select: { name: true, email: true } },
          business: {
            select: { name: true, timezone: true, address: true },
          },
          items: {
            orderBy: { position: 'asc' },
            select: { service: { select: { name: true } } },
          },
          products: BOOKING_PRODUCTS,
          payment: { select: { amount: true, total: true } },
        },
      });
      void this.notifications.bookingConfirmed({
        to: booking.customer.email,
        customerName: booking.customer.name,
        businessName: booking.business.name,
        serviceName: booking.items.map((i) => i.service.name).join(' + '),
        products: productLines(booking.products),
        startsAt: booking.startsAt,
        timezone: booking.business.timezone,
        manageToken: booking.manageToken,
        businessAddress: booking.business.address,
        paid: booking.payment ?? undefined,
      });
      void this.notifyStaff(bookingId);
    } catch (e) {
      Sentry.captureException(e);
      this.logger.error('Error avisando una reserva pagada', e as Error);
    }
  }

  // Avisa por correo, y con un push a los equipos donde activó los avisos, a
  // los miembros activos y con cuenta según su preferencia (newBookingsScope):
  // los dueños y recepción con ALL reciben todas; el profesional de la
  // reserva, con ALL u OWN. ALL solo vale para quien tiene allBookingNotices:
  // un profesional no recibe datos de clientes de otros. El push no lleva
  // datos del cliente (newBookingPush).
  // Quien la anotó desde el panel (exceptMemberId) ya lo sabe: a él no.
  // Nunca lanza: un fallo aquí no debe romper la reserva
  async notifyStaff(bookingId: string, exceptMemberId?: string): Promise<void> {
    try {
      const booking = await this.prisma.booking.findUniqueOrThrow({
        where: { id: bookingId },
        select: {
          startsAt: true,
          notes: true,
          businessId: true,
          memberId: true,
          business: { select: { name: true, timezone: true } },
          member: { select: { displayName: true } },
          customer: { select: { name: true, email: true, phone: true } },
          items: {
            orderBy: { position: 'asc' },
            select: { service: { select: { name: true } } },
          },
          products: BOOKING_PRODUCTS,
        },
      });
      const recipients = await this.prisma.member.findMany({
        where: {
          businessId: booking.businessId,
          active: true,
          userId: { not: null },
          ...(exceptMemberId && { NOT: { id: exceptMemberId } }),
          OR: [
            {
              role: { in: rolesWith('allBookingNotices') },
              newBookingsScope: 'ALL',
            },
            { id: booking.memberId, newBookingsScope: { in: ['ALL', 'OWN'] } },
          ],
        },
        select: { id: true, user: { select: { email: true, name: true } } },
      });
      const serviceName = booking.items.map((i) => i.service.name).join(' + ');
      // Los enlaces abren la Agenda en el día donde aparece: una reserva de
      // madrugada está en la jornada del día anterior
      const day = agendaDate(
        booking.startsAt,
        booking.business.timezone,
        await businessHours(this.prisma, booking.businessId),
      );

      await Promise.all([
        ...recipients.map(({ user }) =>
          this.notifications.newBookingForStaff({
            to: user!.email,
            recipientName: user!.name,
            businessName: booking.business.name,
            customerName: booking.customer.name,
            customerEmail: booking.customer.email,
            customerPhone: booking.customer.phone,
            serviceName,
            products: productLines(booking.products),
            memberName: booking.member.displayName,
            notes: booking.notes,
            startsAt: booking.startsAt,
            timezone: booking.business.timezone,
            agendaDate: day,
          }),
        ),
        // Quien la atiende la ve sin su nombre; los demás (dueños y recepción),
        // con el del profesional
        ...[true, false].map((own) =>
          this.push.notify(
            recipients
              .filter((r) => (r.id === booking.memberId) === own)
              .map((r) => r.id),
            newBookingPush({
              bookingId,
              serviceName,
              startsAt: booking.startsAt,
              timezone: booking.business.timezone,
              agendaDate: day,
              memberName: own ? undefined : booking.member.displayName,
            }),
          ),
        ),
      ]);
    } catch (e) {
      Sentry.captureException(e);
      this.logger.error('Error avisando la reserva nueva', e as Error);
    }
  }

  private isOverlap(e: unknown): boolean {
    if (
      e instanceof Prisma.PrismaClientKnownRequestError ||
      e instanceof Prisma.PrismaClientUnknownRequestError
    ) {
      const text = `${e.message} ${JSON.stringify(
        (e as { meta?: unknown }).meta ?? {},
      )}`;
      return (
        text.includes('booking_no_overlap') ||
        text.includes('23P01') ||
        text.includes('40P01') ||
        text.includes('deadlock')
      );
    }
    return false;
  }
}

function shuffle<T>(items: T[]): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
