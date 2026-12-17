import { buttonClass } from "@/components/ui";
import { useMe } from "@/lib/me";

// Las planillas que el dueño descarga (docs/plan-borrado.md, PR 3): la copia
// de sus datos antes de cerrar, o para responder a un cliente que pide los
// suyos. Son enlaces al backend (la cookie de sesión va igual, por el rewrite
// de /api), así que el navegador las descarga con su nombre. La de pedidos
// (docs/plan-productos.md, 3c), solo si vende o vendió productos
const FILES = [
  { href: "/api/business/export/customers.csv", label: "Clientes" },
  { href: "/api/business/export/bookings.csv", label: "Reservas" },
  {
    href: "/api/business/export/orders.csv",
    label: "Pedidos",
    products: true,
  },
];

export function DataExportCard() {
  const sellsProducts = useMe().membership.business.sellsProducts === true;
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
          {sellsProducts
            ? "Una planilla con tus clientes, otra con todas tus reservas, con su pago, y otra con tus pedidos."
            : "Una planilla con tus clientes y otra con todas tus reservas, con su pago."}{" "}
          Se abren con Excel o Google Sheets.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {FILES.filter((f) => !f.products || sellsProducts).map((f) => (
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
