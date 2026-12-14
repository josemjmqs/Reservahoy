// Un cliente que pidió borrar sus datos (docs/plan-borrado.md, PR 2): queda con
// este nombre y un correo inventado que termina en @invalid, un dominio
// reservado que nunca recibe. Igual que backend/src/customers/erased.ts
// (shared-rules.spec.ts)
export const ERASED_NAME = "Cliente borrado";

// Sin correo (una reserva anotada desde el panel) no es un cliente borrado
export function isErasedEmail(email: string | null): boolean {
  return !!email && email.toLowerCase().endsWith("@invalid");
}

// Si se le puede escribir: tiene correo (una reserva anotada desde el panel
// puede no tenerlo, docs/plan-reservas-panel.md) y no borró sus datos
export function canEmail(email: string | null): email is string {
  return !!email && !isErasedEmail(email);
}

// GET /customers/lookup
export type CustomerLookup = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  createdAt: string;
  bookings: number;
  upcoming: number;
};
