// Rubros del negocio (docs/tipos-de-negocio.md), con el nombre que ve el dueño.
// Deben ser los mismos que el enum BusinessKind de Prisma: lo revisa
// backend/src/shared-rules.spec.ts. Sin React ni dependencias, para que el spec
// del backend pueda importarlo
export const BUSINESS_KINDS = [
  { value: "HAIR", label: "Barbería y peluquería" },
  { value: "BEAUTY", label: "Estética" },
  { value: "DENTAL", label: "Dentista" },
  { value: "MECHANIC", label: "Mecánico" },
  { value: "COURTS", label: "Canchas" },
  { value: "OTHER", label: "Otro" },
] as const;

export type BusinessKind = (typeof BUSINESS_KINDS)[number]["value"];
