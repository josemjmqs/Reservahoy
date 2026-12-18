import { OrderStatus, type Prisma } from '@prisma/client';

// Cambios de estado de un pedido (docs/plan-productos.md, "Pedidos"): desde
// qué estados se llega a cada uno. Cualquier otro cambio responde 409.
// - READY (listo para retirar): solo desde uno recibido
// - NEW: volver de listo a recibido, por si se marcó por error
// - PICKED_UP (retirado) y CANCELLED: desde uno abierto; después ya no cambia
// - PENDING (por pagar, docs/plan-cobro-pedidos.md): el negocio no lo ve ni lo
//   mueve; sale de ahí solo con el pago (ChargesService)
export const ORDER_FROM: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING: [],
  NEW: ['READY'],
  READY: ['NEW'],
  PICKED_UP: ['NEW', 'READY'],
  CANCELLED: ['NEW', 'READY'],
};

// Los que el negocio todavía tiene que atender: la lista por defecto, y lo que
// impide borrar los datos del cliente
export const OPEN_ORDER: readonly OrderStatus[] = ['NEW', 'READY'];

// Lo que el cliente cancela con su enlace: uno por pagar o recibido. Listo
// para retirar, el negocio ya lo preparó (o encargó lo que faltaba): para
// cancelarlo habla con el negocio, que lo cancela desde el panel
export const CUSTOMER_CANCELLABLE_ORDER: readonly OrderStatus[] = [
  'PENDING',
  'NEW',
];

// Los estados que el panel pide y pone (GET /orders, PATCH /orders/:id/status):
// todos menos por pagar, que el negocio no ve
export const PANEL_ORDER_STATUSES: readonly OrderStatus[] = Object.values(
  OrderStatus,
).filter((s) => s !== 'PENDING');

// Los pedidos que el negocio vio: los que nunca tuvieron cobro y los que se
// pagaron. Uno que venció o se canceló sin pagarse no está en el panel, la
// planilla ni la lista de cancelados (docs/plan-cobro-pedidos.md, "Datos")
export const SEEN_ORDER = {
  NOT: { payment: { is: { paidAt: null } } },
} satisfies Prisma.OrderWhereInput;

export const canMoveOrder = (from: OrderStatus, to: OrderStatus) =>
  ORDER_FROM[to].includes(from);

const LABEL: Record<OrderStatus, string> = {
  PENDING: 'por pagar',
  NEW: 'recibido',
  READY: 'listo para retirar',
  PICKED_UP: 'retirado',
  CANCELLED: 'cancelado',
};

// El 409 de un cambio que no se puede hacer (otra persona pudo haberlo
// cambiado mientras tanto)
export const orderMoveError = (from: OrderStatus, to: OrderStatus) =>
  from === to
    ? `El pedido ya está ${LABEL[from]}`
    : `El pedido está ${LABEL[from]}: no se puede marcar como ${LABEL[to]}`;

// Si un negocio que cobra las reservas cobra también los pedidos
// (docs/plan-cobro-pedidos.md). Hasta la 4e, no: se pagan al retirar. La
// página pública lo lee en `deposit.orders` (GET /public/:slug), así nunca
// ofrece pagar un pedido que el backend no va a cobrar, aunque el frontend se
// despliegue antes
export const ORDERS_CHARGED = false;
