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

// GET /customers/lookup-by-phone (docs/plan-reservas-panel.md, PR 3a): el
// teléfono se compara por su clave, solo los dígitos, sin ceros adelante y sin
// el 56 de un número chileno completo, y pide al menos MIN_PHONE_DIGITS. Igual
// que backend/src/customers/phone.ts (shared-rules.spec.ts)
export const MIN_PHONE_DIGITS = 8;

export function phoneKey(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, "").replace(/^0+/, "");
  return digits.length === 11 && digits.startsWith("56")
    ? digits.slice(2)
    : digits;
}
