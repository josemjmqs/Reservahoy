// Cobro al reservar (docs/plan-pagos.md). Funciones puras: el backend las
// compara con las suyas en shared-rules.spec.ts

// El pago mínimo de Mercado Pago en Chile. Igual a MIN_CHARGE de
// charges.service.ts
export const MIN_CHARGE = 1000;

// Lo que suma una reserva: cada servicio con su precio (null si no tiene) y
// cada producto por su cantidad. Igual que bookingAmounts en
// charges.service.ts
export function bookingAmounts(
  servicePrices: (number | null)[],
  products: { price: number; quantity: number }[],
): (number | null)[] {
  return [...servicePrices, ...products.map((p) => p.price * p.quantity)];
}

// Lo que se paga al reservar: el porcentaje sobre la suma de los servicios con
// precio (los que no tienen no suman) y los productos (bookingAmounts),
// redondeado al peso; un abono menor que
// MIN_CHARGE sube a MIN_CHARGE, y una reserva que cuesta menos se paga entera
// en el local (amount 0). Igual que depositFor en charges.service.ts, que es
// el que cobra
export function depositFor(prices: (number | null)[], percent: number) {
  const total = prices.reduce<number>((sum, p) => sum + (p ?? 0), 0);
  if (total < MIN_CHARGE) return { total, amount: 0 };
  const amount = Math.round((total * percent) / 100);
  return { total, amount: Math.max(amount, MIN_CHARGE) };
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
