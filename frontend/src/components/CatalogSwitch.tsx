import Link from "next/link";
import { useMe, useVocabulary } from "@/lib/me";
import { kindFeatures } from "@/lib/business-kind";

const PAGES = [
  { key: "services", href: "/dashboard/services" },
  { key: "products", href: "/dashboard/services/products" },
] as const;

// Arriba de Servicios y de Productos (las dos van en la pestaña Servicios):
// dos enlaces, así cada una tiene su dirección y el botón atrás funciona. Un
// rubro sin productos (canchas, kindFeatures) no lo tiene: solo su lista
export function CatalogSwitch({
  current,
}: {
  current: (typeof PAGES)[number]["key"];
}) {
  const v = useVocabulary();
  const { kind } = useMe().membership.business;
  if (!kindFeatures(kind).products) return null;
  const label = { services: v.services, products: "Productos" };
  return (
    <nav
      aria-label={`${v.services} o productos`}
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
            {label[p.key]}
          </Link>
        );
      })}
    </nav>
  );
}
