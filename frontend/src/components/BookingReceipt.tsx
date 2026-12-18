import { BanIcon, CheckIcon, ClockIcon } from "@/components/icons";
import { productLine, type BookingProductLine } from "@/lib/booking-products";
import { formatPrice } from "@/lib/payments";

// El comprobante de una reserva en la página pública (la confirmación de
// /[slug] y /pago): arriba el día y la hora en grande, lo que el cliente
// necesita recordar; abajo el detalle y, tras el corte punteado, lo que puede
// hacer. Un pedido de productos (docs/plan-productos.md, 3e) no tiene hora: en
// su lugar va `note`, lo que sigue ("Te avisaremos…"). La franja de arriba dice en qué quedó:
// - confirmed: rellena con el color del negocio, la reserva es un hecho
// - held: la hora está guardada pero falta pagar; sin rellenar, con el borde
//   punteado del color del negocio, como un comprobante sin timbrar
// - released: la hora se liberó (no se pagó a tiempo); en gris y tachada
// Va dentro de un contenedor con brandStyle (--brand, --brand-fg, --brand-ring)
export type ReceiptState = "confirmed" | "held" | "released";

const BAND: Record<ReceiptState, string> = {
  confirmed: "bg-brand text-brand-fg",
  held: "border-b-2 border-dashed border-brand-ring bg-white text-ink",
  released: "border-b border-line bg-paper text-gray-500",
};

const SOFT: Record<ReceiptState, string> = {
  confirmed: "text-brand-fg/85",
  held: "text-muted",
  released: "text-gray-500",
};

const ICON: Record<ReceiptState, typeof CheckIcon> = {
  confirmed: CheckIcon,
  held: ClockIcon,
  released: BanIcon,
};

export function BookingReceipt({
  state,
  title,
  date,
  time,
  note,
  businessName,
  rows,
  children,
}: {
  state: ReceiptState;
  title: string;
  // "Sábado, 9 de enero" y "10:30", ya en la zona del negocio
  date?: string;
  time?: string;
  // Sin hora (un pedido): lo que viene, en lugar del día y la hora
  note?: string;
  businessName: string;
  rows: { label: string; value: React.ReactNode }[];
  // Lo de abajo del corte
  children?: React.ReactNode;
}) {
  const Icon = ICON[state];
  return (
    <div className="overflow-hidden rounded-card border border-line bg-white">
      <div className={`px-6 pt-5 pb-6 ${BAND[state]}`}>
        <h1 className="flex items-center gap-2 font-semibold">
          <Icon className="h-5 w-5 shrink-0" />
          {title}
        </h1>
        {time ? (
          <>
            <p className={`mt-5 ${SOFT[state]}`}>{date}</p>
            <p
              className={`mt-1 time text-6xl leading-none ${
                state === "released" ? "line-through decoration-2" : ""
              }`}
            >
              {time}
            </p>
          </>
        ) : (
          note && (
            <p className="mt-4 text-xl leading-snug font-medium text-balance">
              {note}
            </p>
          )
        )}
        <p className={`mt-3 ${SOFT[state]}`}>En {businessName}</p>
      </div>

      {rows.length > 0 && (
        <dl className="divide-y divide-line px-6 text-sm">
          {rows.map((r) => (
            // La etiqueta toma lo que sobra y se parte en líneas; el valor
            // (un precio) queda entero, salvo que no quepa (una dirección
            // larga), y la etiqueta nunca baja del 30%
            <div key={r.label} className="flex justify-between gap-4 py-3">
              <dt className="min-w-[30%] flex-1 text-gray-600">{r.label}</dt>
              <dd className="min-w-0 text-right font-medium">{r.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {children && (
        <div className="border-t border-dashed border-gray-300 bg-paper px-6 py-5">
          {children}
        </div>
      )}
    </div>
  );
}

// Las filas de los productos sumados a la reserva ("Arriendo de pelota × 2",
// $4.000), con los precios de cuando se reservó, y el total de todo
// (servicios y productos). Sin total (null) si un servicio no tiene precio:
// no se sabe. Sin productos no hay filas: el comprobante queda como antes
export function productRows(
  products: BookingProductLine[] | undefined,
  total: number | null | undefined,
): { label: string; value: React.ReactNode }[] {
  if (!products?.length) return [];
  return [
    ...products.map((p) => ({
      label: productLine(p),
      value: (
        <span className="tabular-nums">
          {formatPrice(p.unitPrice * p.quantity)}
        </span>
      ),
    })),
    ...(typeof total === "number"
      ? [
          {
            label: "Total",
            value: <span className="tabular-nums">{formatPrice(total)}</span>,
          },
        ]
      : []),
  ];
}
