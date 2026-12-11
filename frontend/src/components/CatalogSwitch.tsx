import Link from "next/link";

const PAGES = [
  { key: "services", href: "/dashboard/services", label: "Servicios" },
  { key: "products", href: "/dashboard/services/products", label: "Productos" },
] as const;

// Arriba de Servicios y de Productos (las dos van en la pestaña Servicios):
// dos enlaces, así cada una tiene su dirección y el botón atrás funciona
export function CatalogSwitch({
  current,
}: {
  current: (typeof PAGES)[number]["key"];
}) {
  return (
    <nav
      aria-label="Servicios o productos"
      className="mb-4 inline-flex max-w-full rounded-control border border-line bg-paper p-1"
    >
      {PAGES.map((p) => {
        const active = p.key === current;
        return (
          <Link
            key={p.key}
            href={p.href}
            aria-current={active ? "page" : undefined}
            className={`inline-flex h-10 min-w-0 items-center rounded-[calc(var(--radius-control)_-_4px)] px-4 text-sm font-medium transition-colors sm:h-8 ${
              active
                ? "bg-white text-ink ring-1 ring-line"
                : "text-muted hover:text-ink"
            }`}
          >
            {p.label}
          </Link>
        );
      })}
    </nav>
  );
}
