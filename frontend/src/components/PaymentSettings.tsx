"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button, Field, Input, Textarea } from "@/components/ui";
import { api } from "@/lib/api";
import { formatPrice, MIN_CHARGE } from "@/lib/payments";
import type { BusinessInfo, PaymentStatus } from "@/lib/types";

// Cómo se paga una reserva. Se guarda como Business.depositPercent: null en el
// local, 10 a 99 un abono y 100 el total
type Mode = "LOCAL" | "DEPOSIT" | "FULL";

const MODES: { value: Mode; label: string; hint: string }[] = [
  {
    value: "LOCAL",
    label: "Pago en el local",
    hint: "El cliente reserva sin pagar, como hasta ahora.",
  },
  {
    value: "DEPOSIT",
    label: "Abono",
    hint: "Paga una parte al reservar y el resto en el local.",
  },
  {
    value: "FULL",
    label: "Pago completo",
    hint: "Paga todo al reservar.",
  },
];

const DEFAULT_PERCENT = "30";

// Tarifas generales de Mercado Pago Chile para cobrar en línea (Checkout),
// revisadas el 4 de diciembre de 2026 en MP_RATES_URL ("Ver tarifas
// generales"). Cambian sin aviso: al revisarlas de nuevo, actualizar la fecha.
// Cada cuenta puede tener otras (promociones) y las suyas están en su cuenta
const MP_FEES = { instant: "3,19 %", tenDays: "2,89 %" };
const MP_RATES_URL =
  "https://www.mercadopago.cl/herramientas-para-vender/check-out";
// "El programa no cubre servicios, licencias o productos digitales"
const MP_PROTECTION_URL =
  "https://www.mercadopago.cl/ayuda/requisitos-programa-proteccion-vendedor_1845";

// Lo que significa cada permiso que entrega Mercado Pago (los tres que ofrece
// su panel para la aplicación de Reservahoy). Uno que no esté aquí se muestra
// con su nombre tal cual
const SCOPE_LABELS: Record<string, string> = {
  read: "Lectura: consultar la información de tu cuenta, como tus cobros.",
  write: "Escritura: hacer cambios en tu cuenta, como crear o anular cobros.",
  offline_access:
    "Acceso sin conexión: seguir conectada sin que vuelvas a autorizarla. Dura 180 días y Reservahoy la renueva.",
};

const modeOf = (percent: number | null): Mode =>
  percent === null ? "LOCAL" : percent === 100 ? "FULL" : "DEPOSIT";

const fetchAll = () =>
  Promise.all([
    api<PaymentStatus>("/payments/account"),
    api<BusinessInfo>("/business"),
  ]);

const longDate = (iso: string) =>
  new Date(iso).toLocaleDateString("es-CL", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "America/Santiago",
  });

const messageOf = (e: unknown) =>
  e instanceof Error ? e.message : "Error inesperado";

