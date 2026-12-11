import type { Prisma } from '@prisma/client';

// Orden de los productos en el panel (y en la página pública cuando se
// muestren): el que elige el dueño (position) y, si empatan, el de creación
export const PRODUCT_ORDER: Prisma.ProductOrderByWithRelationInput[] = [
  { position: 'asc' },
  { createdAt: 'asc' },
  { id: 'asc' },
];
