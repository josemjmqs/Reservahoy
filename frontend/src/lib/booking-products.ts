// Productos sumados a una reserva (docs/plan-productos.md, PR 2c), como los
// mandan la Agenda y /public/bookings/:token: en orden, con el precio de
// cuando se reservó. El backend arma el mismo texto en los correos
// (productItems en notifications.service.ts)
export interface BookingProductLine {
  name: string;
  quantity: number;
  unitPrice: number;
}

// "Filtro de aceite × 1"
export const productLine = (p: { name: string; quantity: number }) =>
  `${p.name} × ${p.quantity}`;
