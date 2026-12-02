"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { buttonClass } from "@/components/ui";
import { api } from "@/lib/api";

// Termina la conexión con lo que Mercado Pago dejó en la dirección. Devuelve el
// mensaje de error, o null si quedó conectada
async function finish(search: string): Promise<string | null> {
  const params = new URLSearchParams(search);
  const code = params.get("code");
  const state = params.get("state");
  if (!code || !state) {
    return "No se autorizó la conexión con Mercado Pago.";
  }
  try {
    await api("/payments/connect", {
      method: "POST",
      body: JSON.stringify({ code, state }),
    });
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : "Error inesperado";
  }
}

// Dirección de vuelta de Mercado Pago (redirect_uri): el dueño autorizó la
// conexión y vuelve con un código de un solo uso. El POST lo hace esta página y
// no un GET del backend: así la cuenta demo, de solo lectura, no puede conectar
export default function MercadoPagoReturnPage() {
  const [result, setResult] = useState<{ error: string | null } | null>(null);
  // El código sirve una vez: en desarrollo React corre el efecto dos veces
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const { search, pathname } = window.location;
    // El código no queda en el historial ni se repite al recargar
    window.history.replaceState(null, "", pathname);
    finish(search).then((error) => setResult({ error }));
  }, []);

  return (
    <div>
      <h1 className="text-xl font-semibold tracking-tight">Mercado Pago</h1>
      <div className="mt-6 rounded-card border border-line bg-white p-4">
        {!result && (
          <p role="status" className="text-sm text-gray-600">
            Conectando tu cuenta...
          </p>
        )}
        {result && (
          <>
            {result.error ? (
              <p role="alert" className="text-sm text-red-600">
                {result.error}
              </p>
            ) : (
              <p role="status" className="text-sm text-gray-700">
                Tu cuenta de Mercado Pago quedó conectada. Ahora elige en Ajustes
                cuánto pagan tus clientes al reservar.
              </p>
            )}
            <Link
              href="/dashboard/settings"
              className={buttonClass(
                result.error ? "secondary" : "primary",
                "mt-4 inline-flex h-10 items-center sm:h-auto",
              )}
            >
              {result.error ? "Volver a Ajustes" : "Ir a Ajustes"}
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
