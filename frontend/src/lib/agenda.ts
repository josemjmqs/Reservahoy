// Reglas de la Agenda que comparten la lista y la grilla (docs/plan-agenda-grilla.md)
import { formatTime } from "./format";
import { formatPrice } from "./payments";
import type { AgendaBooking } from "./types";

export const AGENDA_TZ = "America/Santiago";

// Por pagar: se cobró al reservar y el cliente todavía no paga (sin cobro,
// PENDING sigue "Pendiente")
export const isUnpaid = (b: AgendaBooking) =>
  b.status === "PENDING" && b.payment?.status === "PENDING";

// "sábado, 9 de enero" de una fecha en la zona del negocio
export const agendaDay = (s: string) =>
  new Date(s).toLocaleDateString("es-CL", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: AGENDA_TZ,
  });

// El pago de una reserva, bajo el cliente: cuánto se pagó o falta pagar, o en
// qué quedó un pago que no la confirmó (docs/plan-pagos.md)
export function paymentLine(b: AgendaBooking, now: Date) {
  const p = b.payment;
  if (!p) return null;
  const amount = formatPrice(p.amount);
  // Lo devuelto desde Mercado Pago (una devolución parcial deja el pago igual)
  const refunded = p.refundedAmount
    ? ` · se le devolvieron ${formatPrice(p.refundedAmount)}`
    : "";
  switch (p.status) {
    case "PENDING":
      if (b.status !== "PENDING") return null;
      return {
        tone: "text-amber-700",
        text:
          new Date(p.expiresAt) > now
            ? `Por pagar ${amount} · si no paga, la hora se libera a las ${formatTime(p.expiresAt, AGENDA_TZ)}`
            : `Por pagar ${amount} · se acabó el plazo para pagar`,
      };
    case "APPROVED":
      // Se canceló después de pagar: la devolución, si corresponde, la hace
      // un dueño desde Mercado Pago (Reservahoy no tiene el dinero)
      if (refunded)
        return { tone: "text-gray-600", text: `Pagó ${amount}${refunded}` };
      if (b.status === "CANCELLED")
        return {
          tone: "text-amber-700",
          text: `Pagó ${amount} · la devolución, si corresponde, se hace desde Mercado Pago`,
        };
      return {
        tone: "text-green-700",
        text:
          p.amount < p.total
            ? `Abono pagado ${amount} · ${formatPrice(p.total - p.amount)} en el local`
            : `Pagada ${amount}`,
      };
    case "WAIVED":
      return { tone: "text-gray-600", text: "Confirmada sin el pago en línea" };
    case "EXPIRED":
      return {
        tone: "text-gray-600",
        text: "No pagó a tiempo y la hora se liberó",
      };
    case "CANCELLED":
      return { tone: "text-gray-600", text: "Se canceló antes del pago" };
    case "UNMATCHED":
      return {
        tone: "text-red-700",
        text: refunded
          ? `Pagó ${amount} cuando la hora ya no estaba${refunded}`
          : `Pagó ${amount} cuando la hora ya no estaba: devuélveselo desde Mercado Pago o dale otra hora`,
      };
    case "REFUNDED":
      return { tone: "text-gray-600", text: `Pago de ${amount} devuelto` };
    case "CHARGED_BACK":
      return {
        tone: "text-red-700",
        text: `Pago de ${amount} revertido en Mercado Pago`,
      };
  }
}
