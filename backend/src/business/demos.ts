import type { BusinessKind } from '@prisma/client';

// Las demos de solo lectura de producción (Business.demo), una por rubro, con
// su página pública. Las crea prisma/demos.mts (el workflow "Demo" a diario y
// el seed en local); se entra a su panel con POST /auth/demo y el rubro. Sus
// slugs están en RESERVED_SLUGS. "Otro" no tiene demo. La misma lista que
// frontend/src/lib/demos.ts (iguales: shared-rules.spec.ts)
export const DEMO_SLUGS = {
  HAIR: 'demo',
  BEAUTY: 'demo-estetica',
  DENTAL: 'demo-dentista',
  MECHANIC: 'demo-mecanico',
  COURTS: 'demo-canchas',
} as const satisfies Partial<Record<BusinessKind, string>>;

export type DemoKind = keyof typeof DEMO_SLUGS;

export const DEMO_KINDS = Object.keys(DEMO_SLUGS) as DemoKind[];

// La demo de siempre (/demo), para un panel anterior que no manda el rubro
export const DEFAULT_DEMO_KIND: DemoKind = 'HAIR';
