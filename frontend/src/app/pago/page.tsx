"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/api";
import {
  BookingReceipt,
  productRows,
  type ReceiptState,
} from "@/components/BookingReceipt";
import { PhoneLink } from "@/components/PhoneLink";
import { buttonClass } from "@/components/ui";
import { brandStyle } from "@/lib/brand";
import { capitalize, formatTime } from "@/lib/format";
import { mapsUrl } from "@/lib/maps";
import { formatPrice, payBy } from "@/lib/payments";
import {
  clearPaymentReturn,
  loadPaymentReturn,
  type PaymentReturn,
} from "@/lib/payment-return";
import type { ManagedBooking } from "@/lib/types";
import { vocabularyFor } from "@/lib/vocabulary";

// La vuelta desde Mercado Pago (docs/plan-pagos.md): pague o no, Mercado Pago
// trae al cliente aquí. La reserva se busca en este navegador (a Mercado Pago
// no va su enlace, lib/payment-return.ts) y el backend revisa el pago en
// Mercado Pago antes de responder. Muestra el mismo comprobante de la
// confirmación, con la franja de la hora según cómo quedó (BookingReceipt)

type Result =
  | { kind: "missing" }
  | { kind: "error"; saved: PaymentReturn; message: string }
  | {
      kind: "booking";
      saved: PaymentReturn;
      booking: ManagedBooking;
      // Cuándo se revisó (la regla de pureza no deja leer la hora al dibujar)
      checkedAt: number;
    };

async function check(): Promise<Result> {
  const saved = loadPaymentReturn();
  if (!saved) return { kind: "missing" };
  try {
    const booking = await api<ManagedBooking>(
      `/public/bookings/${saved.token}/payment`,
      { method: "POST" },
    );
    // Ya se sabe cómo terminó: no queda nada que revisar desde este equipo
    if (booking.payment?.status !== "PENDING") clearPaymentReturn();
    return { kind: "booking", saved, booking, checkedAt: Date.now() };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      clearPaymentReturn();
      return { kind: "missing" };
    }
    return {
      kind: "error",
      saved,
      message: err instanceof Error ? err.message : "Error inesperado",
    };
  }
}

const brandButton =
  "inline-flex min-h-10 items-center justify-center rounded-control bg-brand px-4 text-sm font-semibold text-brand-fg hover:bg-brand-hover";

