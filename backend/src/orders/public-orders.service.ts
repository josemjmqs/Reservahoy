import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AvailabilityService } from '../availability/availability.service';
import { productLines } from '../bookings/booking-products';
import { PrismaService } from '../prisma/prisma.service';
import { resolveProductLines } from '../products/product-lines';
import { CreateOrderDto } from './dto/create-order.dto';
import { OPEN_ORDER, orderMoveError } from './order-status';

// Pedidos con el mismo correo en una hora, como las reservas: más es abuso
export const ORDERS_PER_EMAIL_PER_HOUR = 3;

const total = (lines: { unitPrice: number; quantity: number }[]) =>
  lines.reduce((sum, p) => sum + p.unitPrice * p.quantity, 0);

// Pedidos desde la página pública (docs/plan-productos.md, PR 3a-2): crearlo,
// verlo y cancelarlo con su enlace (`manageToken`, como una reserva). Sin
// correos todavía (PR 3b) y sin cobro (PR 4): se paga en el local
@Injectable()
export class PublicOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
  ) {}

  async create(slug: string, dto: CreateOrderDto) {
    const business = await this.prisma.business.findUnique({
      where: { slug },
      select: { id: true, demo: true },
    });
    if (!business) throw new NotFoundException('Negocio no encontrado');
    // Como una reserva: en la demo se prueba todo, pero no se guarda (si no,
    // cualquiera vería en el panel demo los datos de quien pidió)
    if (business.demo) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'DEMO_READ_ONLY',
        message:
          'Es un negocio de demostración: el pedido no se guarda. ¡Gracias por probar!',
      });
    }
    if (!(await this.availability.acceptsBookings({ id: business.id }))) {
      throw new ForbiddenException(
        'Este negocio todavía no recibe pedidos online',
      );
    }
    const recent = await this.prisma.order.count({
      where: {
        businessId: business.id,
        customer: { email: dto.email },
        createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
      },
    });
    if (recent >= ORDERS_PER_EMAIL_PER_HOUR) {
      throw new HttpException(
        'Demasiados pedidos con este correo, intenta más tarde',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const products = await resolveProductLines(
      this.prisma,
      business.id,
      dto.products,
      'Hay productos repetidos en el pedido',
    );

    const order = await this.prisma.$transaction(async (tx) => {
      // El mismo cliente de las reservas, por su correo dentro del negocio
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
      return tx.order.create({
        data: {
          notes: dto.notes,
          businessId: business.id,
          customerId: customer.id,
          items: {
            create: products.map((p, position) => ({
              productId: p.id,
              position,
              quantity: p.quantity,
              unitPrice: p.price,
            })),
          },
        },
        select: { id: true, status: true, manageToken: true, createdAt: true },
      });
    });
    const lines = products.map((p) => ({
      name: p.name,
      quantity: p.quantity,
      unitPrice: p.price,
    }));
    // Para el comprobante de la página pública (PR 3e)
    return { ...order, products: lines, total: total(lines) };
  }

  // Lo que ve el cliente con su enlace: el estado, lo que pidió y dónde
  // retirarlo. Sin sus datos ni las notas
  async get(token: string) {
    const order = await this.prisma.order.findUnique({
      where: { manageToken: token },
      select: {
        status: true,
        createdAt: true,
        readyAt: true,
        closedAt: true,
        cancelReason: true,
        pickupAt: true,
        items: {
          orderBy: { position: 'asc' },
          select: {
            quantity: true,
            unitPrice: true,
            product: { select: { name: true } },
          },
        },
        business: {
          // kind: los textos de la página según el rubro
          select: {
            name: true,
            slug: true,
            timezone: true,
            phone: true,
            address: true,
            kind: true,
          },
        },
      },
    });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    const { items, ...rest } = order;
    const products = productLines(items);
    return { ...rest, products, total: total(products) };
  }

  // Mientras no se haya retirado. Solo quien lo pasa a cancelado sigue (update
  // condicional): así el aviso a quienes manejan los pedidos (PR 3b) sale una
  // vez aunque se cancele dos veces al mismo tiempo
  async cancel(token: string) {
    const { count } = await this.prisma.order.updateMany({
      where: { manageToken: token, status: { in: [...OPEN_ORDER] } },
      data: { status: 'CANCELLED', closedAt: new Date() },
    });
    if (count === 1) return { status: 'CANCELLED' as const };
    const order = await this.prisma.order.findUnique({
      where: { manageToken: token },
      select: { status: true },
    });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    throw new ConflictException(orderMoveError(order.status, 'CANCELLED'));
  }
}
