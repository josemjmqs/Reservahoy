// Pedidos de productos en el panel (docs/plan-productos.md, 3c): lo que manda
// GET /orders y las reglas de sus cambios de estado, iguales a las del backend
// (orders/order-status.ts y orders.service.ts; shared-rules.spec.ts)
import type { BookingProductLine } from "./booking-products";
import { formatPrice } from "./payments";
import type { BookingPaymentStatus, ManagedPayment } from "./types";

// PENDING: por pagar (docs/plan-cobro-pedidos.md); el panel no lo ve ni lo
// mueve, y GET /orders no lo manda
export type OrderStatus =
  | "PENDING"
  | "NEW"
  | "READY"
  | "PICKED_UP"
  | "CANCELLED";

export interface PanelOrder {
  id: string;
  status: OrderStatus;
  notes: string | null;
  // Hora de retiro que eligió el cliente (pensado para la comida): ninguna
  // pantalla la pide todavía
  pickupAt: string | null;
  createdAt: string;
  readyAt: string | null;
  closedAt: string | null;
  cancelReason: string | null;
  customer: { name: string; email: string | null; phone: string | null };
  products: BookingProductLine[];
  total: number;
  // Si se cobró con Mercado Pago (docs/plan-cobro-pedidos.md). null si se
  // paga al retirar; falta en un backend anterior
  payment?: OrderPayment | null;
}

export interface OrderPayment {
  status: BookingPaymentStatus;
  // Lo cobrado y la suma de los productos, en pesos
  amount: number;
  total: number;
  paidAt: string | null;
  // Lo devuelto desde Mercado Pago (una devolución parcial deja el pago
  // APPROVED)
  refundedAmount: number;
}

// Pagado con Mercado Pago (y no devuelto ni desconocido): cancelarlo no lo
// devuelve, así que el diálogo lo dice
export const paidAmount = (o: PanelOrder) =>
  o.payment?.status === "APPROVED" ? o.payment.amount : null;

// El pago de un pedido, bajo el total: lo pagado y lo que queda al retirar, o
// en qué quedó. Como paymentLine de la Agenda (lib/agenda.ts), pero el panel
// nunca ve un pedido por pagar ni uno que venció sin pagarse (SEEN_ORDER del
// backend): esos no dicen nada
export function orderPaymentLine(o: PanelOrder) {
  const p = o.payment;
  if (!p) return null;
  const amount = formatPrice(p.amount);
  const refunded = p.refundedAmount
    ? ` · se le devolvieron ${formatPrice(p.refundedAmount)}`
    : "";
  switch (p.status) {
    case "APPROVED":
      if (refunded)
        return { tone: "text-gray-600", text: `Pagó ${amount}${refunded}` };
      // Cancelado después de pagar: la devolución la hace un dueño desde su
      // cuenta de Mercado Pago (Reservahoy no tiene el dinero)
      if (o.status === "CANCELLED")
        return {
          tone: "text-amber-700",
          text: `Pagó ${amount} · la devolución, si corresponde, se hace desde Mercado Pago`,
        };
      return {
        tone: "text-green-700",
        text:
          p.amount < p.total
            ? `Abono pagado ${amount} · quedan ${formatPrice(p.total - p.amount)} al retirar`
            : `Pagado ${amount}`,
      };
    case "UNMATCHED":
      return {
        tone: "text-red-700",
        text: refunded
          ? `Pagó ${amount} cuando el pedido ya estaba cancelado${refunded}`
          : `Pagó ${amount} cuando el pedido ya estaba cancelado: devuélveselo desde Mercado Pago`,
      };
    case "REFUNDED":
      return { tone: "text-gray-600", text: `Pago de ${amount} devuelto` };
    case "CHARGED_BACK":
      return {
        tone: "text-red-700",
        text: `Pago de ${amount} revertido en Mercado Pago`,
      };
    default:
      return null;
  }
}

// Desde qué estados se llega a cada uno: a listo solo desde recibido, de
// vuelta a recibido desde listo, y retirado o cancelado desde uno abierto
export const ORDER_FROM: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING: [],
  NEW: ["READY"],
  READY: ["NEW"],
  PICKED_UP: ["NEW", "READY"],
  CANCELLED: ["NEW", "READY"],
};

// Los que el negocio todavía tiene que entregar
export const OPEN_ORDER: readonly OrderStatus[] = ["NEW", "READY"];

// Lo que el cliente cancela con su enlace (/pedido/[token]): uno por pagar o
// recibido; listo para retirar, habla con el negocio. Igual que en el backend
// (orders/order-status.ts), lo revisa backend/src/shared-rules.spec.ts
export const CUSTOMER_CANCELLABLE_ORDER: readonly OrderStatus[] = [
  "PENDING",
  "NEW",
];

export const canMoveOrder = (from: OrderStatus, to: OrderStatus) =>
  ORDER_FROM[to].includes(from);

// Retirados o cancelados: GET /orders?status= trae solo los últimos
export const CLOSED_ORDERS_LIMIT = 100;

export const ORDER_LABELS: Record<OrderStatus, string> = {
  PENDING: "Por pagar",
  NEW: "Recibido",
  READY: "Listo para retirar",
  PICKED_UP: "Retirado",
  CANCELLED: "Cancelado",
};

// Cuánto pasó desde una fecha: "recién", "hace 25 min", "hace 2 h", "hace 3 días"
export function elapsed(from: string, now: Date): string {
  const min = Math.floor((now.getTime() - new Date(from).getTime()) / 60000);
  if (min < 1) return "recién";
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `hace ${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? "hace 1 día" : `hace ${d} días`;
}

// GET /public/orders/:token: lo que ve el cliente con su enlace
// (/pedido/[token]), sin sus datos ni las notas
export interface PublicOrder {
  status: OrderStatus;
  createdAt: string;
  readyAt: string | null;
  closedAt: string | null;
  cancelReason: string | null;
  pickupAt: string | null;
  products: BookingProductLine[];
  total: number;
  business: {
    name: string;
    slug: string;
    timezone: string;
    phone: string | null;
    address: string | null;
    // El horario de la semana ("Lunes a viernes", de 09:00 a 18:00).
    // Opcional mientras responda un backend anterior
    hours?: { days: string; from: string; to: string }[];
  };
  // El cobro al pedir, si hubo; la dirección para pagar solo mientras está
  // por pagar. Opcional mientras responda un backend anterior
  payment?: ManagedPayment | null;
}

// POST /public/:slug/orders: el pedido recién hecho, para el comprobante de la
// página pública ("Pedido recibido") con los precios de cuando se pidió
export interface OrderResult {
  id: string;
  status: OrderStatus;
  manageToken: string;
  createdAt: string;
  products: BookingProductLine[];
  total: number;
  // Si se cobra al pedir: el pedido queda por pagar y el cliente sigue en la
  // página de pago de Mercado Pago (docs/plan-cobro-pedidos.md)
  payment?: { amount: number; total: number; checkoutUrl: string } | null;
}
