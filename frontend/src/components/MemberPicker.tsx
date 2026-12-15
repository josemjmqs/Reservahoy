"use client";

import { useState } from "react";
import { CircleMark } from "./ServicePicker";

type Pickable = { id: string; displayName: string; imageUrl?: string | null };

// Elegir con quién se reserva en la página pública ("" es "Sin preferencia").
// Sin fotos, botones en filas que se acomodan al ancho. Si alguno tiene foto
// (en canchas, kindFeatures.memberPhotos: el backend la manda solo ahí), una
// grilla de tarjetas con la foto arriba y el nombre abajo; la de "Sin
// preferencia" muestra un mosaico con las fotos de hasta cuatro de ellos,
// porque es "cualquiera de estos"
export function MemberPicker({
  members,
  value,
  onChange,
}: {
  members: Pickable[];
  value: string;
  onChange: (id: string) => void;
}) {
  const options = [{ id: "", displayName: "Sin preferencia" }, ...members];

  if (!members.some((m) => m.imageUrl))
    return (
      <div className="flex flex-wrap gap-2">
        {options.map((m) => (
          <button
            key={m.id || "any"}
            type="button"
            aria-pressed={value === m.id}
            onClick={() => onChange(m.id)}
            className={`min-h-10 rounded-control border px-3 text-sm transition ${
              value === m.id
                ? "border-brand bg-brand text-brand-fg"
                : "border-gray-200 bg-white hover:border-brand/40"
            }`}
          >
            {m.displayName}
          </button>
        ))}
      </div>
    );

  const mosaic = members
    .flatMap((m) => (m.imageUrl ? [m.imageUrl] : []))
    .slice(0, 4);

  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {options.map((m) => {
        const selected = value === m.id;
        return (
          <li key={m.id || "any"} className="min-w-0">
            <button
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(m.id)}
              // elegida: el borde y un anillo del color de marca (--brand-ring,
              // que se ve aunque la marca sea clara)
              className={`relative flex h-full w-full flex-col overflow-hidden rounded-card border bg-white text-left transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-ring ${
                selected
                  ? "border-brand-ring ring-2 ring-brand-ring"
                  : "border-gray-200 hover:border-brand/40"
              }`}
            >
              {/* El recuadro tiene siempre 4:3 y la foto lo llena (absoluta:
                 así su tamaño natural no estira la tarjeta) */}
              <span className="relative block aspect-[4/3] w-full bg-gray-100">
                <span className="absolute inset-0">
                  {m.id === "" ? (
                    <Mosaic urls={mosaic} />
                  ) : (
                    <Photo src={"imageUrl" in m ? m.imageUrl : null} />
                  )}
                </span>
              </span>
              <span className="block px-3 py-2 text-sm font-medium text-gray-900">
                {m.displayName}
              </span>
              <span className="absolute right-2 top-2">
                <CircleMark selected={selected} />
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// Sin foto (o si no carga) queda el fondo, sin ícono: un ícono de "sin foto"
// se vería como una imagen rota (como ServiceThumb con `blank`)
function Photo({ src }: { src?: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- la foto ya viene reducida; no usamos el optimizador de Vercel
    <img
      src={src}
      alt=""
      onError={() => setFailed(src)}
      className="h-full w-full object-cover"
    />
  );
}

// Una foto llena el recuadro; dos, mitad y mitad; tres, la primera en la
// mitad izquierda y las otras dos una sobre otra; cuatro, en cuartos
function Mosaic({ urls }: { urls: string[] }) {
  return (
    <span
      className={`grid h-full w-full gap-0.5 ${
        urls.length === 1
          ? "grid-cols-1"
          : urls.length === 2
            ? "grid-cols-2"
            : "grid-cols-2 grid-rows-2"
      }`}
    >
      {urls.map((url, i) => (
        <span
          key={url}
          className={`block min-h-0 min-w-0 overflow-hidden ${
            urls.length === 3 && i === 0 ? "row-span-2" : ""
          }`}
        >
          <Photo src={url} />
        </span>
      ))}
    </span>
  );
}
