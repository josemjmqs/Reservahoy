import type { PublicBusiness } from "@/lib/types";
import { ServiceThumb } from "./ServiceThumb";

// Los productos del negocio en la página pública, solo para mirar: todavía no
// se pueden sumar a una reserva (docs/plan-productos.md, PR 2e). Por eso la
// página los muestra solo en un negocio de demostración, para enseñar cómo se
// verán; en uno de verdad el cliente vería algo que no puede pedir. Las filas
// se ven como las de los servicios (ServicePicker), sin el "+"
export function DemoProducts({
  products,
  title,
}: {
  products: NonNullable<PublicBusiness["products"]>;
  title: string;
}) {
  if (products.length === 0) return null;
  const withThumbs = products.some((p) => p.imageUrl);
  return (
    <section aria-labelledby="products-title" className="mt-10">
      <h2
        id="products-title"
        className="text-xl font-bold tracking-[-0.01em] text-gray-900 [font-stretch:80%]"
      >
        {title}
      </h2>
      <p className="mt-1 mb-3 text-sm text-gray-500">
        Pronto podrás sumarlos a tu reserva.
      </p>
      <ul className="flex flex-col gap-2">
        {products.map((p) => (
          <li
            key={p.id}
            className="flex items-center gap-3 rounded-card border border-gray-200 bg-white px-4 py-3"
          >
            {withThumbs && (
              <ServiceThumb src={p.imageUrl} blank className="h-12 w-12" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <p className="min-w-0 font-medium text-gray-900">{p.name}</p>
                <p className="shrink-0 font-semibold tabular-nums text-gray-900">
                  ${p.price.toLocaleString("es-CL")}
                </p>
              </div>
              {p.description && (
                <p className="line-clamp-2 text-sm text-gray-500">
                  {p.description}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
