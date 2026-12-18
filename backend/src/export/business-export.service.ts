import { Injectable } from '@nestjs/common';
import { BookingStatus, OrderStatus, PaymentStatus } from '@prisma/client';
import { DateTime } from 'luxon';
import { assertOwner, getMembership } from '../auth/membership';
import { isErasedEmail } from '../customers/erased';
import { SEEN_ORDER } from '../orders/order-status';
import { orderTotal } from '../orders/order-total';
import { PrismaService } from '../prisma/prisma.service';
import { toCsv } from './csv';

// Descargar los datos del negocio (docs/plan-borrado.md, PR 3): la copia que
// se le ofrece antes de cerrar y lo que pide un cliente al ejercer su derecho
// de acceso (el dueño filtra la planilla). Solo un dueño, y solo lo suyo
const forbidden = 'Solo un dueño puede descargar los datos del negocio';

const BOOKING_STATUS: Record<BookingStatus, string> = {
  PENDING: 'Pendiente',
  CONFIRMED: 'Confirmada',
  COMPLETED: 'Completada',
  CANCELLED: 'Cancelada',
  NO_SHOW: 'No se presentó',
};

const PAYMENT_STATUS: Record<PaymentStatus, string> = {
  PENDING: 'Por pagar',
  APPROVED: 'Pagado',
  EXPIRED: 'Venció sin pagar',
  CANCELLED: 'Anulado antes de pagar',
  WAIVED: 'Confirmada sin pago',
  UNMATCHED: 'Pagado sin hora',
  REFUNDED: 'Devuelto',
  CHARGED_BACK: 'Contracargo',
};

const ORDER_STATUS: Record<OrderStatus, string> = {
  PENDING: 'Por pagar',
  NEW: 'Recibido',
  READY: 'Listo para retirar',
  PICKED_UP: 'Retirado',
  CANCELLED: 'Cancelado',
};

export type CsvFile = { filename: string; csv: string };

@Injectable()
export class BusinessExportService {
  constructor(private readonly prisma: PrismaService) {}

  private async business(userId: string) {
    const membership = await getMembership(this.prisma, userId);
    assertOwner(membership, forbidden);
    return this.prisma.business.findUniqueOrThrow({
      where: { id: membership.businessId },
      select: { id: true, slug: true, timezone: true },
    });
  }

  private filename(kind: string, slug: string, timezone: string) {
    const today = DateTime.now().setZone(timezone).toISODate();
    return `${kind}-${slug}-${today}.csv`;
  }

  async customers(userId: string): Promise<CsvFile> {
    const business = await this.business(userId);
    const zone = (d: Date) => DateTime.fromJSDate(d).setZone(business.timezone);
    const customers = await this.prisma.customer.findMany({
      where: { businessId: business.id },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        name: true,
        email: true,
        phone: true,
        createdAt: true,
        _count: { select: { bookings: true } },
      },
    });
    const csv = toCsv(
      ['Nombre', 'Correo', 'Teléfono', 'Cliente desde', 'Reservas'],
      customers.map((c) => [
        c.name,
        // Uno que pidió borrar sus datos queda sin correo
        isErasedEmail(c.email) ? null : c.email,
        c.phone,
        zone(c.createdAt).toISODate(),
        c._count.bookings,
      ]),
    );
    return {
      filename: this.filename('clientes', business.slug, business.timezone),
      csv,
    };
  }

  async bookings(userId: string): Promise<CsvFile> {
    const business = await this.business(userId);
    const zone = (d: Date) => DateTime.fromJSDate(d).setZone(business.timezone);
    const bookings = await this.prisma.booking.findMany({
      where: { businessId: business.id },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      select: {
        startsAt: true,
        endsAt: true,
        status: true,
        notes: true,
        createdAt: true,
        member: { select: { displayName: true } },
        customer: { select: { name: true, email: true, phone: true } },
        items: {
          orderBy: { position: 'asc' },
          select: { service: { select: { name: true } } },
        },
        products: {
          orderBy: { position: 'asc' },
          select: { quantity: true, product: { select: { name: true } } },
        },
        payment: {
          select: {
            status: true,
            amount: true,
            total: true,
            refundedAmount: true,
          },
        },
      },
    });
    const csv = toCsv(
      [
        'Fecha',
        'Inicio',
        'Término',
        'Servicios',
        'Productos',
        'Profesional',
        'Estado',
        'Cliente',
        'Correo',
        'Teléfono',
        'Notas',
        'Pago',
        'Monto del pago',
        'Total',
        'Devuelto',
        'Reservada el',
      ],
      bookings.map((b) => {
        const start = zone(b.startsAt);
        const p = b.payment;
        return [
          start.toISODate(),
          start.toFormat('HH:mm'),
          zone(b.endsAt).toFormat('HH:mm'),
          b.items.map((i) => i.service.name).join(' + '),
          b.products
            .map((l) => `${l.quantity} × ${l.product.name}`)
            .join(' + '),
          b.member.displayName,
          // PENDING con pago es "por pagar"; sin pago (la demo), pendiente
          b.status === 'PENDING' && p?.status === 'PENDING'
            ? 'Por pagar'
            : BOOKING_STATUS[b.status],
          b.customer.name,
          isErasedEmail(b.customer.email) ? null : b.customer.email,
          b.customer.phone,
          b.notes,
          p ? PAYMENT_STATUS[p.status] : null,
          p?.amount,
          p?.total,
          p && p.refundedAmount > 0 ? p.refundedAmount : null,
          zone(b.createdAt).toFormat('yyyy-MM-dd HH:mm'),
        ];
      }),
    );
    return {
      filename: this.filename('reservas', business.slug, business.timezone),
      csv,
    };
  }

  // Los pedidos de productos (docs/plan-productos.md, 3c), del más antiguo al
  // más nuevo, con el precio de cuando se pidieron
  async orders(userId: string): Promise<CsvFile> {
    const business = await this.business(userId);
    const stamp = (d: Date | null) =>
      d &&
      DateTime.fromJSDate(d)
        .setZone(business.timezone)
        .toFormat('yyyy-MM-dd HH:mm');
    // Sin los que no se pagaron: el negocio nunca los vio
    const orders = await this.prisma.order.findMany({
      where: { businessId: business.id, ...SEEN_ORDER },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        status: true,
        notes: true,
        createdAt: true,
        readyAt: true,
        closedAt: true,
        cancelReason: true,
        customer: { select: { name: true, email: true, phone: true } },
        items: {
          orderBy: { position: 'asc' },
          select: {
            quantity: true,
            unitPrice: true,
            product: { select: { name: true } },
          },
        },
      },
    });
    const csv = toCsv(
      [
        'Pedido el',
        'Productos',
        'Total',
        'Estado',
        'Cliente',
        'Correo',
        'Teléfono',
        'Notas',
        'Listo el',
        'Cerrado el',
        'Motivo de cancelación',
      ],
      orders.map((o) => [
        stamp(o.createdAt),
        o.items.map((l) => `${l.quantity} × ${l.product.name}`).join(' + '),
        orderTotal(o.items),
        ORDER_STATUS[o.status],
        o.customer.name,
        isErasedEmail(o.customer.email) ? null : o.customer.email,
        o.customer.phone,
        o.notes,
        stamp(o.readyAt),
        stamp(o.closedAt),
        o.cancelReason,
      ]),
    );
    return {
      filename: this.filename('pedidos', business.slug, business.timezone),
      csv,
    };
  }
}
