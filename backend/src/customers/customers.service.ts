import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { assertOwner, getMembership } from '../auth/membership';
import { PrismaService } from '../prisma/prisma.service';
import { ERASED_NAME, erasedEmail, isErasedEmail } from './erased';

// Los datos de un cliente (docs/plan-borrado.md, PR 2): el negocio es el
// responsable y atiende sus pedidos (acceso, borrado). Solo un dueño
const ACTIVE = ['PENDING', 'CONFIRMED'] as const;

const forbidden = 'Solo un dueño puede ver o borrar los datos de un cliente';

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
      select: {
        id: true,
        name: true,
        email: true,
        phone: true,
        createdAt: true,
      },
    });
    if (!customer || isErasedEmail(customer.email)) {
      throw new NotFoundException('No hay un cliente con ese correo');
    }
    const [bookings, upcoming] = await Promise.all([
      this.prisma.booking.count({ where: { customerId: customer.id } }),
      this.prisma.booking.count({
        where: {
          customerId: customer.id,
          status: { in: [...ACTIVE] },
          startsAt: { gte: new Date() },
        },
      }),
    ]);
    return { ...customer, bookings, upcoming };
  }

  // Borra los datos del cliente y conserva sus reservas y pagos sin ellos: el
  // nombre queda ERASED_NAME, el correo uno que no recibe (erasedEmail), sin
  // teléfono, y se borran las notas de sus reservas. Con reservas por venir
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
      return { id: customerId, name: ERASED_NAME, bookings };
    });
  }
}
