import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { assertOwner, getMembership } from '../auth/membership';
import { OPEN_ORDER } from '../orders/order-status';
import { PrismaService } from '../prisma/prisma.service';
import { ERASED_NAME, erasedEmail, isErasedEmail } from './erased';
import { MIN_PHONE_DIGITS, phoneKey } from './phone';

// Los datos de un cliente (docs/plan-borrado.md, PR 2): el negocio es el
// responsable y atiende sus pedidos (acceso, borrado). Solo un dueño
const ACTIVE = ['PENDING', 'CONFIRMED'] as const;

const forbidden = 'Solo un dueño puede ver o borrar los datos de un cliente';

// Lo que se muestra de un cliente al buscarlo
const CUSTOMER_FIELDS = {
  id: true,
  name: true,
  email: true,
  phone: true,
  createdAt: true,
} as const;

// Por teléfono pueden ser varios (sin correo, cada reserva anotada desde el
// panel es un cliente nuevo); más que esto es que el número es de otro
export const PHONE_LOOKUP_LIMIT = 20;

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  // El cliente del negocio con ese correo (ya normalizado por el DTO), con
  // cuántas reservas tiene y cuántas por venir. Uno ya borrado no aparece
  async lookup(userId: string, email: string) {
    const membership = await getMembership(this.prisma, userId);
    assertOwner(membership, forbidden);
    const customer = await this.prisma.customer.findUnique({
      where: {
        businessId_email: { businessId: membership.businessId, email },
      },
      select: CUSTOMER_FIELDS,
    });
    if (!customer || isErasedEmail(customer.email)) {
      throw new NotFoundException('No hay un cliente con ese correo');
    }
    const [found] = await this.withBookings([customer]);
    return found;
  }

  // Los clientes del negocio con ese teléfono, escrito de cualquier forma
  // (phoneKey), los más nuevos primero, con sus reservas como lookup. Una lista,
  // vacía si no hay ninguno: sin correo, la misma persona puede ser varios
  // clientes. Uno borrado no aparece (queda sin teléfono)
  async lookupByPhone(userId: string, phone: string) {
    const membership = await getMembership(this.prisma, userId);
    assertOwner(membership, forbidden);
    const key = phoneKey(phone);
    if (key.length < MIN_PHONE_DIGITS) {
      throw new BadRequestException(
        `Escribe al menos ${MIN_PHONE_DIGITS} dígitos del teléfono`,
      );
    }
    // La clave de phoneKey, calculada en la base
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM (
        SELECT id, "createdAt",
          ltrim(regexp_replace(phone, '[^0-9]', '', 'g'), '0') AS digits
        FROM "Customer"
        WHERE "businessId" = ${membership.businessId} AND phone IS NOT NULL
      ) c
      WHERE CASE WHEN length(digits) = 11 AND digits LIKE '56%'
        THEN substr(digits, 3) ELSE digits END = ${key}
      ORDER BY "createdAt" DESC, id
      LIMIT ${PHONE_LOOKUP_LIMIT}`;
    if (!rows.length) return [];
    const customers = await this.prisma.customer.findMany({
      where: { id: { in: rows.map((r) => r.id) } },
      select: CUSTOMER_FIELDS,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return this.withBookings(customers.filter((c) => !isErasedEmail(c.email)));
  }

  // Cada cliente con cuántas reservas tiene y cuántas por venir
  private async withBookings<T extends { id: string }>(customers: T[]) {
    const ids = customers.map((c) => c.id);
    const [all, upcoming] = await Promise.all([
      this.prisma.booking.groupBy({
        by: ['customerId'],
        where: { customerId: { in: ids } },
        _count: { _all: true },
      }),
      this.prisma.booking.groupBy({
        by: ['customerId'],
        where: {
          customerId: { in: ids },
          status: { in: [...ACTIVE] },
          startsAt: { gte: new Date() },
        },
        _count: { _all: true },
      }),
    ]);
    const count = (rows: typeof all, id: string) =>
      rows.find((r) => r.customerId === id)?._count._all ?? 0;
    return customers.map((c) => ({
      ...c,
      bookings: count(all, c.id),
      upcoming: count(upcoming, c.id),
    }));
  }

  // Borra los datos del cliente y conserva sus reservas, pedidos y pagos sin
  // ellos: el nombre queda ERASED_NAME, el correo uno que no recibe
  // (erasedEmail), sin teléfono, y se borran las notas de sus reservas y
  // pedidos. Con reservas por venir o pedidos sin retirar (NEW o READY)
  // responde 409: primero se cancelan, así se le avisa. Repetirlo no cambia
  // nada. Si vuelve a reservar con su correo, queda como un cliente nuevo
  async erase(userId: string, customerId: string) {
    const membership = await getMembership(this.prisma, userId);
    assertOwner(membership, forbidden);
    return this.prisma.$transaction(async (tx) => {
      // La fila tomada: una reserva nueva con su correo (upsert del cliente)
      // espera a que termine y, como el correo ya cambió, crea otro cliente
      const [customer] = await tx.$queryRaw<
        { id: string; email: string | null }[]
      >`
        SELECT id, email FROM "Customer"
        WHERE id = ${customerId} AND "businessId" = ${membership.businessId}
        FOR UPDATE`;
      if (!customer) throw new NotFoundException('Cliente no encontrado');
      const bookings = await tx.booking.count({ where: { customerId } });
      if (isErasedEmail(customer.email)) {
        return { id: customerId, name: ERASED_NAME, bookings };
      }
      const upcoming = await tx.booking.count({
        where: {
          customerId,
          status: { in: [...ACTIVE] },
          startsAt: { gte: new Date() },
        },
      });
      if (upcoming > 0) {
        throw new ConflictException(
          'Tiene reservas por venir: cancélalas antes de borrar sus datos (así se le avisa)',
        );
      }
      // Un pedido sin retirar, igual: el negocio todavía tiene que avisarle
      const openOrders = await tx.order.count({
        where: { customerId, status: { in: [...OPEN_ORDER] } },
      });
      if (openOrders > 0) {
        throw new ConflictException(
          'Tiene pedidos sin retirar: márcalos como retirados o cancélalos antes de borrar sus datos',
        );
      }
      // Uno por pagar no está en el panel, pero un pago puede llegar: vence
      // en 20 minutos (HOLD_MS)
      const unpaidOrders = await tx.order.count({
        where: { customerId, status: 'PENDING' },
      });
      if (unpaidOrders > 0) {
        throw new ConflictException(
          'Tiene un pedido pagándose en Mercado Pago: vuelve a intentarlo en 20 minutos',
        );
      }
      await tx.customer.update({
        where: { id: customerId },
        data: {
          name: ERASED_NAME,
          email: erasedEmail(customerId),
          phone: null,
        },
      });
      await tx.booking.updateMany({
        where: { customerId, notes: { not: null } },
        data: { notes: null },
      });
      await tx.order.updateMany({
        where: { customerId, notes: { not: null } },
        data: { notes: null },
      });
      return { id: customerId, name: ERASED_NAME, bookings };
    });
  }
}
