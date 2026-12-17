import { DateTime } from 'luxon';
import { productLine } from '../bookings/booking-products';

// Lo que muestra la notificación de una reserva nueva. Se ve en la pantalla
// bloqueada, a veces de un teléfono compartido: servicio, día y hora, y el
// profesional si no es quien la recibe; nunca datos del cliente (nombre,
// teléfono, correo, notas). El detalle está en la Agenda, que abre al tocarla
export interface PushMessage {
  title: string;
  body: string;
  // Ruta del panel que abre al tocarla
  url: string;
  // Una notificación por reserva: si llegara repetida, reemplaza a la anterior
  tag: string;
}

export interface NewBookingPushData {
  bookingId: string;
  serviceName: string;
  startsAt: Date;
  timezone: string;
  // Día de la Agenda donde aparece (agendaDate: de madrugada, el anterior)
  agendaDate: string;
  // Solo cuando quien la recibe no es el profesional que la atiende
  memberName?: string;
  now?: Date;
}

export function newBookingPush(data: NewBookingPushData): PushMessage {
  const start = DateTime.fromJSDate(data.startsAt, {
    zone: data.timezone,
  }).setLocale('es');
  const today = DateTime.fromJSDate(data.now ?? new Date(), {
    zone: data.timezone,
  }).startOf('day');
  const days = start.startOf('day').diff(today, 'days').days;
  const day =
    days === 0
      ? 'hoy'
      : days === 1
        ? 'mañana'
        : start.toFormat("cccc d 'de' LLLL");
  const parts = [data.serviceName, `${day}, ${start.toFormat('HH:mm')}`];
  if (data.memberName) parts.push(`con ${data.memberName}`);
  return {
    title: 'Nueva reserva',
    body: parts.join(' · '),
    url: `/dashboard/agenda?date=${data.agendaDate}`,
    tag: `booking-${data.bookingId}`,
  };
}

// Pedido de productos nuevo (docs/plan-productos.md, PR 3b), a quienes
// manejan los pedidos: qué productos, nunca datos del cliente. Abre la lista
// de pedidos
export function newOrderPush(data: {
  orderId: string;
  products: { name: string; quantity: number }[];
}): PushMessage {
  const SHOWN = 3;
  const lines = data.products.map(productLine);
  const rest = lines.length - SHOWN;
  return {
    title: 'Nuevo pedido',
    body:
      lines.slice(0, SHOWN).join(', ') +
      (rest > 0 ? ` y ${rest} más` : '') +
      ' · para retirar',
    url: '/dashboard/orders',
    tag: `order-${data.orderId}`,
  };
}
