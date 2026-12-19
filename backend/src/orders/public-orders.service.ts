import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AvailabilityService } from '../availability/availability.service';
import { kindFeatures } from '../business/kind-features';
import { productLines } from '../bookings/booking-products';
import {
  bookingAmounts,
  ChargesService,
  HOLD_MS,
} from '../bookings/charges.service';
import { PrismaService } from '../prisma/prisma.service';
import { resolveProductLines } from '../products/product-lines';
import { CreateOrderDto } from './dto/create-order.dto';
import { OrderNoticesService } from './order-notices.service';
import { ORDERS_CHARGED, orderMoveError } from './order-status';
import { orderTotal } from './order-total';
import { pickupHours, weeklyHourGroups } from './weekly-hours';

// Pedidos con el mismo correo en una hora, como las reservas: más es abuso
export const ORDERS_PER_EMAIL_PER_HOUR = 3;

// Pedidos desde la página pública (docs/plan-productos.md, PR 3a-2): crearlo,
// verlo y cancelarlo con su enlace (`manageToken`, como una reserva), con sus
// avisos (OrderNoticesService, PR 3b). Un negocio que cobra las reservas cobra
// también los pedidos, con el mismo abono (docs/plan-cobro-pedidos.md, 4e)
@Injectable()
export class PublicOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly availability: AvailabilityService,
    private readonly notices: OrderNoticesService,
    // Opcional solo para las pruebas que no cobran
    @Optional() private readonly charges?: ChargesService,
  ) {
    // Un pedido pagado avisa como uno nuevo: recién ahí el negocio lo ve
    charges?.setOrderAnnouncer((orderId) => this.notices.received(orderId));
  }

  async create(slug: string, dto: CreateOrderDto) {
    const business = await this.prisma.business.findUnique({
      where: { slug },
      select: {
        id: true,
        demo: true,
        kind: true,
        depositPercent: true,
        paymentPolicy: true,
      },
    });
    if (!business) throw new NotFoundException('Negocio no encontrado');
    // En canchas los productos van con el arriendo (kindFeatures)
    if (!kindFeatures(business.kind).productOrders) {
      throw new BadRequestException(
        'En este negocio los productos se suman a una reserva',
      );
    }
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
        // Los que no se pagaron no cuentan: el cliente puede reintentar (como
        // las reservas en BookingsService.create)
        NOT: { payment: { status: { in: ['EXPIRED', 'CANCELLED'] } } },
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

    // Como una reserva (BookingsService.create): con cobro, el pedido nace por
    // pagar con su Payment, y la order de Mercado Pago se crea después
    if (ORDERS_CHARGED && business.depositPercent !== null && !this.charges) {
      throw new ServiceUnavailableException(
        'No pudimos conectar con Mercado Pago. Intenta de nuevo en unos minutos',
      );
    }
    const quote = ORDERS_CHARGED
      ? ((await this.charges?.quote(business, bookingAmounts([], products))) ??
        null)
      : null;
    // Uno por pagar por correo: el anterior se suelta (las reservas, no)
    if (quote) {
      await this.charges!.releaseCustomerPending(
        business.id,
        dto.email,
        'order',
      );
    }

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
      const created = await tx.order.create({
        data: {
          ...(quote && { status: 'PENDING' as const }),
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
      const payment =
        quote &&
        (await tx.payment.create({
          data: {
            ...quote,
            expiresAt: new Date(Date.now() + HOLD_MS),
            productOrderId: created.id,
            businessId: business.id,
          },
        }));
      return { ...created, paymentId: payment ? payment.id : null };
    });
    const { paymentId, ...created } = order;
    const lines = products.map((p) => ({
      name: p.name,
      quantity: p.quantity,
      unitPrice: p.price,
    }));
    // Para el comprobante de la página pública (PR 3e)
    const result = { ...created, products: lines, total: orderTotal(lines) };
    if (quote && paymentId) {
      // Los avisos salen al pagar (setOrderAnnouncer). Si Mercado Pago falla,
      // el pedido se cancela y responde 503
      const checkoutUrl = await this.charges!.start(paymentId);
      return {
        ...result,
        payment: { amount: quote.amount, total: quote.total, checkoutUrl },
      };
    }
    void this.notices.received(order.id);
    return result;
  }

  // Lo que ve el cliente con su enlace: el estado, lo que pidió, dónde
  // retirarlo y el pago. Sin sus datos ni las notas
  async get(token: string) {
    const { paymentId: _, ...view } = await this.findByToken(token);
    return view;
  }

  // El cliente volvió de Mercado Pago (/pago) o pregunta por su pago: se
  // revisa en Mercado Pago antes de responder el pedido. Como el de las
  // reservas (ManageBookingService.syncPayment)
  async syncPayment(token: string) {
    const { paymentId } = await this.findByToken(token);
    if (paymentId) await this.charges?.sync(paymentId);
    return this.get(token);
  }

  private async findByToken(token: string) {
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
            id: true,
            name: true,
            slug: true,
            timezone: true,
            phone: true,
            address: true,
            kind: true,
          },
        },
        // El pago, si se cobró al pedir. La dirección para pagar solo
        // mientras está por pagar
        payment: {
          select: {
            id: true,
            status: true,
            amount: true,
            total: true,
            policyText: true,
            checkoutUrl: true,
            expiresAt: true,
            paidAt: true,
            refundedAmount: true,
          },
        },
      },
    });
    if (!order) throw new NotFoundException('Pedido no encontrado');
    const {
      items,
      payment,
      business: { id: businessId, ...business },
      ...rest
    } = order;
    const products = productLines(items);
    return {
      ...rest,
      // Dónde y cuándo retirarlo: el horario de la semana, como en el correo
      business: {
        ...business,
        hours: weeklyHourGroups(await pickupHours(this.prisma, businessId)),
      },
      products,
      total: orderTotal(products),
      payment: payment && {
        status: payment.status,
        amount: payment.amount,
        total: payment.total,
        policyText: payment.policyText,
        checkoutUrl: payment.status === 'PENDING' ? payment.checkoutUrl : null,
        expiresAt: payment.expiresAt,
        paidAt: payment.paidAt,
        refundedAmount: payment.refundedAmount,
      },
      paymentId: payment?.id ?? null,
    };
  }

  // Solo mientras esté por pagar o recibido (CUSTOMER_CANCELLABLE_ORDER). Solo
  // quien lo pasa a cancelado avisa a quienes manejan los pedidos (update
  // condicional): sale una vez aunque se cancele dos veces al mismo tiempo
  async cancel(token: string) {
    const found = await this.prisma.order.findUnique({
      where: { manageToken: token },
      select: { id: true, status: true },
    });
    if (!found) throw new NotFoundException('Pedido no encontrado');
    // Por pagar: primero la order de Mercado Pago, para que ya no se pueda
    // pagar. El negocio nunca lo vio: sin avisos. Si justo se pagó, ya está
    // recibido y se cancela como tal; un pago que llegue después queda sin
    // pedido (UNMATCHED)
    if (found.status === 'PENDING') {
      await this.charges?.release({ productOrderId: found.id });
      const { count } = await this.prisma.order.updateMany({
        where: { id: found.id, status: 'PENDING' },
        data: { status: 'CANCELLED', closedAt: new Date() },
      });
      if (count === 1) return { status: 'CANCELLED' as const };
    }
    const { count } = await this.prisma.order.updateMany({
      where: { id: found.id, status: 'NEW' },
      data: { status: 'CANCELLED', closedAt: new Date() },
    });
    if (count === 1) {
      void this.notices.cancelledByCustomer(token);
      return { status: 'CANCELLED' as const };
    }
    const order = await this.prisma.order.findUniqueOrThrow({
      where: { id: found.id },
      select: { status: true },
    });
    if (order.status === 'READY') {
      throw new ConflictException(
        'El pedido ya está listo para retirar: para cancelarlo, comunícate con el negocio',
      );
    }
    throw new ConflictException(orderMoveError(order.status, 'CANCELLED'));
  }
}
