// Hasta cuándo el cliente puede cancelar su reserva con su enlace
// (/reserva/[token]; docs/plan-cancelacion.md). La misma regla está en
// frontend/src/lib/cancel-notice.ts y la revisa shared-rules.spec.ts

// Lo que el dueño puede elegir en Ajustes (Business.cancelNoticeMinutes):
// minutos antes del inicio; 0 es hasta que empieza y null, que no puede con el
// enlace (solo hablando con el negocio)
export const CANCEL_NOTICE_OPTIONS: readonly (number | null)[] = [
  0,
  120,
  720,
  1440,
  2880,
  null,
];

// El que tienen los negocios que no eligieron otro (el valor por defecto de la
// columna)
export const DEFAULT_CANCEL_NOTICE_MINUTES = 120;

export interface CancellableBooking {
  status: string;
  startsAt: Date | string;
  payment?: { status: string } | null;
}

// Una reserva por pagar (PENDING con su pago pendiente): no hay dinero de por
// medio y cancelarla libera la hora antes de que venza el plazo para pagar
const isUnpaid = (b: CancellableBooking) =>
  b.status === 'PENDING' && b.payment?.status === 'PENDING';

// El momento hasta el que se puede cancelar con el enlace; null si no se puede
// con el enlace. Una por pagar, hasta que empieza
export function cancelDeadline(
  booking: CancellableBooking,
  cancelNoticeMinutes: number | null,
): Date | null {
  const start = new Date(booking.startsAt).getTime();
  if (isUnpaid(booking)) return new Date(start);
  if (cancelNoticeMinutes === null) return null;
  return new Date(start - cancelNoticeMinutes * 60_000);
}

// Si el cliente puede cancelarla ahora con su enlace: activa, sin empezar y
// dentro del plazo del negocio (se aplica el plazo vigente, no el de cuando se
// reservó)
export function canCustomerCancel(
  booking: CancellableBooking,
  cancelNoticeMinutes: number | null,
  now: number,
): boolean {
  if (booking.status !== 'PENDING' && booking.status !== 'CONFIRMED') {
    return false;
  }
  if (new Date(booking.startsAt).getTime() <= now) return false;
  const deadline = cancelDeadline(booking, cancelNoticeMinutes);
  return deadline !== null && now < deadline.getTime();
}

// "hasta 2 horas antes", "hasta que empieza la hora"…; null: no se puede con
// el enlace
export function cancelNoticeText(minutes: number | null): string {
  if (minutes === null) return 'solo hablando con el negocio';
  if (minutes === 0) return 'hasta que empieza la hora';
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `hasta ${hours} ${hours === 1 ? 'hora' : 'horas'} antes`;
  }
  return `hasta ${minutes} minutos antes`;
}
