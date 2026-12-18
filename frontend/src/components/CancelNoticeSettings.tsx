"use client";

import { useEffect, useState } from "react";
import { Select } from "@/components/ui";
import { api } from "@/lib/api";
import {
  CANCEL_NOTICE_OPTIONS,
  cancelNoticeLabel,
} from "@/lib/cancel-notice";
import type { BusinessInfo } from "@/lib/types";

// El <select> no guarda null: "none" es "solo hablando con el negocio"
const toValue = (m: number | null) => (m === null ? "none" : String(m));
const fromValue = (v: string) => (v === "none" ? null : Number(v));

// "Cancelaciones" en Ajustes (solo un dueño, docs/plan-cancelacion.md 1b):
// hasta cuándo el cliente puede cancelar su reserva con su enlace. Se guarda
// al elegir, y solo entonces se manda (un backend anterior no lo conoce). Sin
// el campo en GET /business (un backend anterior, mientras se despliega) no
// se muestra. Desde la Agenda el negocio cancela siempre
export function CancelNoticeSettings() {
  const [minutes, setMinutes] = useState<number | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api<BusinessInfo>("/business")
      .then((b) => setMinutes(b.cancelNoticeMinutes))
      .catch(() => setMinutes(undefined));
  }, []);

  if (minutes === undefined) return null;

  async function change(value: string) {
    const next = fromValue(value);
    // Se marca al instante; si no se guarda, vuelve al anterior
    const previous = minutes;
    setMinutes(next);
    setSaving(true);
    setSaved(false);
    setError("");
    try {
      const b = await api<BusinessInfo>("/business", {
        method: "PATCH",
        body: JSON.stringify({ cancelNoticeMinutes: next }),
      });
      setMinutes(b.cancelNoticeMinutes ?? next);
      setSaved(true);
    } catch (e) {
      setMinutes(previous);
      setError(e instanceof Error ? e.message : "Error inesperado");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="cancel-notice-title">
      <h2
        id="cancel-notice-title"
        className="mb-2 mt-6 text-sm font-medium text-gray-900"
      >
        Cancelaciones
      </h2>
      <div className="rounded-card border border-line bg-white p-4">
        <label htmlFor="cancel-notice" className="block font-medium">
          Los clientes pueden cancelar con su enlace
        </label>
        <p className="mt-0.5 text-sm text-gray-600">
          Cada reserva trae un enlace para verla o cancelarla. Pasado este
          plazo, para cancelar tienen que hablar contigo. Tú puedes cancelar
          siempre desde la Agenda.
        </p>
        <Select
          id="cancel-notice"
          value={toValue(minutes)}
          disabled={saving}
          onChange={(e) => change(e.target.value)}
          className="mt-3 w-full sm:w-auto"
        >
          {CANCEL_NOTICE_OPTIONS.map((m) => (
            <option key={toValue(m)} value={toValue(m)}>
              {cancelNoticeLabel(m)}
            </option>
          ))}
        </Select>
        {saving && (
          <p role="status" className="mt-2 text-sm text-gray-500">
            Guardando...
          </p>
        )}
        {saved && !saving && (
          <p role="status" className="mt-2 text-sm text-green-700">
            Guardado.
          </p>
        )}
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      </div>
    </section>
  );
}
