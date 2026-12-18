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
import { pickupHours, weeklyHours } from './weekly-hours';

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
  // Si se cobró con Mercado Pago (docs/plan-cobro-pedidos.md)
  payment: {
    select: { status: true, amount: true, total: true, policyText: true },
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

  // Cancelado desde el panel, al cliente, con el motivo si lo hay y lo
  // pagado. Uno pagado que no canceló un dueño (recepción), también a los
  // dueños, que son quienes devuelven
  cancelledByBusiness(
    orderId: string,
    by: { memberId: string; owner: boolean },
  ) {
    return this.safely(
      'pedido cancelado por el negocio',
      { id: orderId },
      async (order) => {
        const paid = paidOf(order);
        await Promise.all([
          this.notifications.orderCancelledByBusiness({
            ...this.customerData(order),
            businessSlug: order.business.slug,
            reason: order.cancelReason,
            paid: paid ?? undefined,
          }),
          paid && !by.owner
            ? this.paidCancellation(order, paid, by.memberId)
            : null,
        ]);
      },
    );
  }

  // Cancelado por el cliente con su enlace, a quienes manejan los pedidos. Si
  // lo había pagado, los dueños reciben en cambio el aviso con lo pagado y la
  // política (paidOrderCancelledForOwner), aunque no tengan los avisos de
  // reservas nuevas
  cancelledByCustomer(manageToken: string) {
    return this.safely(
      'pedido cancelado por el cliente',
      { manageToken },
      async (order) => {
        const paid = paidOf(order);
        const staff = (await this.staff(order.businessId)).filter(
          (m) => !paid || m.role !== 'OWNER',
        );
        await Promise.all([
          ...staff.map((m) =>
            this.notifications.orderCancelledByCustomer(
              this.staffData(order, m),
            ),
          ),
          paid ? this.paidCancellation(order, paid, null) : null,
        ]);
      },
    );
  }

  // A cada dueño activo: un pedido pagado se canceló, con lo pagado y la
  // política. `memberId`: quién lo canceló desde el panel (null: el cliente)
  private async paidCancellation(
    order: NoticeOrder,
    paid: { amount: number; policy: string },
    memberId: string | null,
  ) {
    const [owners, by] = await Promise.all([
      this.prisma.member.findMany({
        where: {
          businessId: order.businessId,
          role: 'OWNER',
          active: true,
          userId: { not: null },
        },
        select: { displayName: true, user: { select: { email: true } } },
      }),
      memberId
        ? this.prisma.member.findUnique({
            where: { id: memberId },
            select: { displayName: true },
          })
        : null,
    ]);
    await Promise.all(
      owners.map((o) =>
        this.notifications.paidOrderCancelledForOwner({
          to: o.user!.email,
          recipientName: o.displayName,
          businessName: order.business.name,
          customerName: order.customer.name,
          customerEmail: order.customer.email,
          customerPhone: order.customer.phone,
          products: productLines(order.items),
          amount: paid.amount,
          policy: paid.policy,
          cancelledBy: memberId ? (by?.displayName ?? 'Recepción') : null,
        }),
      ),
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
      select: {
        id: true,
        role: true,
        user: { select: { email: true, name: true } },
      },
    });
  }

  // El horario de quienes atienden, como en la página pública
  private async hours(businessId: string) {
    return weeklyHours(await pickupHours(this.prisma, businessId));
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
      paid: orderPaid(order),
    };
  }

  private staffData(
    order: NoticeOrder,
    member: { user: { email: string; name: string } | null },
  ) {
    const { products, total, paid } = this.customerData(order);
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
      paid,
    };
  }
}

// Lo pagado con Mercado Pago y el total, para los correos del pedido (lo que
// falta se paga al retirar). Como paidOf: solo si está pagado
function orderPaid(order: NoticeOrder) {
  const p = order.payment;
  return p?.status === 'APPROVED' ? { amount: p.amount, total: p.total } : null;
}

// Lo pagado con Mercado Pago y la política, si el pedido está pagado (uno
// devuelto o desconocido ya no se dice pagado, como en las reservas)
function paidOf(order: NoticeOrder) {
  const p = order.payment;
  return p?.status === 'APPROVED'
    ? { amount: p.amount, policy: p.policyText }
    : null;
}