export default function PaymentReturnPage() {
  const [result, setResult] = useState<Result | null>(null);
  const [checking, setChecking] = useState(false);
  // Se revisó a pedido del cliente y sigue sin pagar
  const [stillPending, setStillPending] = useState(false);

  useEffect(() => {
    check().then(setResult);
  }, []);

  async function recheck() {
    setChecking(true);
    const next = await check();
    setResult(next);
    setStillPending(
      next.kind === "booking" && next.booking.payment?.status === "PENDING",
    );
    setChecking(false);
  }

  if (!result)
    return (
      <main
        className="mx-auto w-full max-w-md px-6 py-10"
        aria-busy="true"
        aria-label="Revisando tu pago"
      >
        <div className="animate-pulse overflow-hidden rounded-card border border-line bg-white">
          <div className="flex flex-col gap-3 bg-gray-200 px-6 pt-5 pb-6">
            <div className="h-5 w-40 rounded bg-gray-300/70" />
            <div className="mt-3 h-4 w-32 rounded bg-gray-300/70" />
            <div className="h-14 w-36 rounded bg-gray-300/70" />
          </div>
          <div className="h-24" />
        </div>
      </main>
    );

  if (result.kind === "missing")
    return (
      <main className="mx-auto w-full max-w-md px-6 py-16 text-center">
        <h1 className="text-xl font-semibold tracking-tight">
          No encontramos tu reserva en este navegador
        </h1>
        <p className="mt-2 text-gray-600">
          Si pagaste, te llegará un correo con la confirmación y el enlace de tu
          reserva. Si no alcanzaste a pagar, vuelve a la página del negocio y
          reserva de nuevo.
        </p>
      </main>
    );

  const { saved } = result;
  const frame = (children: React.ReactNode) => (
    <div
      style={brandStyle(saved.brandColor)}
      data-public-style={saved.showcase ? "showcase" : undefined}
      className="flex flex-1 flex-col pt-[env(safe-area-inset-top,0px)]"
    >
      <main className="mx-auto w-full max-w-md px-6 py-10">{children}</main>
    </div>
  );

  if (result.kind === "error")
    return frame(
      <div role="alert">
        <h1 className="text-xl font-semibold tracking-tight">
          No pudimos revisar tu pago
        </h1>
        <p className="mt-2 text-gray-600">{result.message}</p>
        <button
          type="button"
          onClick={recheck}
          disabled={checking}
          className={`${brandButton} mt-5 disabled:opacity-50`}
        >
          {checking ? "Revisando..." : "Revisar de nuevo"}
        </button>
      </div>,
    );

  const { booking, checkedAt } = result;
  const tz = booking.business.timezone;
  const payment = booking.payment ?? null;
  const pending = payment?.status === "PENDING";
  const paid =
    payment?.status === "APPROVED" ||
    (!payment && booking.status === "CONFIRMED");
  // El negocio la confirmó sin el pago en línea ("Confirmar sin pago")
  const waived = payment?.status === "WAIVED" && booking.status !== "CANCELLED";
  const state: ReceiptState = pending
    ? "held"
    : paid || waived
      ? "confirmed"
      : "released";
  const atBusiness = payment ? payment.total - payment.amount : 0;
  const bookAgain = (
    <Link href={`/${saved.slug}`} className={`${brandButton} mt-3`}>
      Reservar otra hora
    </Link>
  );
  const phone = booking.business.phone && (
    <p className="mt-3 text-sm text-gray-700">
      <PhoneLink
        phone={booking.business.phone}
        className="inline-flex items-center gap-1.5 font-medium underline decoration-gray-300 underline-offset-4 hover:decoration-current"
      />
    </p>
  );

  const title = pending
    ? "Falta pagar para confirmar"
    : paid || waived
      ? "¡Reserva confirmada!"
      : payment?.status === "UNMATCHED"
        ? "Pagaste, pero la hora ya no estaba"
        : payment?.status === "REFUNDED" || payment?.status === "CHARGED_BACK"
          ? "Este pago se devolvió"
          : "La hora se liberó";

  const rows: { label: string; value: React.ReactNode }[] = [
    {
      label: vocabularyFor(booking.business.kind).serviceLabel[
        booking.services.length > 1 ? 1 : 0
      ],
      value: booking.services.map((s) => s.name).join(" + "),
    },
    // lo que sumó a la reserva y el total, como en la confirmación
    ...productRows(booking.products, booking.total),
  ];
  if (payment && (paid || pending)) {
    rows.push({
      label: paid ? "Pagaste" : "Por pagar ahora",
      value: (
        <span className="tabular-nums">{formatPrice(payment.amount)}</span>
      ),
    });
    if (atBusiness > 0)
      rows.push({
        label: "En el local",
        value: <span className="tabular-nums">{formatPrice(atBusiness)}</span>,
      });
  }
  if (booking.business.address && (paid || pending || waived))
    rows.push({
      label: "Dónde",
      value: (
        <a
          href={mapsUrl(booking.business.address)}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-gray-300 underline-offset-4 hover:decoration-current"
        >
          {booking.business.address}
        </a>
      ),
    });

  let footer: React.ReactNode;
  if (waived) {
    footer = (
      <>
        <p className="text-sm text-gray-700">
          {booking.business.name} confirmó tu reserva sin el pago en línea: no
          se te cobró nada.
        </p>
        <Link
          href={`/reserva/${saved.token}`}
          className={`${brandButton} mt-3`}
        >
          Abrir mi reserva
        </Link>
      </>
    );
  } else if (paid) {
    footer = (
      <>
        <p className="text-sm text-gray-700">
          Te enviamos la confirmación por correo, con el enlace para ver o
          cancelar tu reserva.
        </p>
        <Link
          href={`/reserva/${saved.token}`}
          className={`${brandButton} mt-3`}
        >
          Abrir mi reserva
        </Link>
      </>
    );
  } else if (pending && payment) {
    // Los últimos minutos de la hora retenida ya no se puede pagar: son para
    // recibir un pago hecho justo antes
    const deadline = payBy(payment.expiresAt);
    const canPay = Boolean(payment.checkoutUrl) && checkedAt < deadline;
    footer = (
      <>
        <p className="text-sm text-gray-700">
          {canPay ? (
            <>
              Tienes hasta las{" "}
              <span className="time">
                {formatTime(new Date(deadline).toISOString(), tz)}
              </span>{" "}
              para pagar. Si no, la hora queda libre para otra persona.
            </>
          ) : (
            "Se acabó el tiempo para pagar. Si alcanzaste a pagar, lo veremos en unos minutos."
          )}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {canPay && payment.checkoutUrl && (
            <a href={payment.checkoutUrl} className={brandButton}>
              Pagar {formatPrice(payment.amount)}
            </a>
          )}
          <button
            type="button"
            onClick={recheck}
            disabled={checking}
            className={buttonClass(
              "secondary",
              "inline-flex min-h-10 items-center whitespace-nowrap",
            )}
          >
            {checking ? "Revisando..." : "Ya pagué, revisar"}
          </button>
        </div>
        {stillPending && !checking && (
          <p role="status" className="mt-3 text-sm text-gray-600">
            Todavía no vemos el pago. Si acabas de pagar, espera unos segundos y
            vuelve a revisar.
          </p>
        )}
      </>
    );
  } else if (payment?.status === "UNMATCHED") {
    footer = (
      <>
        <p className="text-sm text-gray-700">
          Recibimos tu pago de {formatPrice(payment.amount)} cuando la hora ya
          estaba tomada o cancelada. {booking.business.name} te devolverá el
          dinero o te ofrecerá otra hora; te escribimos por correo con los
          detalles.
        </p>
        {phone}
      </>
    );
  } else if (
    payment?.status === "REFUNDED" ||
    payment?.status === "CHARGED_BACK"
  ) {
    footer = (
      <>
        <p className="text-sm text-gray-700">
          Si tienes dudas, escríbele a {booking.business.name}.
        </p>
        {phone}
      </>
    );
  } else {
    footer = (
      <>
        <p className="text-sm text-gray-700">
          {payment?.status === "EXPIRED"
            ? "No recibimos el pago a tiempo, así que la hora quedó libre para otra persona. No se te cobró nada."
            : "La reserva se canceló antes del pago."}
        </p>
        {bookAgain}
      </>
    );
  }

  return frame(
    <BookingReceipt
      state={state}
      title={title}
      date={capitalize(
        new Date(booking.startsAt).toLocaleDateString("es-CL", {
          weekday: "long",
          day: "numeric",
          month: "long",
          timeZone: tz,
        }),
      )}
      time={formatTime(booking.startsAt, tz)}
      businessName={booking.business.name}
      rows={rows}
    >
      {footer}
    </BookingReceipt>,
  );
}
