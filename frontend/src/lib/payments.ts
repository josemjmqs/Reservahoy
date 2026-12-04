// Cobro al reservar (docs/plan-pagos.md). Funciones puras: el backend las
// compara con las suyas en shared-rules.spec.ts

// Lo que se paga al reservar: el porcentaje sobre la suma de los servicios con
// precio (los que no tienen no suman), redondeado al peso. Igual que
// depositFor en charges.service.ts, que es el que cobra
export function depositFor(prices: (number | null)[], percent: number) {
  const total = prices.reduce<number>((sum, p) => sum + (p ?? 0), 0);
  return { total, amount: Math.round((total * percent) / 100) };
}

// La página de pago de Mercado Pago vale 15 minutos y la hora se retiene 20,
// para alcanzar a recibir un pago hecho en el último minuto. Iguales a
// ORDER_TTL_MIN y HOLD_MS de charges.service.ts
export const PAY_WINDOW_MIN = 15;
export const HOLD_MIN = 20;

// Hasta cuándo se puede pagar una reserva que se retiene hasta `expiresAt`
export const payBy = (expiresAt: string) =>
  new Date(expiresAt).getTime() - (HOLD_MIN - PAY_WINDOW_MIN) * 60_000;

// "$20.000"
export const formatPrice = (amount: number) =>
  `$${amount.toLocaleString("es-CL")}`;
