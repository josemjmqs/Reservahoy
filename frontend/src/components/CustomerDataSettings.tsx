"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button, Input } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import type { CustomerLookup } from "@/lib/customers";

const messageOf = (e: unknown) =>
  e instanceof ApiError && e.status === 400
    ? "Escribe un correo válido."
    : e instanceof Error
      ? e.message
      : "Error inesperado";

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

// "Datos de un cliente" en Ajustes (solo un dueño, docs/plan-borrado.md PR 2b):
// cuando un cliente pide que se borren sus datos, se lo busca por su correo y
// se borran su nombre, correo, teléfono y las notas de sus reservas. Las
// reservas y los pagos se conservan, sin sus datos
export function CustomerDataSettings() {
  const [email, setEmail] = useState("");
  const [found, setFound] = useState<CustomerLookup | null>(null);
  const [toErase, setToErase] = useState<CustomerLookup | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function search(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFound(null);
    setNotice("");
    setError("");
    try {
      setFound(
        await api<CustomerLookup>(
          `/customers/lookup?email=${encodeURIComponent(email)}`,
        ),
      );
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }

  async function erase(customer: CustomerLookup) {
    await api(`/customers/${customer.id}/erase`, { method: "POST" });
    setToErase(null);
    setFound(null);
    setEmail("");
    setNotice(
      `Se borraron los datos de ${customer.name}. Sus reservas quedan como "Cliente borrado".`,
    );
  }

  return (
    <section aria-labelledby="customer-data-title">
      <h2
        id="customer-data-title"
        className="mb-2 mt-6 text-sm font-medium text-gray-900"
      >
        Datos de un cliente
      </h2>
      <div className="rounded-card border border-line bg-white p-4">
        <p className="text-sm text-gray-600">
          Si un cliente te pide borrar sus datos, búscalo por el correo con que
          reservó.
        </p>
        <form onSubmit={search} className="mt-3 flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 basis-56">
            <span className="sr-only">Correo del cliente</span>
            <Input
              type="email"
              required
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="correo@ejemplo.cl"
              autoComplete="off"
            />
          </label>
          <Button
            type="submit"
            variant="secondary"
            disabled={busy}
            className="h-10 sm:h-auto"
          >
            {busy ? "Buscando..." : "Buscar"}
          </Button>
        </form>

        {found && (
          <div className="mt-3 rounded-control border border-line p-3">
            <p className="font-medium wrap-anywhere">{found.name}</p>
            <p className="text-sm text-gray-600 wrap-anywhere">
              {found.email}
              {found.phone && ` · ${found.phone}`}
            </p>
            <p className="mt-1 text-sm text-gray-600">
              {count(found.bookings, "reserva", "reservas")}
              {found.upcoming > 0 &&
                `, ${count(found.upcoming, "por venir", "por venir")}`}
            </p>
            <Button
              variant="danger"
              className="mt-3 h-10 sm:h-auto"
              onClick={() => setToErase(found)}
            >
              Borrar sus datos
            </Button>
          </div>
        )}

        {notice && (
          <p role="status" className="mt-3 text-sm text-green-700">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            {error}
          </p>
        )}
      </div>

      <EraseCustomerDialog
        customer={toErase}
        onClose={() => setToErase(null)}
        onConfirm={erase}
      />
    </section>
  );
}

// Confirmación antes de borrar: no se puede deshacer. Con reservas por venir no
// se puede borrar (el backend responde 409): primero se cancelan en la Agenda,
// así se le avisa al cliente
function EraseCustomerDialog({
  customer,
  onClose,
  onConfirm,
}: {
  customer: CustomerLookup | null;
  onClose: () => void;
  onConfirm: (customer: CustomerLookup) => Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (customer && !dialog.open) dialog.showModal();
    if (!customer && dialog.open) dialog.close();
  }, [customer]);

  async function confirm() {
    if (!customer) return;
    setBusy(true);
    setError("");
    try {
      await onConfirm(customer);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  function close() {
    if (busy) return;
    setError("");
    onClose();
  }

  const blocked = customer !== null && customer.upcoming > 0;

  return (
    <dialog
      ref={ref}
      aria-labelledby="erase-customer-title"
      onCancel={(e) => {
        e.preventDefault(); // Esc: se cierra por el mismo camino que "Volver"
        close();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-sheet p-0 shadow-float backdrop:bg-black/40"
    >
      {customer && (
        <div className="p-5">
          <h2 id="erase-customer-title" className="text-lg font-semibold">
            {blocked
              ? "Primero cancela sus reservas"
              : "¿Borrar los datos de este cliente?"}
          </h2>
          <p className="mt-2 text-sm text-gray-900 wrap-anywhere">
            <strong>{customer.name}</strong> · {customer.email}
          </p>
          {blocked ? (
            <p className="mt-3 text-sm text-gray-600">
              Tiene {count(customer.upcoming, "reserva", "reservas")} por venir.
              Cancélalas en la Agenda (así le avisamos por correo) y vuelve a
              buscarlo para borrar sus datos.
            </p>
          ) : (
            <>
              <p className="mt-3 text-sm text-gray-600">
                Se borran su nombre, su correo, su teléfono y las notas de sus
                reservas. Sus reservas y pagos se conservan, sin sus datos, y en
                la Agenda aparecen como &quot;Cliente borrado&quot;. No se puede
                deshacer.
              </p>
              <p className="mt-2 text-sm text-gray-600">
                Si vuelve a reservar, quedará como un cliente nuevo.
              </p>
            </>
          )}
          {error && (
            <p role="alert" className="mt-3 text-sm text-red-600">
              {error}
            </p>
          )}
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={close} disabled={busy}>
              {blocked ? "Entendido" : "Volver"}
            </Button>
            {!blocked && (
              <Button
                onClick={confirm}
                disabled={busy}
                className="bg-red-600 hover:bg-red-700"
              >
                {busy ? "Borrando..." : "Sí, borrar sus datos"}
              </Button>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}
