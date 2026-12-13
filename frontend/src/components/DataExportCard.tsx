import { buttonClass } from "@/components/ui";

// Las dos planillas que el dueño descarga (docs/plan-borrado.md, PR 3): la
// copia de sus datos antes de cerrar, o para responder a un cliente que pide
// los suyos. Son enlaces al backend (la cookie de sesión va igual, por el
// rewrite de /api), así que el navegador las descarga con su nombre
const FILES = [
  { href: "/api/business/export/customers.csv", label: "Clientes" },
  { href: "/api/business/export/bookings.csv", label: "Reservas" },
];

export function DataExportCard() {
  return (
    <section aria-labelledby="data-export-title">
      <h2
        id="data-export-title"
        className="mb-2 mt-6 text-sm font-medium text-gray-900"
      >
        Descargar mis datos
      </h2>
      <div className="rounded-card border border-line bg-white p-4">
        <p className="text-sm text-gray-600">
          Una planilla con tus clientes y otra con todas tus reservas, con su
          pago. Se abren con Excel o Google Sheets.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {FILES.map((f) => (
            <a
              key={f.href}
              href={f.href}
              download
              className={buttonClass(
                "secondary",
                "inline-flex h-10 items-center sm:h-auto",
              )}
            >
              {f.label} (CSV)
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}
