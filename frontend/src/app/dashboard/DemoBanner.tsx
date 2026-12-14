"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { Select } from "@/components/ui";
import { DEMO_CHOICES, DEMOS, type DemoKind } from "@/lib/demos";

// Panel de demostración (POST /auth/demo): todo se puede abrir, pero el backend
// rechaza los cambios. Deja cambiar de cuenta para ver el panel de cada rol, en
// la demo del mismo rubro (sin el rubro, el backend entra a la peluquería), y
// pasar a la demo de otro rubro con la misma cuenta (el dueño o la otra)
export function DemoBanner({
  owner,
  kind,
}: {
  owner: boolean;
  kind: DemoKind;
}) {
  const [switching, setSwitching] = useState(false);
  const demo = DEMOS[kind];
  const [current, next] = owner
    ? [demo.owner, demo.other]
    : [demo.other, demo.owner];

  async function enter(role: "owner" | "staff", to: DemoKind) {
    setSwitching(true);
    await api("/auth/demo", {
      method: "POST",
      body: JSON.stringify({ role, kind: to }),
    }).catch(() => {});
    // Navegación completa a propósito: el panel vuelve a cargar /auth/me con la
    // otra cuenta y deja atrás el estado de la anterior
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/dashboard/agenda");
  }

  return (
    <div className="border-b border-accent/20 bg-accent-soft">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5 text-sm text-ink sm:px-6">
        <p className="min-w-0">
          <strong className="font-semibold">Panel de demostración</strong>, como{" "}
          {current.as}. Recorre todo: los cambios no se guardan.
        </p>
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <Select
            aria-label="Rubro de la demostración"
            value={kind}
            onChange={(e) =>
              enter(owner ? "owner" : "staff", e.target.value as DemoKind)
            }
            disabled={switching}
            className="w-auto max-w-full py-1"
          >
            {DEMO_CHOICES.map((d) => (
              <option key={d.kind} value={d.kind}>
                {d.label}
              </option>
            ))}
          </Select>
          <button
            type="button"
            onClick={() => enter(owner ? "staff" : "owner", kind)}
            disabled={switching}
            className="font-medium whitespace-nowrap text-accent underline hover:no-underline disabled:opacity-50"
          >
            Ver como {next.view}
          </button>
        </div>
      </div>
    </div>
  );
}
