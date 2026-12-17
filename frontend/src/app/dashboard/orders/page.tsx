"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatTime } from "@/lib/format";
import { AGENDA_TZ } from "@/lib/agenda";
import { canEmail } from "@/lib/customers";
import { can, isOwner, useMe } from "@/lib/me";
import {
  CLOSED_ORDERS_LIMIT,
  type OrderStatus,
  type PanelOrder,
} from "@/lib/orders";
import { CancelOrderDialog } from "@/components/CancelOrderDialog";
import { OrderCard } from "@/components/OrderCard";
import { RefreshIcon } from "@/components/icons";
import { Button } from "@/components/ui";

// Pedidos de productos (docs/plan-productos.md, 3c): los que hay que entregar,
// el que lleva más esperando primero, y los últimos retirados o cancelados. Los
// ven dueños y recepción (permiso `orders`); al profesional el panel lo lleva
// a la Agenda (DashboardShell) y el backend le responde 403
const VIEWS = [
  { key: "open", label: "Por retirar" },
  { key: "PICKED_UP", label: "Retirados" },
  { key: "CANCELLED", label: "Cancelados" },
] as const;
type View = (typeof VIEWS)[number]["key"];

const EMPTY: Record<View, string> = {
  open: "No hay pedidos por retirar. Los pedidos de productos que hagan tus clientes en tu página aparecerán aquí.",
  PICKED_UP: "Todavía no hay pedidos retirados.",
  CANCELLED: "No hay pedidos cancelados.",
};

const fetchOrders = (view: View) =>
  api<PanelOrder[]>(view === "open" ? "/orders" : `/orders?status=${view}`);

export default function OrdersPage() {
  const me = useMe();
  const allowed = can(me, "orders");
  const [view, setView] = useState<View>("open");
  // null mientras carga la vista elegida
  const [orders, setOrders] = useState<PanelOrder[] | null>(null);
  // Hora de la última carga correcta: la lista se recarga cada 30 s y con
  // "Actualizar", y de ahí se cuenta cuánto lleva esperando cada pedido
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [version, setVersion] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // Pedido que se está guardando (sus botones esperan) y el que se va a
  // cancelar (abre la confirmación)
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toCancel, setToCancel] = useState<PanelOrder | null>(null);

  useEffect(() => {
    if (!allowed) return;
    let stale = false;
    fetchOrders(view)
      .then((list) => {
        if (stale) return;
        setOrders(list);
        setUpdatedAt(new Date());
      })
      .catch((e) => {
        if (!stale)
          setError(e instanceof Error ? e.message : "Error inesperado");
      })
      .finally(() => {
        if (!stale) setRefreshing(false);
      });
    return () => {
      stale = true;
    };
  }, [allowed, view, version]);

  // Llegan pedidos nuevos mientras la pantalla está abierta
  useEffect(() => {
    if (!allowed) return;
    const id = setInterval(() => setVersion((n) => n + 1), 30000);
    return () => clearInterval(id);
  }, [allowed]);

  const reload = useCallback(() => setVersion((n) => n + 1), []);

  function choose(next: View) {
    if (next === view) return;
    setOrders(null);
    setError("");
    setNotice("");
    setView(next);
  }

  async function save(o: PanelOrder, status: OrderStatus, reason?: string) {
    setError("");
    setNotice("");
    setBusyId(o.id);
    try {
      await api(`/orders/${o.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({
          status,
          ...(reason?.trim() && { reason: reason.trim() }),
        }),
      });
      // Listo y cancelado le escriben al cliente (si tiene correo)
      if (canEmail(o.customer.email)) {
        if (status === "READY")
          setNotice(
            `Le avisamos a ${o.customer.name} por correo que su pedido está listo para retirar.`,
          );
        if (status === "CANCELLED")
          setNotice(
            `Le avisamos a ${o.customer.name} por correo que cancelaste su pedido.`,
          );
      }
    } catch (e) {
      // Otra persona pudo haberlo cambiado: se recarga para ver cómo quedó
      setError(e instanceof Error ? e.message : "Error inesperado");
    } finally {
      setBusyId(null);
      reload();
    }
  }

  if (!allowed) return null;

  return (
    <div>
      <h1 className="text-xl font-semibold tracking-tight">Pedidos</h1>

      <div className="my-4 flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Pedidos que se muestran"
          className="inline-flex max-w-full rounded-control border border-line bg-paper p-1"
        >
          {VIEWS.map((o) => (
            <button
              key={o.key}
              type="button"
              aria-pressed={view === o.key}
              onClick={() => choose(o.key)}
              className={`inline-flex h-10 min-w-0 items-center rounded-[calc(var(--radius-control)_-_4px)] px-3 text-sm font-medium whitespace-nowrap transition-colors max-[359px]:px-2 sm:h-8 sm:px-4 ${
                view === o.key
                  ? "bg-white text-ink ring-1 ring-line"
                  : "text-muted hover:text-ink"
              }`}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>

      {/* "Actualizar" junto a la hora de la última carga, como en la Agenda:
          la lista no está en vivo */}
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="min-w-0 text-xs text-gray-500">
          {updatedAt &&
            `Actualizada a las ${formatTime(updatedAt.toISOString(), AGENDA_TZ)}`}
        </p>
        <Button
          variant="secondary"
          className="flex h-10 shrink-0 items-center gap-1.5 border-indigo-200 bg-indigo-50 py-0 text-indigo-700 hover:bg-indigo-100 sm:h-9"
          disabled={refreshing}
          onClick={() => {
            setRefreshing(true);
            reload();
          }}
        >
          <RefreshIcon
            className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
          />
          Actualizar
        </Button>
      </div>

      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
      {notice && !error && (
        <p role="status" className="mb-3 text-sm text-green-700">
          {notice}
        </p>
      )}

      {orders === null ? (
        <p className="text-sm text-gray-600">Cargando...</p>
      ) : orders.length === 0 ? (
        <p className="rounded-card border border-dashed border-line p-4 text-sm text-gray-600">
          {EMPTY[view]}
        </p>
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {orders.map((o) => (
              <OrderCard
                key={o.id}
                order={o}
                now={updatedAt ?? new Date()}
                busy={busyId === o.id}
                onMove={(order, to) =>
                  to === "CANCELLED" ? setToCancel(order) : void save(order, to)
                }
              />
            ))}
          </ul>
          {view !== "open" && orders.length >= CLOSED_ORDERS_LIMIT && (
            <p className="mt-3 text-xs text-gray-500">
              Se muestran los últimos {CLOSED_ORDERS_LIMIT}.
              {isOwner(me) &&
                " Todos están en la planilla de pedidos de Ajustes."}
            </p>
          )}
        </>
      )}

      <CancelOrderDialog
        order={toCancel}
        onClose={() => setToCancel(null)}
        onConfirm={async (reason) => {
          if (!toCancel) return;
          await save(toCancel, "CANCELLED", reason);
          setToCancel(null);
        }}
      />
    </div>
  );
}
