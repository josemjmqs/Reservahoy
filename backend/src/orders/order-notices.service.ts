import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import * as Sentry from '@sentry/nestjs';
import { rolesWith } from '../auth/membership';
import { productLines } from '../bookings/booking-products';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { newOrderPush } from '../push/push-message';
import { PushService } from '../push/push.service';
import { orderTotal } from './order-total';
import { weeklyHours } from './weekly-hours';

const ORDER_FOR_NOTICE = {
  id: true,
  notes: true,
  cancelReason: true,
  manageToken: true,
  businessId: true,
  customer: { select: { name: true, email: true, phone: true } },
  items: {
    orderBy: { position: 'asc' },
    select: {
      quantity: true,
      unitPrice: true,
      product: { select: { name: true } },
    },
  },
  business: {
    select: { name: true, slug: true, phone: true, address: true },
  },
} satisfies Prisma.OrderSelect;

type NoticeOrder = Prisma.OrderGetPayload<{ select: typeof ORDER_FOR_NOTICE }>;

// Avisos de un pedido (docs/plan-productos.md, PR 3b). Cada uno lo llama solo
// quien cambió el estado (update condicional en OrdersService y
// PublicOrdersService), así sale una sola vez; se llaman sin await (void) y
// nunca lanzan: un aviso que falla no deshace el pedido
@Injectable()
export class OrderNoticesService {
  private readonly logger = new Logger(OrderNoticesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly push: PushService,
  ) {}

  // Pedido nuevo: al cliente (qué pidió, dónde y cuándo retirarlo) y a quienes
  // manejan los pedidos, por correo y push
  received(orderId: string) {
    return this.safely('pedido nuevo', { id: orderId }, async (order) => {
      const [hours, staff] = await Promise.all([
        this.hours(order.businessId),
        this.staff(order.businessId),
      ]);
      const products = productLines(order.items);
      await Promise.all([
        this.notifications.orderReceived({
          ...this.customerData(order),
          manageToken: order.manageToken,
          businessAddress: order.business.address,
          hours,
        }),
        ...staff.map((m) =>
          this.notifications.newOrderForStaff(this.staffData(order, m)),
        ),
        this.push.notify(
          staff.map((m) => m.id),
          newOrderPush({ orderId: order.id, products }),
        ),
      ]);
    });
  }

  // Listo para retirar, al cliente
  ready(orderId: string) {
    return this.safely('pedido listo', { id: orderId }, async (order) => {
      await this.notifications.orderReady({
        ...this.customerData(order),
        manageToken: order.manageToken,
        businessAddress: order.business.address,
        hours: await this.hours(order.businessId),
      });
    });
  }

  // Cancelado desde el panel, al cliente, con el motivo si lo hay
  cancelledByBusiness(orderId: string) {
    return this.safely(
      'pedido cancelado por el negocio',
      { id: orderId },
      async (order) => {
        await this.notifications.orderCancelledByBusiness({
          ...this.customerData(order),
          businessSlug: order.business.slug,
          reason: order.cancelReason,
        });
      },
    );
  }

  // Cancelado por el cliente con su enlace, a quienes manejan los pedidos
  cancelledByCustomer(manageToken: string) {
    return this.safely(
      'pedido cancelado por el cliente',
      { manageToken },
      async (order) => {
        const staff = await this.staff(order.businessId);
        await Promise.all(
          staff.map((m) =>
            this.notifications.orderCancelledByCustomer(
              this.staffData(order, m),
            ),
          ),
        );
      },
    );
  }

  private async safely(
    label: string,
    where: Prisma.OrderWhereUniqueInput,
    notice: (order: NoticeOrder) => Promise<void>,
  ): Promise<void> {
    try {
      const order = await this.prisma.order.findUnique({
        where,
        select: ORDER_FOR_NOTICE,
      });
      if (order) await notice(order);
    } catch (e) {
      Sentry.captureException(e);
      this.logger.error(`Error avisando el ${label}`, e as Error);
    }
  }

  // Un pedido no es de nadie: dueños y recepción (permiso `orders`) activos,
  // con cuenta y con los avisos de todas las reservas (ALL). Con OWN o NONE no
  // llega; nunca a un profesional
  private staff(businessId: string) {
    return this.prisma.member.findMany({
      where: {
        businessId,
        active: true,
        userId: { not: null },
        role: { in: rolesWith('orders') },
        newBookingsScope: 'ALL',
      },
      select: { id: true, user: { select: { email: true, name: true } } },
    });
  }

  // El horario de quienes atienden, como en la página pública
  private async hours(businessId: string) {
    return weeklyHours(
      await this.prisma.workingHours.findMany({
        where: { member: { businessId, active: true, bookable: true } },
        select: { weekday: true, opensAt: true, closesAt: true },
      }),
    );
  }

  private customerData(order: NoticeOrder) {
    const products = productLines(order.items);
    return {
      to: order.customer.email,
      customerName: order.customer.name,
      businessName: order.business.name,
      businessPhone: order.business.phone,
      products,
      total: orderTotal(products),
    };
  }

  private staffData(
    order: NoticeOrder,
    member: { user: { email: string; name: string } | null },
  ) {
    const { products, total } = this.customerData(order);
    return {
      to: member.user!.email,
      recipientName: member.user!.name,
      businessName: order.business.name,
      customerName: order.customer.name,
      customerEmail: order.customer.email,
      customerPhone: order.customer.phone,
      products,
      total,
      notes: order.notes,
    };
  }
}
