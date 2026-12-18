import {
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { BOOKING_PRODUCTS, productLines } from './booking-products';
import { canCustomerCancel } from './cancel-notice';
import { bookingAmounts, ChargesService } from './charges.service';

@Injectable()
export class ManageBookingService {
  constructor(
    private readonly prisma: PrismaService,
    // Para cancelar una reserva por pagar y revisar su pago
    @Optional() private readonly charges?: ChargesService,
  ) {}

  private async findByToken(token: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { manageToken: token },
      select: {
        id: true,
        startsAt: true,
        endsAt: true,
        status: true,
        items: {
          orderBy: { position: 'asc' },
          select: {
            price: true,
            service: { select: { name: true, durationMin: true } },
          },
        },
        products: BOOKING_PRODUCTS,
        business: {
          // kind: los textos de la página según el rubro.
          // cancelNoticeMinutes: hasta cuándo puede cancelar con el enlace
          select: {
            name: true,
            timezone: true,
            phone: true,
            address: true,
            kind: true,
            cancelNoticeMinutes: true,
          },
        },
        // El pago, si se cobra al reservar. La dirección para pagar solo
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
    if (!booking) throw new NotFoundException('Reserva no encontrada');
    const { items, products: rows, payment, ...rest } = booking;
    const products = productLines(rows);
    return {
      ...rest,
      services: items.map((i) => i.service),
      products,
      // Lo que suman los servicios (el precio de cuando se reservó) y los
      // productos: el total que muestra /reserva/[token] si lleva productos.
      // null si un servicio no tiene precio: se paga en el local y el total no
      // se sabe (la página pública tampoco lo muestra al reservar)
      total: items.some((i) => i.price === null)
        ? null
        : bookingAmounts(
            items.map((i) => i.price),
            products.map((p) => ({ price: p.unitPrice, quantity: p.quantity })),
          ).reduce<number>((sum, a) => sum + (a ?? 0), 0),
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

  async get(token: string) {
    const { paymentId: _, ...view } = await this.findByToken(token);
    return view;
  }

  // El cliente volvió de Mercado Pago (/pago) o pregunta por su pago: se
  // revisa en Mercado Pago antes de responder la reserva
  async syncPayment(token: string) {
    const { paymentId } = await this.findByToken(token);
    if (paymentId) await this.charges?.sync(paymentId);
    return this.get(token);
  }

  async cancel(token: string) {
    const booking = await this.findByToken(token);

    if (booking.status === 'CANCELLED') {
      throw new ConflictException('La reserva ya está cancelada');
    }
    if (booking.status !== 'PENDING' && booking.status !== 'CONFIRMED') {
      throw new ConflictException('Esta reserva ya no se puede cancelar');
    }
    if (booking.startsAt.getTime() <= Date.now()) {
      throw new ConflictException('La reserva ya pasó');
    }
    // Fuera del plazo del negocio (el vigente, no el de cuando se reservó):
    // habla con el negocio, que la cancela desde la Agenda
    if (
      !canCustomerCancel(
        booking,
        booking.business.cancelNoticeMinutes,
        Date.now(),
      )
    ) {
      throw new ConflictException(
        'Ya no se puede cancelar por el enlace: comunícate con el negocio',
      );
    }
    // Por pagar: primero la order, para que ya no se pueda pagar
    await this.charges?.release({ bookingId: booking.id });

    // Solo quien la pasa de activa a cancelada avisa: dos cancelaciones al
    // mismo tiempo no mandan dos correos a los dueños
    const { count } = await this.prisma.booking.updateMany({
      where: { id: booking.id, status: { in: ['PENDING', 'CONFIRMED'] } },
      data: { status: 'CANCELLED' },
    });
    if (count !== 1) {
      throw new ConflictException('La reserva ya está cancelada');
    }
    // Pagada: los dueños deciden si devuelven (docs/plan-pagos.md)
    void this.charges?.notifyPaidCancellation(booking.id, null);
    return { status: 'CANCELLED' as const };
  }
}
