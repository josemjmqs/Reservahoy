"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { DEMO_CHOICES, DEMOS } from "@/lib/demos";

// "Ver una página de ejemplo" de la portada: despliega los rubros y cada uno
// lleva a la página pública de su demo (/demo, la peluquería, y las demás).
// Se cierra con Esc o tocando fuera. Recibe la clase del botón de la portada
export function DemoPagesMenu({ className }: { className: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((o) => !o)}
        className={`${className} gap-2`}
      >
        Ver una página de ejemplo
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div
          id={listId}
          className="absolute left-0 z-10 mt-2 w-64 max-w-[calc(100vw-2.5rem)] rounded-xl border border-gray-200 bg-white p-1.5 shadow-lg"
        >
          <p className="px-3 pt-1.5 pb-1 text-sm text-gray-600">
            Elige un rubro
          </p>
          <ul>
            {DEMO_CHOICES.map((d) => (
              <li key={d.kind}>
                <Link
                  href={`/${DEMOS[d.kind].slug}`}
                  className="flex min-h-11 items-center rounded-lg px-3 text-[17px] text-gray-900 hover:bg-gray-50"
                >
                  {d.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
