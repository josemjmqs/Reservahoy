"use client";

import { useEffect, useRef, useState } from "react";
import { productLine } from "@/lib/booking-products";
import { canEmail, isErasedEmail } from "@/lib/customers";
import { isOwner, useMe } from "@/lib/me";
import { paidAmount, type PanelOrder } from "@/lib/orders";
import { formatPrice } from "@/lib/payments";
import { Button, Textarea } from "./ui";

// Confirmación antes de cancelar un pedido, como la de una reserva
// (CancelBookingDialog): le escribe al cliente y no se deshace, así que no debe
// pasar con un toque accidental. <dialog> nativo: foco atrapado, Esc, fondo
export function CancelOrderDialog({
  order,
  onClose,
  onConfirm,
}: {
  order: PanelOrder | null;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const owner = isOwner(useMe());
  // Pagado con Mercado Pago: cancelar no lo devuelve (docs/plan-cobro-pedidos.md)
  const paid = order ? paidAmount(order) : null;
  const email = order?.customer.email ?? null;
  const erased = order !== null && isErasedEmail(email);
  const mute = order !== null && !canEmail(email);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (order && !dialog.open) dialog.showModal();
    if (!order && dialog.open) dialog.close();
  }, [order]);

  async function confirm() {
    setBusy(true);
    try {
      await onConfirm(reason);
      setReason("");
    } finally {
      setBusy(false);
    }
  }

  function close() {
    if (busy) return;
    setReason("");
    onClose();
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="cancel-order-title"
      onCancel={(e) => {
        e.preventDefault(); // Esc: se cierra por el mismo camino que "Volver"
        close();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-sheet p-0 shadow-float backdrop:bg-black/40"
    >
      {order && (
        <div className="p-5">
          <h2 id="cancel-order-title" className="text-lg font-semibold">
            ¿Cancelar este pedido?
          </h2>
          <p className="mt-2 text-sm text-gray-900 wrap-anywhere">
            <strong>{order.customer.name}</strong> ·{" "}
            {order.products.map(productLine).join(", ")}
          </p>
          <p className="text-sm text-gray-600">
            Total{" "}
            <span className="tabular-nums">{formatPrice(order.total)}</span>
          </p>
          {mute ? (
            <p className="mt-3 text-sm text-gray-600">
              {erased
                ? "El cliente borró sus datos, así que no le escribiremos."
                : "No tiene correo, así que no le escribiremos."}{" "}
              No se puede deshacer.
            </p>
          ) : (
            <p className="mt-3 text-sm text-gray-600 wrap-anywhere">
              Le enviaremos un correo a <strong>{email}</strong> avisándole que
              lo cancelaste. No se puede deshacer.
            </p>
          )}
          {paid !== null && (
            <p className="mt-3 rounded-control bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {order.customer.name} pagó{" "}
              <strong className="tabular-nums">{formatPrice(paid)}</strong> con
              Mercado Pago y cancelar no se lo devuelve.{" "}
              {owner
                ? "Si corresponde según tu política, devuélveselo desde tu cuenta de Mercado Pago. El correo le dirá lo que pagó y tu política."
                : "Les avisaremos a los dueños para que vean si corresponde devolverlo."}
            </p>
          )}
          {/* El motivo va en el correo: sin correo no se pide */}
          {!mute && (
            <label className="mt-4 block text-sm font-medium text-gray-700">
              Motivo (opcional)
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={300}
                rows={2}
                placeholder="Ej.: se nos acabó el stock. Se incluye en el correo."
                className="mt-1"
              />
            </label>
          )}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={close} disabled={busy}>
              Volver
            </Button>
            <Button
              onClick={confirm}
              disabled={busy}
              className="bg-red-600 hover:bg-red-700"
            >
              {busy ? "Cancelando..." : "Sí, cancelar"}
            </Button>
          </div>
        </div>
      )}
    </dialog>
  );
}
