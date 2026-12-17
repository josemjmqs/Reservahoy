// Máximo de servicios en una misma reserva, en la página pública y en "Nueva
// reserva" de la Agenda. Igual que MAX_SERVICES_PER_BOOKING en el backend
// (availability/booking-limits.ts, shared-rules.spec.ts)
export const MAX_SERVICES_PER_BOOKING = 5;

// Productos sumados a una reserva (docs/plan-productos.md): cuántos distintos
// y cuántas unidades de cada uno, en la página pública. Iguales a
// MAX_PRODUCT_LINES y MAX_PRODUCT_QUANTITY del backend
// (availability/booking-limits.ts, shared-rules.spec.ts)
export const MAX_PRODUCT_LINES = 10;
export const MAX_PRODUCT_QUANTITY = 20;
