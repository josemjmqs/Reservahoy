import { BUSINESS_KINDS, type BusinessKind } from "./business-kind";

// Las demos de solo lectura, una por rubro: la misma lista que DEMO_SLUGS del
// backend (business/demos.ts; iguales: shared-rules.spec.ts). Se entra a su
// panel con POST /auth/demo, el rol ("owner" o "staff", la otra cuenta) y el
// rubro. "Otro" no tiene demo. Sin React ni dependencias, para que el backend
// pueda importarlo en sus pruebas

// Una cuenta de la demo, como la nombra la franja del panel: "como la dueña"
// y el botón "Ver como dueña"
export interface DemoAccount {
  as: string;
  view: string;
}

export interface Demo {
  slug: string;
  owner: DemoAccount;
  // La otra cuenta (role "staff"): un profesional o, en canchas, recepción
  other: DemoAccount;
}

const OWNER_F: DemoAccount = { as: "la dueña", view: "dueña" };
const OWNER_M: DemoAccount = { as: "el dueño", view: "dueño" };
const PROFESSIONAL: DemoAccount = { as: "un profesional", view: "profesional" };
const RECEPTION: DemoAccount = { as: "recepción", view: "recepción" };

// Quién es cada cuenta sale de los datos de la demo (backend/prisma/*.mts)
export const DEMOS = {
  HAIR: { slug: "demo", owner: OWNER_F, other: PROFESSIONAL },
  BEAUTY: { slug: "demo-estetica", owner: OWNER_F, other: PROFESSIONAL },
  DENTAL: { slug: "demo-dentista", owner: OWNER_F, other: PROFESSIONAL },
  MECHANIC: { slug: "demo-mecanico", owner: OWNER_M, other: PROFESSIONAL },
  COURTS: { slug: "demo-canchas", owner: OWNER_M, other: RECEPTION },
} as const satisfies Partial<Record<BusinessKind, Demo>>;

export type DemoKind = keyof typeof DEMOS;

// La demo de siempre (/demo): la de un backend anterior que no manda el rubro
export const DEFAULT_DEMO_KIND: DemoKind = "HAIR";

// El rubro de la demo en que se está; sin rubro, o uno sin demo, la de siempre
export function demoKindOf(kind: BusinessKind | undefined): DemoKind {
  return kind && kind in DEMOS ? (kind as DemoKind) : DEFAULT_DEMO_KIND;
}

// Para elegir la demo (/login y la franja del panel): los rubros con demo, en
// el orden y con el nombre del registro
export const DEMO_CHOICES = BUSINESS_KINDS.filter((k) => k.value in DEMOS).map(
  (k) => ({ kind: k.value as DemoKind, label: k.label }),
);
