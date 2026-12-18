"use client";

// Tarjeta de un pedido en Pedidos (docs/plan-productos.md, 3c), como las de la
// Agenda: quién pidió, qué, cuánto y hace cuánto, con los cambios de estado que
// permite (canMoveOrder, igual que el backend)
import { formatTime } from "@/lib/format";
import { AGENDA_TZ, agendaDay } from "@/lib/agenda";
import { productLine } from "@/lib/booking-products";
import { isErasedEmail } from "@/lib/customers";
import { formatPrice } from "@/lib/payments";
import {
  canMoveOrder,
  elapsed,
  ORDER_LABELS,
  orderPaymentLine,
  type OrderStatus,
  type PanelOrder,
} from "@/lib/orders";
import { Button } from "./ui";

const BADGE: Record<OrderStatus, string> = {
  // El panel no recibe los por pagar (GET /orders): solo por completar el tipo
  PENDING: "bg-amber-50 text-amber-700 ring-amber-200",
  NEW: "bg-amber-50 text-amber-700 ring-amber-200",
  READY: "bg-indigo-50 text-indigo-700 ring-indigo-200",
  PICKED_UP: "bg-green-50 text-green-700 ring-green-200",
  CANCELLED: "bg-gray-100 text-gray-600 ring-gray-200",
};

// Los botones, en este orden, cuando el estado del pedido los permite
const MOVES: {
  to: OrderStatus;
  label: string;
  variant: "primary" | "secondary" | "danger";
}[] = [
  { to: "READY", label: "Listo para retirar", variant: "primary" },
  { to: "PICKED_UP", label: "Retirado", variant: "secondary" },
  { to: "NEW", label: "Volver a recibido", variant: "secondary" },
  { to: "CANCELLED", label: "Cancelar", variant: "danger" },
];

// Llenan la fila en el celular, de 40 px de alto, como los de la Agenda
const ACTION =
  "h-10 flex-1 whitespace-nowrap px-1.5 py-0 sm:h-auto sm:flex-none sm:px-3 sm:py-1";

// "lunes 14 de diciembre a las 10:30"
const when = (s: string) =>
  `${agendaDay(s).replace(",", "")} a las ${formatTime(s, AGENDA_TZ)}`;

export function OrderCard({
  order: o,
  now,
  busy,
  onMove,
}: {
  order: PanelOrder;
  // Hora de la última carga: de ahí se cuenta cuánto lleva esperando
  now: Date;
  // Mientras se guarda un cambio de este pedido
  busy: boolean;
  onMove: (order: PanelOrder, to: OrderStatus) => void;
}) {
  const contact = isErasedEmail(o.customer.email)
    ? []
    : [o.customer.email, o.customer.phone].filter(Boolean);
  const moves = MOVES.filter((m) => canMoveOrder(o.status, m.to));
  const payment = orderPaymentLine(o);
  return (
    <li className="rounded-card border border-line bg-white p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium wrap-anywhere">{o.customer.name}</p>
          {/* wrap-anywhere: un correo largo no tiene espacios donde cortarse */}
          {contact.length > 0 && (
            <p className="mt-0.5 text-sm text-gray-600 wrap-anywhere">
              {contact.join(" · ")}
            </p>
          )}
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${BADGE[o.status]}`}
        >
          {ORDER_LABELS[o.status]}
        </span>
      </div>

      <ul className="mt-3 flex flex-col gap-0.5 text-sm">
        {o.products.map((p, i) => (
          <li key={i} className="flex justify-between gap-3">
            <span className="min-w-0 wrap-anywhere">{productLine(p)}</span>
            <span className="shrink-0 tabular-nums text-gray-600">
              {formatPrice(p.unitPrice * p.quantity)}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 flex justify-between gap-3 border-t border-line pt-1.5 text-sm font-medium">
        <span>Total</span>
        <span className="tabular-nums">{formatPrice(o.total)}</span>
      </p>
      {payment && (
        <p className={`mt-1 text-sm ${payment.tone}`}>{payment.text}</p>
      )}

      {o.notes && (
        <p className="mt-2 text-sm whitespace-pre-line text-gray-600 wrap-anywhere">
          Nota: {o.notes}
        </p>
      )}
      {o.pickupAt && (
        <p className="mt-1 text-sm text-gray-600">
          Lo retira el {when(o.pickupAt)}
        </p>
      )}

      {/* Abierto: hace cuánto espera (lo que se mira para saber cuál
          preparar primero); cerrado, cuándo se cerró y por qué */}
      <p className="mt-2 text-xs text-gray-500">
        {o.status === "NEW" && `Pedido ${elapsed(o.createdAt, now)}`}
        {o.status === "READY" &&
          `Pedido ${elapsed(o.createdAt, now)}${o.readyAt ? ` · listo ${elapsed(o.readyAt, now)}` : ""}`}
        {o.status === "PICKED_UP" &&
          o.closedAt &&
          `Retirado el ${when(o.closedAt)}`}
        {o.status === "CANCELLED" &&
          o.closedAt &&
          `Cancelado el ${when(o.closedAt)}`}
      </p>
      {o.status === "CANCELLED" && o.cancelReason && (
        <p className="mt-0.5 text-sm text-gray-600 wrap-anywhere">
          Motivo: {o.cancelReason}
        </p>
      )}

      {moves.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1 sm:gap-2">
          {moves.map((m) => (
            <Button
              key={m.to}
              variant={m.variant}
              className={ACTION}
              disabled={busy}
              onClick={() => onMove(o, m.to)}
            >
              {m.label}
            </Button>
          ))}
        </div>
      )}
    </li>
  );
}
