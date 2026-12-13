// Un cliente que pidió borrar sus datos (docs/plan-borrado.md, PR 2): queda con
// este nombre y un correo inventado que termina en @invalid, un dominio
// reservado que nunca recibe. Igual que backend/src/customers/erased.ts
// (shared-rules.spec.ts)
export const ERASED_NAME = "Cliente borrado";

export function isErasedEmail(email: string): boolean {
  return email.toLowerCase().endsWith("@invalid");
}

// GET /customers/lookup
export type CustomerLookup = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  createdAt: string;
  bookings: number;
  upcoming: number;
};
