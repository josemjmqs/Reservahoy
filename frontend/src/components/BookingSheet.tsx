"use client";

// La tarjeta de una reserva, abierta desde la grilla de la Agenda
// (docs/plan-agenda-grilla.md, PR 4): la misma que en la lista, con sus
// botones, en un panel que sube desde abajo en el celular y va centrado desde
// `sm` (como el TimePicker). Se monta solo mientras hay una reserva abierta:
// si la reserva sale de la grilla (se canceló), se cierra sola. Los diálogos
// de Completada y Cancelar van aparte (useBookingActions) y se abren encima
import type { ReactNode } from "react";
import { capitalize } from "@/lib/format";
import { agendaDay } from "@/lib/agenda";
import type { AgendaBooking } from "@/lib/types";
import { Button } from "./ui";

export function BookingSheet({
  booking,
  onClose,
  children,
}: {
  booking: AgendaBooking;
  onClose: () => void;
  // La tarjeta (AgendaBookingCard)
  children: ReactNode;
}) {
  return (
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      aria-label={`Reserva de ${booking.customer.name}`}
      onClose={onClose}
      // Tocar fuera del panel (el fondo oscuro) lo cierra
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      className="m-0 mt-auto max-h-[calc(100dvh-2rem)] w-full max-w-none overflow-y-auto rounded-t-sheet bg-white p-0 text-gray-900 shadow-float backdrop:bg-black/40 sm:m-auto sm:max-w-md sm:rounded-sheet"
    >
      <div className="px-4 pt-4 pb-[max(1rem,var(--safe-bottom-max))] sm:p-5">
        <p className="mb-3 text-sm text-gray-600">
          {capitalize(agendaDay(booking.startsAt))}
        </p>
        {children}
        <Button
          variant="secondary"
          className="mt-4 h-10 w-full sm:h-auto"
          onClick={onClose}
        >
          Cerrar
        </Button>
      </div>
    </dialog>
  );
}
