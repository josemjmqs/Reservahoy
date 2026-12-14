// Buscar a un cliente por su teléfono (docs/plan-reservas-panel.md, PR 3a). El
// teléfono se guarda como lo escribieron ("+56 9 1234 5678", "912345678",
// "0056 9 1234 5678"), así que se compara por su clave: solo los dígitos, sin
// ceros adelante y sin el 56 de Chile en un número chileno completo (11
// dígitos). CUSTOMER_PHONE_KEY_SQL hace lo mismo en la base. Igual que
// phoneKey y MIN_PHONE_DIGITS en el frontend (lib/customers.ts,
// shared-rules.spec.ts)
export const MIN_PHONE_DIGITS = 8;

export function phoneKey(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, '').replace(/^0+/, '');
  return digits.length === 11 && digits.startsWith('56')
    ? digits.slice(2)
    : digits;
}
