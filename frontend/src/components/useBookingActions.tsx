"use client";

// Lo que hacen los botones de AgendaBookingCard, con los diálogos de
// Completada y Cancelar: la lista y la grilla de la Agenda los comparten
// (docs/plan-agenda-grilla.md). Quien lo usa pone `dialogs` una vez en la
// pantalla y le pasa `actions` a cada tarjeta
import { useState } from "react";
import { api } from "@/lib/api";
import { formatTime } from "@/lib/format";
import { useMe, useVocabulary } from "@/lib/me";
import { completeBooking } from "@/lib/image";
import { AGENDA_TZ, agendaDay } from "@/lib/agenda";
import { kindFeatures } from "@/lib/business-kind";
import { canEmail } from "@/lib/customers";
import { fill } from "@/lib/vocabulary";
import type { AgendaBooking, SettableStatus } from "@/lib/types";
import { CancelBookingDialog } from "./CancelBookingDialog";
import { CompleteBookingDialog } from "./CompleteBookingDialog";

export type BookingActions = {
  confirmUnpaid: (b: AgendaBooking) => void;
  complete: (b: AgendaBooking) => void;
  noShow: (b: AgendaBooking) => void;
  cancel: (b: AgendaBooking) => void;
};

export function useBookingActions({
  reload,
  setError,
  setNotice,
  onDraftsChanged,
}: {
  // Vuelve a cargar la Agenda tras cambiar una reserva
  reload: () => Promise<void>;
  setError: (message: string) => void;
  setNotice: (message: string) => void;
  // Las fotos guardadas pueden haber cambiado (se cerró o envió el diálogo)
  onDraftsChanged: () => void;
}) {
  const me = useMe();
  const v = useVocabulary();
  const features = kindFeatures(me.membership.business.kind);
  // Reserva que se está por cancelar (abre la confirmación)
  const [toCancel, setToCancel] = useState<AgendaBooking | null>(null);
  // Reserva que se está por completar avisando al cliente (abre el diálogo)
  const [toComplete, setToComplete] = useState<AgendaBooking | null>(null);

  async function setStatus(
    id: string,
    status: SettableStatus,
    reason?: string,
  ) {
    setError("");
    setNotice("");
    try {
      await api(`/agenda/${id}/status`, {
        method: "PATCH",
        body: JSON.stringify({
          status,
          ...(reason?.trim() && { reason: reason.trim() }),
        }),
      });
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error inesperado");
    }
  }

  // Desde el diálogo: si falla, lanza y el diálogo muestra el error
  async function complete(b: AgendaBooking, photos: Blob[]) {
    setError("");
    setNotice("");
    const { notified } = await completeBooking(b.id, photos);
    setToComplete(null);
    onDraftsChanged();
    if (notified) {
      setNotice(fill(v.completedNoticeSent, { customer: b.customer.name }));
    }
    await reload();
  }

  const actions: BookingActions = {
    // Por pagar: el negocio la confirma sin esperar el pago (por ejemplo, el
    // cliente pagará en el local). El backend cancela antes el cobro en
    // Mercado Pago; si justo alcanzó a pagar, queda pagada
    confirmUnpaid: (b) => {
      if (
        !window.confirm(
          `¿Confirmar la reserva de ${b.customer.name} sin el pago en línea? Ya no podrá pagarla con Mercado Pago y le enviaremos la confirmación por correo.`,
        )
      )
        return;
      void setStatus(b.id, "CONFIRMED");
    },
    // Se confirma en un diálogo que dice que se le escribirá al cliente que
    // su servicio está listo (y deja sumar fotos). Un rubro sin ese correo
    // (canchas) la marca directo, y también a un cliente que borró sus
    // datos o no tiene correo: no hay a quién escribirle
    complete: (b) => {
      if (features.completedEmail && canEmail(b.customer.email))
        setToComplete(b);
      else void setStatus(b.id, "COMPLETED");
    },
    noShow: (b) => void setStatus(b.id, "NO_SHOW"),
    cancel: (b) => setToCancel(b),
  };

  const dialogs = (
    <>
      <CompleteBookingDialog
        booking={toComplete}
        onClose={() => {
          setToComplete(null);
          onDraftsChanged();
        }}
        onConfirm={async (photos) => {
          if (toComplete) await complete(toComplete, photos);
        }}
      />

      <CancelBookingDialog
        booking={toCancel}
        when={
          toCancel
            ? `${agendaDay(toCancel.startsAt)}, ${formatTime(toCancel.startsAt, AGENDA_TZ)}`
            : ""
        }
        onClose={() => setToCancel(null)}
        onConfirm={async (reason) => {
          if (!toCancel) return;
          await setStatus(toCancel.id, "CANCELLED", reason);
          setToCancel(null);
        }}
      />
    </>
  );

  return { actions, dialogs };
}
