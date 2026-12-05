import type { Prisma } from '@prisma/client';

// Orden de los servicios en el panel y en la página pública: el que elige el
// dueño (position) y, si dos empatan (creados antes de poder ordenarlos), el
// de creación
export const SERVICE_ORDER: Prisma.ServiceOrderByWithRelationInput[] = [
  { position: 'asc' },
  { createdAt: 'asc' },
  { id: 'asc' },
];