// "Cobros" en Ajustes (solo un dueño): la cuenta de Mercado Pago del negocio y
// cuánto se paga al reservar. No aparece si el servidor no tiene las claves
export function PaymentSettings() {
  const [status, setStatus] = useState<PaymentStatus | null>(null);
  const [saved, setSaved] = useState<BusinessInfo | null>(null);
  const [mode, setMode] = useState<Mode>("LOCAL");
  const [percent, setPercent] = useState(DEFAULT_PERCENT);
  const [policy, setPolicy] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  const apply = useCallback((b: BusinessInfo) => {
    const current = b.depositPercent ?? null;
    setSaved(b);
    setMode(modeOf(current));
    if (modeOf(current) === "DEPOSIT") setPercent(String(current));
    setPolicy(b.paymentPolicy ?? "");
  }, []);

  const load = useCallback(
    () =>
      fetchAll().then(([s, b]) => {
        setStatus(s);
        apply(b);
      }),
    [apply],
  );

  useEffect(() => {
    // Un backend anterior a los cobros responde 404: el bloque no aparece
    load().catch(() => {});
  }, [load]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setDone(false);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const connect = () =>
    run(async () => {
      const { url } = await api<{ url: string }>("/payments/connect/start", {
        method: "POST",
      });
      window.location.assign(url);
    });

  const disconnect = () => {
    const ok = confirm(
      "¿Desconectar tu cuenta de Mercado Pago? Tus clientes volverán a pagar en el local. Si un cliente está pagando en este momento, esa reserva se cancela; las demás siguen igual. En las ya pagadas, la Agenda deja de mostrar si devuelves el pago.",
    );
    if (!ok) return;
    void run(async () => {
      // Aunque falle, el cobro puede haber quedado apagado: se recarga igual
      try {
        await api("/payments/account", { method: "DELETE" });
      } finally {
        await load();
      }
    });
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    const depositPercent =
      mode === "LOCAL" ? null : mode === "FULL" ? 100 : Number(percent);
    void run(async () => {
      apply(
        await api<BusinessInfo>("/business", {
          method: "PATCH",
          body: JSON.stringify({
            ...(depositPercent !== (saved?.depositPercent ?? null) && {
              depositPercent,
            }),
            ...(policy.trim() !== (saved?.paymentPolicy ?? "") && {
              paymentPolicy: policy,
            }),
          }),
        }),
      );
      setDone(true);
    });
  };

  if (!status?.available || !saved) return null;
  const { account } = status;

  return (
    <>
      <h2 className="mb-2 mt-6 text-sm font-medium text-gray-900">Cobros</h2>
      <div className="rounded-card border border-line bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <p className="font-medium">Mercado Pago</p>
            {!account && (
              <p className="mt-0.5 text-sm text-gray-600">
                Conecta tu cuenta para que tus clientes paguen al reservar. El
                dinero llega directo a tu cuenta: Reservahoy no lo recibe ni
                cobra comisión.
              </p>
            )}
            {!account && <PaymentCosts />}
            {account && !account.needsReconnect && (
              <p className="mt-0.5 text-sm text-gray-600">
                Cuenta {account.mpUserId}, conectada el{" "}
                {longDate(account.connectedAt)}.
              </p>
            )}
            {account && !account.needsReconnect && (
              <PaymentScopes scopes={account.scopes} />
            )}
            {account?.needsReconnect && (
              <p className="mt-0.5 text-sm text-amber-800">
                Mercado Pago ya no acepta la conexión con la cuenta{" "}
                {account.mpUserId}. Vuelve a conectarla para poder cobrar.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {(!account || account.needsReconnect) && (
              <Button
                type="button"
                disabled={busy}
                onClick={connect}
                className="h-10 sm:h-auto"
              >
                {account ? "Volver a conectar" : "Conectar Mercado Pago"}
              </Button>
            )}
            {account && (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={disconnect}
                className="h-10 sm:h-auto"
              >
                Desconectar
              </Button>
            )}
          </div>
        </div>

        {account && !account.needsReconnect && (
          <form onSubmit={save} className="mt-4 border-t border-line pt-4">
            <fieldset disabled={busy} className="min-w-0">
              <legend className="font-medium">Cómo se paga una reserva</legend>
              <div className="mt-3 space-y-2">
                {MODES.map((m) => (
                  <label
                    key={m.value}
                    className={`flex min-h-10 cursor-pointer items-start gap-3 rounded-control border px-3 py-2 transition has-[:disabled]:cursor-default has-[:disabled]:opacity-60 ${
                      mode === m.value
                        ? "border-indigo-600 bg-indigo-50"
                        : "border-gray-200 hover:bg-gray-50"
                    }`}
                  >
                    <input
                      type="radio"
                      name="payment-mode"
                      value={m.value}
                      checked={mode === m.value}
                      onChange={() => setMode(m.value)}
                      className="mt-1 h-4 w-4 accent-indigo-600"
                    />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-gray-900">
                        {m.label}
                      </span>
                      <span className="block text-sm text-gray-600">
                        {m.hint}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              {mode === "DEPOSIT" && (
                <Field
                  label="Porcentaje del abono"
                  hint="De 10 a 99, sobre el precio de los servicios. Los que no tienen precio no suman."
                  className="mt-3"
                >
                  <Input
                    type="number"
                    inputMode="numeric"
                    min={10}
                    max={99}
                    step={1}
                    required
                    value={percent}
                    onChange={(e) => setPercent(e.target.value)}
                    className="w-24"
                  />
                </Field>
              )}
              {mode !== "LOCAL" && (
                <p className="mt-3 text-sm text-gray-600">
                  Mercado Pago no acepta pagos de menos de{" "}
                  {formatPrice(MIN_CHARGE)}: si el abono da menos, se cobran{" "}
                  {formatPrice(MIN_CHARGE)}, y una reserva que cuesta menos se
                  paga entera en el local.
                </p>
              )}
              {mode !== "LOCAL" && (
                <Field
                  label="Política de devolución"
                  hint="Tu cliente la ve antes de pagar. Las devoluciones las haces tú desde Mercado Pago."
                  className="mt-3"
                >
                  <Textarea
                    rows={3}
                    required
                    maxLength={500}
                    value={policy}
                    onChange={(e) => setPolicy(e.target.value)}
                    placeholder="Si cancelas con más de 24 horas de anticipación, te devolvemos el abono."
                  />
                </Field>
              )}
              <div className="mt-3 flex items-center gap-3">
                <Button type="submit" className="h-10 sm:h-auto">
                  {busy ? "Guardando..." : "Guardar cobros"}
                </Button>
                {done && (
                  <span role="status" className="text-sm text-green-700">
                    Guardado.
                  </span>
                )}
              </div>
            </fieldset>
          </form>
        )}
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      </div>
    </>
  );
}

const linkClass = "font-medium text-accent underline hover:no-underline";

// Qué permisos entregó la cuenta conectada y para qué los usa Reservahoy
function PaymentScopes({ scopes }: { scopes?: string[] | null }) {
  // Un backend anterior no los manda
  if (scopes === undefined) return null;
  return (
    <details className="group mt-1 text-sm text-gray-600">
      <summary className="flex min-h-10 w-fit cursor-pointer list-none items-center gap-1 font-medium text-gray-900 [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden
          className="inline-block transition group-open:rotate-90"
        >
          ›
        </span>
        Permisos de la conexión
      </summary>
      <div className="space-y-2 pb-1">
        {scopes === null && (
          <p>
            Mercado Pago no nos respondió al consultarlos. Vuelve a mirar en
            unos minutos.
          </p>
        )}
        {scopes?.length === 0 && (
          <p>Mercado Pago no informó los permisos de esta conexión.</p>
        )}
        {scopes && scopes.length > 0 && (
          <>
            <p>Mercado Pago le entregó a Reservahoy estos permisos:</p>
            <ul className="list-disc space-y-1 pl-5">
              {scopes.map((s) => (
                <li key={s} className="break-words">
                  {SCOPE_LABELS[s] ?? <span className="font-mono">{s}</span>}
                </li>
              ))}
            </ul>
          </>
        )}
        <p>
          Reservahoy los usa solo para crear el cobro de cada reserva, revisar
          si se pagó o se devolvió y anular los que no se pagaron. No consulta
          tu saldo ni tus otros movimientos, y no hace devoluciones: esas las
          haces tú desde Mercado Pago.
        </p>
        <p>
          Puedes quitar el acceso cuando quieras con &quot;Desconectar&quot; o
          en Mercado Pago, en tu perfil, Seguridad, Aplicaciones conectadas.
        </p>
      </div>
    </details>
  );
}

// Lo que cuesta cobrar con Mercado Pago, antes de conectar la cuenta
function PaymentCosts() {
  return (
    <div className="mt-3 space-y-2 text-sm text-gray-600">
      <p className="font-medium text-gray-900">Lo que cobra Mercado Pago</p>
      <p>
        Una comisión por cada pago, que descuenta antes de que el dinero llegue
        a tu cuenta:{" "}
        <span className="whitespace-nowrap">{MP_FEES.instant} + IVA</span> si lo
        recibes al instante o{" "}
        <span className="whitespace-nowrap">{MP_FEES.tenDays} + IVA</span> si lo
        recibes en 10 días. Son sus tarifas generales (
        <a
          href={MP_RATES_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={linkClass}
        >
          ver tarifas
        </a>
        ) y pueden cambiar; si tu cuenta tiene otras, se aplican esas.
      </p>
      <p>
        Si un cliente desconoce el pago ante su banco (un contracargo), el
        dinero se le puede devolver desde tu cuenta aunque haya venido. El
        Programa de Protección al Vendedor de Mercado Pago no cubre servicios (
        <a
          href={MP_PROTECTION_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={linkClass}
        >
          ver requisitos
        </a>
        ): respóndelo desde tu cuenta de Mercado Pago con lo que tengas de la
        reserva.
      </p>
    </div>
  );
}
