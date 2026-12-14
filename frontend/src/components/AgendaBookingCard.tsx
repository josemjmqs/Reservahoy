"use client";

// Tarjeta de una reserva en la Agenda, con sus botones: la usan la lista (el
// día y la próxima) y la usará la grilla (docs/plan-agenda-grilla.md). Lo que
// hacen los botones, y sus diálogos, está en useBookingActions
import { formatTime } from "@/lib/format";
import { useVocabulary } from "@/lib/me";
import { AGENDA_TZ, isUnpaid, paymentLine } from "@/lib/agenda";
import { isErasedEmail } from "@/lib/customers";
import { productLine } from "@/lib/booking-products";
import { canComplete } from "@/lib/types";
import type { AgendaBooking, BookingStatus } from "@/lib/types";
import type { BookingActions } from "./useBookingActions";
import { Button } from "./ui";

const LABELS: Record<BookingStatus, string> = {
  PENDING: "Pendiente",
  CONFIRMED: "Confirmada",
  COMPLETED: "Completada",
  CANCELLED: "Cancelada",
  NO_SHOW: "No se presentó",
};

const BADGE: Record<BookingStatus, string> = {
  PENDING: "bg-amber-50 text-amber-700 ring-amber-200",
  CONFIRMED: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  COMPLETED: "bg-green-50 text-green-700 ring-green-200",
  CANCELLED: "bg-gray-100 text-gray-600 ring-gray-200",
  NO_SHOW: "bg-red-50 text-red-700 ring-red-200",
};

// Botones de una reserva: llenan la fila en el celular
const ACTION =
  "h-10 flex-1 whitespace-nowrap px-1.5 py-0 sm:h-auto sm:flex-none sm:px-3 sm:py-1";

const time = (s: string) => formatTime(s, AGENDA_TZ);

export function AgendaBookingCard({
  booking: b,
  now,
  showMember,
  drafts,
  actions,
}: {
  booking: AgendaBooking;
  now: Date;
  // "Con {nombre}": solo para quien ve a más de un profesional
  showMember: boolean;
  // Fotos guardadas sin enviar en este navegador
  drafts: number;
  actions: BookingActions;
}) {
  const v = useVocabulary();
  const unpaid = isUnpaid(b);
  const payment = paymentLine(b, now);
  const label = b.status === "COMPLETED" ? v.completed : LABELS[b.status];
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {/* La hora primero y grande (utilidad `time`): es lo que se busca
            al mirar la agenda; el término, más suave */}
          <p className="time text-xl leading-tight">
            {time(b.startsAt)}
            <span className="text-gray-500"> – {time(b.endsAt)}</span>
          </p>
          <p className="mt-1 font-medium">
            {b.services.map((s) => s.name).join(" + ")}
          </p>
          {/* Lo que el cliente sumó a la reserva: se le entrega al llegar */}
          {b.products?.map((p, i) => (
            <p key={i} className="text-sm text-gray-700 wrap-anywhere">
              + {productLine(p)}
            </p>
          ))}
          {/* wrap-anywhere: un correo largo no tiene espacios donde cortarse */}
          <p className="mt-0.5 text-sm text-gray-600 wrap-anywhere">
            {/* Un cliente que borró sus datos: solo "Cliente borrado"; uno
              anotado desde el panel puede no tener correo */}
            {(isErasedEmail(b.customer.email)
              ? [b.customer.name]
              : [b.customer.name, b.customer.email, b.customer.phone]
            )
              .filter(Boolean)
              .join(" · ")}
          </p>
          {/* Las notas de quien la anotó desde el panel (NewBookingSheet) */}
          {b.notes && (
            <p className="mt-0.5 text-sm whitespace-pre-line text-gray-600 wrap-anywhere">
              Nota: {b.notes}
            </p>
          )}
          {payment && (
            <p className={`mt-0.5 text-sm font-medium ${payment.tone}`}>
              {payment.text}
            </p>
          )}
          {showMember && (
            <p className="mt-0.5 text-xs text-gray-500">
              Con {b.member.displayName}
            </p>
          )}
          {/* Fotos elegidas en el diálogo de Completada que aún no se envían
            (quedan en este dispositivo) */}
          {drafts > 0 && (
            <p className="mt-1 text-xs font-medium text-amber-700">
              {drafts === 1
                ? "1 foto guardada, sin enviar"
                : `${drafts} fotos guardadas, sin enviar`}
            </p>
          )}
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${BADGE[b.status]}`}
        >
          {unpaid ? "Por pagar" : label}
        </span>
      </div>

      {/* En el celular, los tres en una fila (en dos si la pantalla es muy
        angosta) y de 40 px de alto (cómodos
        para el dedo); desde `sm`, más chicos. "No se presentó" deja solo
        Completada, por si se marcó por error y el cliente sí vino */}
      {/* Por pagar no se completa ni se marca "No se presentó" (el backend
        responde 409): se confirma sin pago o se cancela */}
      {unpaid && (
        <div className="mt-3 flex flex-wrap gap-1 sm:gap-2">
          <Button
            variant="secondary"
            className={ACTION}
            onClick={() => actions.confirmUnpaid(b)}
          >
            Confirmar sin pago
          </Button>
          <Button
            variant="danger"
            className={ACTION}
            onClick={() => actions.cancel(b)}
          >
            Cancelar
          </Button>
        </div>
      )}
      {!unpaid && canComplete(b.status) && (
        <div className="mt-3 flex flex-wrap gap-1 sm:gap-2">
          <Button
            variant="secondary"
            className={ACTION}
            onClick={() => actions.complete(b)}
          >
            {v.completed}
          </Button>
          {b.status !== "NO_SHOW" && (
            <>
              <Button
                variant="secondary"
                className={ACTION}
                onClick={() => actions.noShow(b)}
              >
                No se presentó
              </Button>
              <Button
                variant="danger"
                className={ACTION}
                onClick={() => actions.cancel(b)}
              >
                Cancelar
              </Button>
            </>
          )}
        </div>
      )}
    </>
  );
}
