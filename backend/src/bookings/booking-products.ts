import type { Prisma } from '@prisma/client';

// Productos sumados a una reserva (docs/plan-productos.md, PR 2c), como los
// muestran la Agenda, /reserva/[token], los correos y lo que responde crear la
// reserva: en el orden elegido, con el nombre de ahora y el precio al reservar
export interface BookingProductLine {
  name: string;
  quantity: number;
  unitPrice: number;
}

export const BOOKING_PRODUCTS = {
  orderBy: { position: 'asc' },
  select: {
    quantity: true,
    unitPrice: true,
    product: { select: { name: true } },
  },
} satisfies Prisma.Booking$productsArgs;

export const productLines = (
  rows: Prisma.BookingProductGetPayload<{
    select: typeof BOOKING_PRODUCTS.select;
  }>[],
): BookingProductLine[] =>
  rows.map(({ quantity, unitPrice, product }) => ({
    name: product.name,
    quantity,
    unitPrice,
  }));

// "Filtro de aceite × 1": cómo se nombra un producto de la reserva en los
// correos. El panel lo muestra igual (productLine en
// frontend/src/lib/booking-products.ts, lo revisa shared-rules.spec.ts)
export const productLine = (p: { name: string; quantity: number }) =>
  `${p.name} × ${p.quantity}`;
