import type { OrderStatus } from '@prisma/client';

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

// Lo que el cliente cancela con su enlace: solo uno recibido. Listo para
// retirar, el negocio ya lo preparó (o encargó lo que faltaba): para cancelarlo
// habla con el negocio, que lo cancela desde el panel
export const CUSTOMER_CANCELLABLE_ORDER: readonly OrderStatus[] = ['NEW'];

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
