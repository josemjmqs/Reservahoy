"use client";

import { use, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { PhoneLink } from "@/components/PhoneLink";
import { CheckIcon, MapPinIcon } from "@/components/icons";
import { Button, buttonClass, Card } from "@/components/ui";
import { formatTime } from "@/lib/format";
import { mapsUrl } from "@/lib/maps";
import { productLine } from "@/lib/booking-products";
import { formatPrice, payBy } from "@/lib/payments";
import {
  CUSTOMER_CANCELLABLE_ORDER,
  OPEN_ORDER,
  type PublicOrder,
} from "@/lib/orders";

// El enlace de un pedido de productos (docs/plan-productos.md, 3d), el que
// llega en el correo: en qué va, qué pidió, dónde y cuándo retirarlo, y
// cancelarlo mientras esté por pagar o recibido (CUSTOMER_CANCELLABLE_ORDER;
// listo, ya lo prepararon: se habla con el negocio). Si se cobra al pedir, el
// pago: pagarlo mientras está por pagar, lo pagado y lo que queda al retirar,
// o en qué quedó (docs/plan-cobro-pedidos.md, 4c-1). Como /reserva/[token]

// Lo que el cliente espera: que pase de recibido a listo y que lo retire. Un
// pedido cancelado no sigue estos pasos
const STEPS = [
  { status: "NEW", label: "Recibido" },
  { status: "READY", label: "Listo" },
  { status: "PICKED_UP", label: "Retirado" },
] as const;

// "jueves 17 de diciembre a las 14:30", en la zona del negocio
function when(iso: string, timeZone: string) {
  const day = new Date(iso)
    .toLocaleDateString("es-CL", {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone,
    })
    .replace(",", "");
  return { day, time: formatTime(iso, timeZone) };
}

// start: al comienzo de una oración ("El jueves…")
function At({
  iso,
  timeZone,
  start = false,
}: {
  iso: string;
  timeZone: string;
  start?: boolean;
}) {
  const { day, time } = when(iso, timeZone);
  return (
    <>
      {start ? "El" : "el"} {day} a las <span className="time">{time}</span>
    </>
  );
}

// El pedido y, si está por pagar, su pago revisado en Mercado Pago (el
// cliente pudo pagar después de la última vez que se supo)
async function load(token: string): Promise<PublicOrder> {
  const order = await api<PublicOrder>(`/public/orders/${token}`);
  if (order.payment?.status !== "PENDING") return order;
  return api<PublicOrder>(`/public/orders/${token}/payment`, {
    method: "POST",
  }).catch(() => order);
}

export default function ManageOrderPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const [order, setOrder] = useState<PublicOrder | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState("");
  const [cancelling, setCancelling] = useState(false);
  // Cuándo se cargó o revisó: la regla de pureza no permite Date.now() en el render
  const [now, setNow] = useState(() => Date.now());
  const [checking, setChecking] = useState(false);
  // Se revisó el pago a pedido del cliente y sigue sin pagar
  const [stillPending, setStillPending] = useState(false);

  useEffect(() => {
    load(token)
      .then(setOrder)
      .catch(() => setNotFound(true));
  }, [token]);

  async function recheck() {
    setError("");
    setChecking(true);
    try {
      const next = await api<PublicOrder>(`/public/orders/${token}/payment`, {
        method: "POST",
      });
      setOrder(next);
      setNow(Date.now());
      setStillPending(next.payment?.status === "PENDING");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error inesperado");
    } finally {
      setChecking(false);
    }
  }

  async function cancel() {
    // Pagado: lo que pasa con el abono lo decide la política del negocio
    const paid = order?.payment?.status === "APPROVED";
    const question = paid
      ? `¿Seguro que quieres cancelar este pedido? La devolución de los ${formatPrice(order.payment!.amount)} que pagaste depende de la política de ${order.business.name}.`
      : "¿Seguro que quieres cancelar este pedido?";
    if (!confirm(question)) return;
    setError("");
    setCancelling(true);
    try {
      await api(`/public/orders/${token}/cancel`, { method: "POST" });
    } catch (e) {
      // Pudo haberlo retirado o cancelado el negocio mientras tanto
      setError(e instanceof Error ? e.message : "Error inesperado");
    }
    const next = await api<PublicOrder>(`/public/orders/${token}`).catch(
      () => null,
    );
    if (next) setOrder(next);
    setCancelling(false);
  }

  if (notFound)
    return (
      <main className="mx-auto max-w-md px-6 py-12">
        <Card className="p-6 text-center">
          <p className="font-medium">Pedido no encontrado</p>
          <p className="mt-1 text-sm text-gray-600">
            Revisa que el enlace esté completo.
          </p>
        </Card>
      </main>
    );
  if (!order) return <p className="p-6 text-gray-600">Cargando...</p>;

  const { business } = order;
  const open = OPEN_ORDER.includes(order.status);
  const cancellable = CUSTOMER_CANCELLABLE_ORDER.includes(order.status);
  const hours = business.hours ?? [];

  return (
    <main className="mx-auto max-w-md px-6 py-10">
      <p className="text-sm font-medium text-indigo-600">{business.name}</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">Tu pedido</h1>

      <Card className="mt-5 p-5">
        <Status order={order}>
          {order.status === "PENDING" &&
            order.payment?.status === "PENDING" && (
              <PayNow
                order={order}
                now={now}
                checking={checking}
                stillPending={stillPending}
                onRecheck={recheck}
              />
            )}
        </Status>

        <div className="mt-5 border-t border-gray-100 pt-4 text-sm">
          <dl className="flex flex-col gap-1">
            {order.products.map((p, i) => (
              <div
                key={i}
                className="flex items-baseline justify-between gap-3"
              >
                <dt className="min-w-0 wrap-anywhere text-gray-900">
                  {productLine(p)}
                </dt>
                <dd className="shrink-0 tabular-nums text-gray-700">
                  {formatPrice(p.unitPrice * p.quantity)}
                </dd>
              </div>
            ))}
            <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-gray-100 pt-2">
              <dt className="font-medium text-gray-900">Total</dt>
              <dd className="shrink-0 font-semibold tabular-nums text-gray-900">
                {formatPrice(order.total)}
              </dd>
            </div>
          </dl>
          {order.payment ? (
            <PaymentSummary order={order} />
          ) : (
            open && <p className="mt-2 text-gray-600">Se paga al retirar.</p>
          )}
        </div>

        {/* Dónde y cuándo: solo mientras falta retirarlo. El contacto, siempre */}
        {open && (business.address || hours.length > 0) && (
          <div className="mt-4 border-t border-gray-100 pt-4 text-sm">
            <h2 className="font-medium text-gray-900">Dónde retirarlo</h2>
            {business.address && (
              <a
                href={mapsUrl(business.address)}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex items-start gap-1 font-medium text-indigo-700 underline underline-offset-2 hover:text-indigo-900"
              >
                <MapPinIcon className="mt-px h-4 w-4 shrink-0 opacity-80" />
                <span className="wrap-anywhere">{business.address}</span>
              </a>
            )}
            {hours.length > 0 && (
              <dl className="mt-2 flex flex-col gap-0.5">
                {hours.map((h) => (
                  <div
                    key={h.days}
                    className="flex flex-wrap items-baseline justify-between gap-x-3"
                  >
                    <dt className="text-gray-700">{h.days}</dt>
                    <dd className="text-gray-900">
                      <span className="time">{h.from}</span> a{" "}
                      <span className="time">{h.to}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        )}

        {business.phone && (
          <p className="mt-4 border-t border-gray-100 pt-4 text-sm text-gray-600">
            Contacto:{" "}
            <PhoneLink
              phone={business.phone}
              className="inline-flex items-center gap-1 align-bottom font-medium text-indigo-700 underline underline-offset-2 hover:text-indigo-900"
            />
          </p>
        )}
      </Card>

      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

      {open && !cancellable && !error && (
        <p className="mt-3 text-sm text-gray-600">
          Ya está listo: para cancelarlo, comunícate con el negocio.
        </p>
      )}

      {cancellable && (
        <Button
          variant="danger"
          onClick={cancel}
          disabled={cancelling}
          className="mt-4 h-10 w-full sm:h-auto"
        >
          {cancelling ? "Cancelando..." : "Cancelar pedido"}
        </Button>
      )}
    </main>
  );
}

// Lo primero que se busca: si ya se puede pasar a buscar. El estado como
// frase, con cuándo pasó, y los pasos que faltan. Por pagar, en lugar de los
// pasos, lo que hay que hacer ahora (children: pagar)
function Status({
  order,
  children,
}: {
  order: PublicOrder;
  children?: React.ReactNode;
}) {
  const tz = order.business.timezone;
  const { status } = order;

  // Los mismos nombres que el seguimiento, el correo y el panel
  const title = {
    PENDING: "Por pagar",
    NEW: "Recibido",
    READY: "Listo para retirar",
    PICKED_UP: "Retirado",
    CANCELLED: "Cancelado",
  }[status];

  return (
    <div>
      {/* El estado se anuncia cuando cambia (al revisar el pago); los botones
          de pagar quedan fuera */}
      <div role="status">
        <p
          className={`text-3xl leading-tight font-semibold tracking-tight text-balance ${
            status === "READY"
              ? "text-green-800"
              : status === "CANCELLED"
                ? "text-gray-600"
                : "text-ink"
          }`}
        >
          {title}
        </p>
        <p className="mt-1.5 text-sm text-gray-600">
          {status === "NEW" && (
            <>
              Lo pediste <At iso={order.createdAt} timeZone={tz} />. Te
              avisaremos por correo cuando esté listo para retirar.
            </>
          )}
          {status === "READY" && order.readyAt && (
            <>
              Desde <At iso={order.readyAt} timeZone={tz} />.
            </>
          )}
          {(status === "PICKED_UP" || status === "CANCELLED") &&
            order.closedAt && (
              <>
                <At iso={order.closedAt} timeZone={tz} start />.
              </>
            )}
        </p>
        {status === "CANCELLED" && order.cancelReason && (
          <p className="mt-1 text-sm text-gray-600 wrap-anywhere">
            Motivo: {order.cancelReason}
          </p>
        )}
        {order.pickupAt && status !== "CANCELLED" && status !== "PICKED_UP" && (
          <p className="mt-1 text-sm text-gray-600">
            Lo retiras <At iso={order.pickupAt} timeZone={tz} />.
          </p>
        )}
      </div>

      {children}
      {status !== "CANCELLED" && status !== "PENDING" && (
        <Steps status={status} />
      )}
    </div>
  );
}

// Por pagar: hasta cuándo, pagar en Mercado Pago o revisar si ya se pagó.
// Pasado el plazo para pagar, solo revisar (el pago pudo llegar a último
// minuto); el pedido se cancela cuando vence
function PayNow({
  order,
  now,
  checking,
  stillPending,
  onRecheck,
}: {
  order: PublicOrder;
  now: number;
  checking: boolean;
  stillPending: boolean;
  onRecheck: () => void;
}) {
  const payment = order.payment!;
  const deadline = payBy(payment.expiresAt);
  const canPay = Boolean(payment.checkoutUrl) && now < deadline;
  const whole = payment.amount === payment.total;
  return (
    <div className="mt-1.5 text-sm">
      <p className="text-gray-600">
        {canPay ? (
          <>
            {order.business.name} lo recibe cuando pagues
            {whole ? "" : " el abono"}. Tienes hasta las{" "}
            <span className="time">
              {formatTime(
                new Date(deadline).toISOString(),
                order.business.timezone,
              )}
            </span>{" "}
            para pagar con Mercado Pago; si no, el pedido se cancela.
          </>
        ) : (
          "Se acabó el tiempo para pagar. Si alcanzaste a pagar, lo veremos en unos minutos."
        )}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        {canPay && (
          <a
            href={payment.checkoutUrl!}
            className={buttonClass(
              "primary",
              "inline-flex h-10 items-center whitespace-nowrap",
            )}
          >
            Pagar {formatPrice(payment.amount)}
          </a>
        )}
        <button
          type="button"
          onClick={onRecheck}
          disabled={checking}
          className={buttonClass(
            "secondary",
            "inline-flex h-10 items-center whitespace-nowrap",
          )}
        >
          {checking ? "Revisando..." : "Ya pagué, revisar"}
        </button>
      </div>
      {stillPending && !checking && (
        <p className="mt-2 text-gray-600">
          Todavía no vemos el pago. Si acabas de pagar, espera unos segundos y
          vuelve a revisar.
        </p>
      )}
    </div>
  );
}

// Bajo el total, en lugar de "Se paga al retirar": lo que se paga ahora o se
// pagó, lo devuelto y lo que queda al retirar, y la política de devolución. Si
// el pago terminó de otra forma, en qué quedó
function PaymentSummary({ order }: { order: PublicOrder }) {
  const payment = order.payment!;
  const { name } = order.business;
  const amount = formatPrice(payment.amount);
  const pending = payment.status === "PENDING";
  const atPickup = payment.total - payment.amount;
  const cancelled = order.status === "CANCELLED";

  const note: Partial<Record<typeof payment.status, string>> = {
    EXPIRED:
      "No se recibió el pago a tiempo y el pedido se canceló. No se te cobró nada.",
    CANCELLED: "El pedido se canceló antes del pago. No se te cobró nada.",
    WAIVED: "No se te cobró nada.",
    UNMATCHED: `Recibimos tu pago de ${amount} cuando el pedido ya estaba cancelado. ${name} te devolverá el dinero.`,
    REFUNDED: `${name} te devolvió el pago de ${amount}.`,
    CHARGED_BACK: `El pago de ${amount} se revirtió en Mercado Pago.`,
  };
  if (!pending && payment.status !== "APPROVED")
    return <p className="mt-2 text-gray-600">{note[payment.status]}</p>;

  return (
    <>
      <dl className="mt-2 flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-gray-700">
            {pending ? "Por pagar ahora" : "Pagaste con Mercado Pago"}
          </dt>
          <dd className="shrink-0 tabular-nums text-gray-900">{amount}</dd>
        </div>
        {Boolean(payment.refundedAmount) && (
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-gray-700">Te devolvieron</dt>
            <dd className="shrink-0 tabular-nums text-gray-700">
              {formatPrice(payment.refundedAmount!)}
            </dd>
          </div>
        )}
        {atPickup > 0 && !cancelled && order.status !== "PICKED_UP" && (
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-gray-700">Al retirar</dt>
            <dd className="shrink-0 tabular-nums text-gray-700">
              {formatPrice(atPickup)}
            </dd>
          </div>
        )}
      </dl>
      {cancelled && !pending && (
        <p className="mt-2 text-gray-600">
          Si corresponde devolverte el pago según la política, {name} lo hace
          desde su cuenta de Mercado Pago.
        </p>
      )}
      {payment.policyText && order.status !== "PICKED_UP" && (
        <div className="mt-3">
          <p className="font-medium text-gray-900">Política de devolución</p>
          <p className="mt-0.5 whitespace-pre-line break-words text-gray-600">
            {payment.policyText}
          </p>
        </div>
      )}
    </>
  );
}

// Recibido, Listo y Retirado: los que ya pasaron, marcados; el de ahora,
// destacado
function Steps({ status }: { status: PublicOrder["status"] }) {
  const current = STEPS.findIndex((s) => s.status === status);
  return (
    <ol aria-label="Seguimiento del pedido" className="mt-5 grid grid-cols-3">
      {STEPS.map((step, i) => {
        const reached = i <= current;
        return (
          <li
            key={step.status}
            aria-current={i === current ? "step" : undefined}
            className="relative flex flex-col items-center gap-1.5 text-center"
          >
            {/* La línea hacia el paso anterior y hacia el siguiente */}
            {i > 0 && (
              <span
                aria-hidden="true"
                className={`absolute top-[11px] left-0 h-0.5 w-1/2 ${reached ? "bg-accent" : "bg-line"}`}
              />
            )}
            {i < STEPS.length - 1 && (
              <span
                aria-hidden="true"
                className={`absolute top-[11px] right-0 h-0.5 w-1/2 ${i < current ? "bg-accent" : "bg-line"}`}
              />
            )}
            <span
              className={`relative grid size-6 place-items-center rounded-full ${
                reached
                  ? "bg-accent text-white"
                  : "border-2 border-line bg-white"
              } ${i === current ? "ring-4 ring-accent-soft" : ""}`}
            >
              {reached && <CheckIcon className="h-3.5 w-3.5" />}
            </span>
            <span
              className={`text-xs ${
                i === current
                  ? "font-medium text-ink"
                  : reached
                    ? "text-gray-700"
                    : "text-muted"
              }`}
            >
              {step.label}
              {!reached && <span className="sr-only"> (pendiente)</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
