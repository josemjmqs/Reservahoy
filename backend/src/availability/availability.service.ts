import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { DateTime } from 'luxon';
import { agendaDate } from '../agenda/agenda-day';
import { kindFeatures } from '../business/kind-features';
import { ORDERS_CHARGED } from '../orders/order-status';
import { PaymentsService } from '../payments/payments.service';
import { PrismaService } from '../prisma/prisma.service';
import { PRODUCT_ORDER } from '../products/product-order';
import { SERVICE_ORDER } from '../services/service-order';
import { StorageService } from '../storage/storage.service';
import { MAX_SERVICES_PER_BOOKING } from './booking-limits';
import { workingIntervals } from './compute-slots';
import { findMemberSlots } from './member-slots';

type DayHours = { opensAt: string; closesAt: string };

// Días que muestra la grilla de la página pública (STRIP_DAYS en DayStrip.tsx)
const PUBLIC_DAYS = 14;

@Injectable()
export class AvailabilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    // Para decir en la página pública si se paga al reservar. Sin él (en
    // pruebas) no se cobra
    @Optional() private readonly payments?: PaymentsService,
  ) {}

  async getSlots(
    slug: string,
    serviceIds: string[],
    date: string,
    memberId?: string,
  ) {
    const business = await this.prisma.business.findUnique({ where: { slug } });
    if (!business) throw new NotFoundException('Negocio no encontrado');

    const services = await this.resolveServices(business.id, serviceIds);
    const { durationMin, stepMin } = blockFor(services);

    const day = DateTime.fromISO(date, { zone: business.timezone });
    if (!day.isValid) return { slots: [] as string[] };

    const members = await this.membersForServices(
      business.id,
      services.map((s) => s.id),
      memberId,
    );

    const all = new Set<string>();

    for (const m of members) {
      const slots = await this.slotsForMember(
        m.id,
        business.id,
        business.timezone,
        date,
        durationMin,
        stepMin,
      );
      slots.forEach((s) => all.add(s));
    }
    return { slots: [...all].sort() };
  }

  // Horas libres de un profesional concreto en la jornada de `date` (también
  // la usa bookings)
  async slotsForMember(
    memberId: string,
    businessId: string,
    timezone: string,
    date: string,
    durationMin: number,
    stepMin?: number,
  ): Promise<string[]> {
    return findMemberSlots(this.prisma, {
      memberId,
      businessId,
      timezone,
      date,
      durationMin,
      stepMin,
    });
  }

  // Servicios pedidos en el orden del cliente y sin repetidos. Todos deben estar
  // activos y ser de este negocio (también la usa bookings)
  async resolveServices(businessId: string, serviceIds: string[]) {
    const ids = [...new Set(serviceIds)];
    if (!ids.length)
      throw new BadRequestException('Elige al menos un servicio');
    if (ids.length > MAX_SERVICES_PER_BOOKING) {
      throw new BadRequestException(
        `Puedes elegir hasta ${MAX_SERVICES_PER_BOOKING} servicios por reserva`,
      );
    }
    const found = await this.prisma.service.findMany({
      where: { id: { in: ids }, businessId, active: true },
    });
    if (found.length !== ids.length) {
      throw new NotFoundException('Servicio no encontrado');
    }
    const byId = new Map(found.map((s) => [s.id, s]));
    return ids.map((id) => byId.get(id)!);
  }

  // Profesionales que hacen TODOS los servicios (uno solo los hace seguidos)
  membersForServices(
    businessId: string,
    serviceIds: string[],
    memberId?: string,
  ) {
    return this.prisma.member.findMany({
      where: {
        businessId,
        active: true,
        bookable: true,
        ...(memberId && { id: memberId }),
        AND: serviceIds.map((serviceId) => ({
          services: { some: { serviceId } },
        })),
      },
      select: { id: true },
    });
  }

  async getBusiness(slug: string) {
    const business = await this.prisma.business.findUnique({
      where: { slug },
      select: {
        id: true,
        name: true,
        slug: true,
        demo: true,
        depositPercent: true,
        paymentPolicy: true,
        // Hasta cuándo puede cancelar con el enlace: el formulario lo dice
        // antes de reservar (docs/plan-cancelacion.md)
        cancelNoticeMinutes: true,
        timezone: true,
        phone: true,
        address: true,
        instagram: true,
        brandColor: true,
        publicStyle: true,
        kind: true,
        logoKey: true,
        logoFullKey: true,
        services: {
          where: { active: true },
          orderBy: SERVICE_ORDER,
          select: {
            id: true,
            name: true,
            description: true,
            category: true,
            subcategories: true,
            durationMin: true,
            totalMin: true,
            totalMaxMin: true,
            price: true,
            imageKey: true,
          },
        },
        // Para sumarlos a una reserva (docs/plan-productos.md, PR 2)
        products: {
          where: { active: true },
          orderBy: PRODUCT_ORDER,
          select: {
            id: true,
            name: true,
            description: true,
            category: true,
            subcategories: true,
            price: true,
            imageKey: true,
          },
        },
        members: {
          where: { active: true, bookable: true },
          orderBy: { id: 'asc' },
          select: {
            id: true,
            displayName: true,
            imageKey: true,
            services: { select: { serviceId: true } },
          },
        },
      },
    });
    if (!business) throw new NotFoundException('Negocio no encontrado');
    const [acceptsBookings, days, charges] = await Promise.all([
      this.acceptsBookings({ slug }),
      this.dailyHours(
        { slug, timezone: business.timezone },
        business.members.map((m) => m.id),
        PUBLIC_DAYS,
      ),
      this.payments?.charges(business) ?? false,
    ]);
    // Sin duración total en su rubro (canchas), el cliente ve solo la
    // duración, aunque haya quedado una de antes de cambiar de rubro
    const { totalDuration, memberPhotos, servicePhotos } = kindFeatures(
      business.kind,
    );
    const services = business.services.map(({ imageKey, ...s }) => ({
      ...s,
      ...(!totalDuration && { totalMin: null, totalMaxMin: null }),
      // en canchas no, aunque haya quedado de otro rubro (servicePhotos)
      imageUrl: servicePhotos ? this.storage.urlFor(imageKey) : null,
    }));
    const products = business.products.map(({ imageKey, ...p }) => ({
      ...p,
      imageUrl: this.storage.urlFor(imageKey),
    }));
    // La foto de quien atiende, solo en un rubro que la usa (canchas): una
    // que haya quedado de antes de cambiar de rubro no se muestra
    const members = business.members.map(({ imageKey, ...m }) => ({
      ...m,
      imageUrl: memberPhotos ? this.storage.urlFor(imageKey) : null,
    }));
    const {
      id: _,
      logoKey,
      logoFullKey,
      depositPercent,
      paymentPolicy,
      ...rest
    } = business;
    return {
      ...rest,
      // Si se paga al reservar: el porcentaje sobre los servicios con precio y
      // los productos (depositFor) y la política del negocio, que el cliente
      // acepta. null si no se cobra (sin porcentaje, sin cuenta conectada o
      // cobros apagados). orders: si también se paga al pedir (ORDERS_CHARGED)
      deposit:
        charges && depositPercent !== null
          ? {
              percent: depositPercent,
              policy: paymentPolicy ?? '',
              orders: ORDERS_CHARGED,
            }
          : null,
      logoUrl: this.storage.urlFor(logoKey),
      // Original con su proporción, para la Vitrina (null en logos anteriores)
      logoFullUrl: this.storage.urlFor(logoFullKey),
      services,
      products,
      members,
      acceptsBookings,
      // Hoy, como en la Agenda: de madrugada, mientras dure la jornada del día
      // anterior, sigue siendo ese día (docs/plan-medianoche.md). La grilla de
      // días parte aquí
      today: days[0].date,
      todayHours: days[0].hours,
      // Días de la grilla en que nadie atiende ("YYYY-MM-DD", zona del negocio)
      closedDays: days.filter((d) => !d.hours).map((d) => d.date),
    };
  }

  // Horario de hoy del negocio para su página pública ("Hoy atiende de 10:00 a
  // 19:00"): desde la primera apertura hasta el último cierre de los
  // profesionales que atienden hoy. No cuenta a quien tiene un bloqueo (suyo o
  // de todo el negocio) que cubre todo su horario de hoy; si nadie atiende, null.
  // El almuerzo no corta el rango: es un resumen, las horas reales las da
  // getSlots. Un cierre del día siguiente ("18:00 a 01:00") es el último
  async todayHours(
    business: { slug: string; timezone: string },
    memberIds: string[],
    now: DateTime = DateTime.now(),
  ): Promise<DayHours | null> {
    const [today] = await this.dailyHours(business, memberIds, 1, now);
    return today.hours;
  }

  // Lo que todayHours para cada uno de los próximos `days` días (desde hoy, en
  // la zona del negocio), con dos consultas en total. La página pública marca
  // como cerrados los días sin horario. Hoy es el día de la jornada en curso,
  // como en la Agenda (agendaDate): de madrugada, si un horario de quienes
  // atienden cerró después de la medianoche, sigue siendo el día anterior
  async dailyHours(
    business: { slug: string; timezone: string },
    memberIds: string[],
    days: number,
    now: DateTime = DateTime.now(),
  ): Promise<{ date: string; hours: DayHours | null }[]> {
    // Todos los días de la semana: hoy depende también del horario de ayer
    const hours = memberIds.length
      ? await this.prisma.workingHours.findMany({
          where: { memberId: { in: memberIds } },
          select: {
            memberId: true,
            weekday: true,
            opensAt: true,
            closesAt: true,
          },
        })
      : [];
    const today = DateTime.fromISO(
      agendaDate(now.toJSDate(), business.timezone, hours),
      { zone: business.timezone },
    ).startOf('day');
    const dates = Array.from({ length: days }, (_, i) =>
      today.plus({ days: i }),
    );
    const blocks = memberIds.length
      ? await this.prisma.timeBlock.findMany({
          where: {
            business: { slug: business.slug },
            // La última jornada puede terminar al día siguiente
            startsAt: { lt: today.plus({ days: days + 1 }).toJSDate() },
            endsAt: { gt: today.toJSDate() },
          },
          select: { memberId: true, startsAt: true, endsAt: true },
        })
      : [];
    return dates.map((day) => {
      const date = day.toISODate()!;
      const working = hours
        .filter((h) => h.weekday === day.weekday % 7)
        .map((h) => {
          // De la apertura al cierre, aunque sea del día siguiente
          const [span] = workingIntervals({
            date,
            timezone: business.timezone,
            opensAt: h.opensAt,
            closesAt: h.closesAt,
          });
          return { ...h, ...span };
        })
        .filter(
          (h) =>
            !blocks.some(
              (b) =>
                (b.memberId === null || b.memberId === h.memberId) &&
                b.startsAt <= h.startsAt &&
                b.endsAt >= h.endsAt,
            ),
        );
      const time = (d: Date) => d.getTime();
      const opens = [...working].sort(
        (a, b) => time(a.startsAt) - time(b.startsAt),
      )[0];
      const closes = [...working].sort(
        (a, b) => time(b.endsAt) - time(a.endsAt),
      )[0];
      return {
        date,
        hours: working.length
          ? {
              opensAt: opens.opensAt,
              closesAt: closes.closesAt,
            }
          : null,
      };
    });
  }

  // Un negocio recibe reservas solo cuando un dueño activo verificó el correo:
  // evita que una cuenta falsa use la plataforma para enviar correos a terceros.
  // Un dueño invitado entra verificado, pero solo invita un dueño verificado
  async acceptsBookings(business: { id: string } | { slug: string }) {
    const verifiedOwners = await this.prisma.member.count({
      where: {
        business,
        role: 'OWNER',
        active: true,
        user: { emailVerifiedAt: { not: null } },
      },
    });
    return verifiedOwners > 0;
  }
}

// Bloque de agenda para varios servicios seguidos: dura la suma, y las horas se
// ofrecen cada "servicio más corto" (con uno solo, igual que siempre: su duración)
export function blockFor(services: { durationMin: number }[]) {
  const durations = services.map((s) => s.durationMin);
  return {
    durationMin: durations.reduce((a, b) => a + b, 0),
    stepMin: Math.min(...durations),
  };
}
