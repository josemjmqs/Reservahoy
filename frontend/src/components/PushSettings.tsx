"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { useMe } from "@/lib/me";
import {
  disablePush,
  enablePush,
  readPushState,
  type PushState,
} from "@/lib/push";
import type { NotifyScope } from "@/lib/types";

// "Avisos en este dispositivo", en la tarjeta de Notificaciones de Ajustes:
// prende o apaga los avisos push en el equipo donde se abre (lib/push.ts). Qué
// reservas avisa lo decide la opción de correo de arriba (newBookings)
export function PushSettings({ newBookings }: { newBookings: NotifyScope }) {
  const memberId = useMe().membership.memberId;
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    readPushState(memberId)
      .then(setState)
      .catch(() => setState("unsupported"));
  }, [memberId]);

  async function change(action: () => Promise<PushState>) {
    setBusy(true);
    setError("");
    try {
      setState(await action());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error inesperado");
      setState(await readPushState(memberId).catch(() => null));
    } finally {
      setBusy(false);
    }
  }

  // unavailable: el servidor no tiene las claves de los avisos
  if (!state || state === "unavailable") return null;

  let body: React.ReactNode;
  if (state === "on" || state === "off") {
    body = (
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-700">
          {state === "on" ? "Activados en este dispositivo." : "Desactivados."}
        </p>
        {state === "on" ? (
          // key: botones distintos, sin pasar con transición del índigo al blanco
          <Button
            key="disable"
            variant="secondary"
            disabled={busy}
            onClick={() => change(() => disablePush().then(() => "off"))}
            className="h-10 sm:h-auto"
          >
            Desactivar
          </Button>
        ) : (
          <Button
            key="enable"
            disabled={busy}
            onClick={() => change(enablePush)}
            className="h-10 sm:h-auto"
          >
            {busy ? "Activando..." : "Activar avisos"}
          </Button>
        )}
      </div>
    );
  } else if (state === "needs-install") {
    body = (
      <p className="mt-2 text-sm text-gray-600">
        En iPhone y iPad llegan solo con la app instalada: instálala (más
        abajo, en <strong>Instalar la app</strong>) y actívalos desde ella.
      </p>
    );
  } else if (state === "blocked") {
    body = (
      <p className="mt-2 text-sm text-gray-600">
        Bloqueaste los avisos de Reservahoy en este dispositivo. Para
        recibirlos, permítelos en los ajustes del navegador o del teléfono y
        vuelve a esta página.
      </p>
    );
  } else {
    body = (
      <p className="mt-2 text-sm text-gray-600">
        Este navegador no permite avisos. Prueba con otro, o instala la app en
        tu teléfono.
      </p>
    );
  }

  return (
    <div className="mt-4 border-t border-line pt-4">
      <p className="font-medium">Avisos en este dispositivo</p>
      <p className="mt-0.5 text-sm text-gray-600">
        Una notificación por cada reserva que te llega por correo, con el
        servicio, el día y la hora (sin los datos del cliente).
      </p>
      {newBookings === "NONE" && (state === "on" || state === "off") && (
        <p className="mt-2 text-sm text-amber-800">
          Con <strong>Ninguna</strong> elegido arriba, tampoco te llegan avisos.
        </p>
      )}
      {body}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  );
}
