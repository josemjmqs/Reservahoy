import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { OrderStatus, Prisma } from '@prisma/client';
import { can, getMembership, isOwner } from '../auth/membership';
import { productLines } from '../bookings/booking-products';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import { OrderNoticesService } from './order-notices.service';
import { orderTotal } from './order-total';
import {
  canMoveOrder,
  OPEN_ORDER,
  ORDER_FROM,
  orderMoveError,
  SEEN_ORDER,
} from './order-status';

// Retirados o cancelados: el historial puede crecer sin fin, así que se
// muestran solo los últimos
export const CLOSED_ORDERS_LIMIT = 100;

const ORDER_SELECT = {
  id: true,
  status: true,
  notes: true,
  pickupAt: true,
  createdAt: true,
  readyAt: true,
  closedAt: true,
  cancelReason: true,
  customer: { select: { name: true, email: true, phone: true } },
  // Con el nombre de ahora y el precio al pedir, como los de una reserva
  items: {
    orderBy: { position: 'asc' },
    select: {
      quantity: true,
      unitPrice: true,
      product: { select: { name: true } },
    },
  },
  // Si se cobró con Mercado Pago (docs/plan-cobro-pedidos.md), como el pago
  // de cada reserva en la Agenda. null si se paga al retirar
  payment: {
    select: {
      status: true,
      amount: true,
      total: true,
      paidAt: true,
      refundedAmount: true,
    },
  },
} satisfies Prisma.OrderSelect;

type OrderRow = Prisma.OrderGetPayload<{ select: typeof ORDER_SELECT }>;

const toView = ({ items, ...order }: OrderRow) => {
  const products = productLines(items);
  return {
    ...order,
    products,
    total: orderTotal(products),
  };
};

// Pedidos de productos en el panel (docs/plan-productos.md, PR 3a-1). No son
// de ningún profesional: los ven y manejan quienes tienen el permiso `orders`
// (dueños y recepción); el profesional recibe 403
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notices: OrderNoticesService,
  ) {}

  private async ordersMembership(userId: string) {
    const m = await getMembership(this.prisma, userId);
    if (!can(m, 'orders')) {
      throw new ForbiddenException('No puedes ver ni manejar los pedidos');
    }
    return m;
  }

  // Sin estado, los abiertos, el más antiguo primero (el que lleva más
  // esperando); retirados o cancelados, los últimos que se cerraron. Nunca
  // uno que no se pagó (SEEN_ORDER)
  async list(userId: string, status?: OrderStatus) {
    const { businessId } = await this.ordersMembership(userId);
    const open = !status || OPEN_ORDER.includes(status);
    const orders = await this.prisma.order.findMany({
      where: {
        businessId,
        status: status ?? { in: [...OPEN_ORDER] },
        ...SEEN_ORDER,
      },
      orderBy: open
        ? [{ createdAt: 'asc' }, { id: 'asc' }]
        : [{ closedAt: 'desc' }, { id: 'asc' }],
      take: open ? undefined : CLOSED_ORDERS_LIMIT,
      select: ORDER_SELECT,
    });
    return orders.map(toView);
  }

  // Solo pasa si el pedido sigue en un estado desde el que se puede (update
  // condicional): si dos personas lo cambian a la vez, la segunda recibe 409.
  // Así el aviso al cliente lo envía solo quien lo cambió: listo para retirar
  // y cancelado le escriben; volver a recibido y retirado, no
  async updateStatus(
    userId: string,
    id: string,
    { status, reason }: UpdateOrderStatusDto,
  ) {
    const m = await this.ordersMembership(userId);
    const { businessId } = m;
    const now = new Date();
    const data: Prisma.OrderUpdateManyMutationInput = { status };
    if (status === 'READY') data.readyAt = now;
    if (status === 'NEW') data.readyAt = null;
    if (status === 'PICKED_UP') data.closedAt = now;
    if (status === 'CANCELLED') {
      data.closedAt = now;
      data.cancelReason = reason?.trim() || null;
    }
    const { count } = await this.prisma.order.updateMany({
      where: { id, businessId, status: { in: [...ORDER_FROM[status]] } },
      data,
    });
    if (count === 0) {
      const current = await this.prisma.order.findFirst({
        where: { id, businessId },
        select: { status: true },
      });
      if (!current) throw new NotFoundException('Pedido no encontrado');
      // Llega aquí solo si el cambio no está permitido desde su estado
      if (!canMoveOrder(current.status, status)) {
        throw new ConflictException(orderMoveError(current.status, status));
      }
      // Cambió entre el update y la consulta: igual se respondió tarde
      throw new ConflictException(
        'El pedido cambió mientras tanto. Recarga la página para ver su estado',
      );
    }
    if (status === 'READY') void this.notices.ready(id);
    if (status === 'CANCELLED') {
      void this.notices.cancelledByBusiness(id, {
        memberId: m.memberId,
        owner: isOwner(m),
      });
    }
    return toView(
      await this.prisma.order.findUniqueOrThrow({
        where: { id },
        select: ORDER_SELECT,
      }),
    );
  }
}
