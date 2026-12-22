"use client";

import { use, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { Button, Field, Input, Textarea } from "@/components/ui";
import type { BookingResult, PublicBusiness } from "@/lib/types";
import type { OrderResult } from "@/lib/orders";
import {
  ServicePicker,
  WIDE_SECTION,
} from "@/components/ServicePicker";
import { serviceColumns } from "@/lib/public-catalog";
import { ServiceThumb } from "@/components/ServiceThumb";
import { MemberPicker } from "@/components/MemberPicker";
import { DayStrip, todayISO } from "@/components/DayStrip";
import {
  MAX_PRODUCT_LINES,
  MAX_PRODUCT_QUANTITY,
  MAX_SERVICES_PER_BOOKING as MAX_SERVICES,
} from "@/lib/booking-limits";
import { productLine } from "@/lib/booking-products";
import { SlotGrid, useSlots } from "@/components/SlotPicker";
import { InstagramIcon, MapPinIcon } from "@/components/icons";
import { BookingReceipt, productRows } from "@/components/BookingReceipt";
import { PhoneLink } from "@/components/PhoneLink";
import { instagramUrl } from "@/lib/instagram";
import { mapsUrl } from "@/lib/maps";
import {
  capitalize,
  formatTime,
  formatTotal,
  hasLongerTotal,
  publicDuration,
} from "@/lib/format";
import { brandStyle } from "@/lib/brand";
import {
  bookingAmounts,
  depositFor,
  formatPrice,
  MIN_CHARGE,
  PAY_WINDOW_MIN,
} from "@/lib/payments";
import { savePaymentReturn } from "@/lib/payment-return";
import { cancelDeadline, cancelNoticeText } from "@/lib/cancel-notice";
import { vocabularyFor, type Vocabulary } from "@/lib/vocabulary";
import { kindFeatures } from "@/lib/business-kind";
import { tintedStyle } from "@/lib/public-style";


const longDate = (iso: string, timeZone: string) =>
  new Date(iso).toLocaleDateString("es-CL", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone,
  });

// La franja de arriba sobre el color del negocio: es su letrero, lo que hace
// que la página se vea suya y no de Reservahoy. Pegada arriba (anula el
// relleno del <main>) y con el color de borde a borde de la pantalla (`bleed`,
// también en el computador: una tarjeta suelta ahí se veía como un bloque
// pesado); el texto queda en la columna de la página, alineado con lo de
// abajo. El texto encima usa `--brand-fg` (blanco u oscuro según el color,
// brandStyle). El color de los lados va en --bleed
const headerBand =
  "bleed -mx-6 -mt-10 px-6 pb-7 pt-[max(2.5rem,env(safe-area-inset-top))] sm:pb-8";

// La Vitrina y la Portada: página teñida con el color del negocio (globals.css)
const isShowcase = (b: PublicBusiness) => tintedStyle(b.publicStyle);

// Imagen de fondo de la Portada: el logo original (o el recorte en un logo
// subido antes de guardarlo); null en otro estilo o sin logo, y entonces la
// Portada usa el encabezado de la Vitrina sin logo
const coverImage = (b: PublicBusiness) =>
  b.publicStyle === "COVER" ? (b.logoFullUrl ?? b.logoUrl) : null;

// Contenedor de la página con el color del negocio (brandStyle) y su estilo:
// el clásico no cambia nada; la Vitrina (globals.css) tiñe todo el ancho de la
// pantalla y abre con el logo de borde a borde (sin logo, deja arriba el
// espacio de la cámara del teléfono, que en el clásico deja la franja); la
// Portada, con el mismo tono, abre con el logo cubriendo la pantalla y
// `cover` (el encabezado) centrado encima. Sin `cover` (la confirmación de la
// reserva) no hay portada: el comprobante ya lleva el nombre. Crece hasta
// abajo (body es flex) para que el fondo teñido llegue al final aunque la
// página sea corta
function PublicFrame({
  business,
  cover,
  children,
}: {
  business: PublicBusiness;
  cover?: React.ReactNode;
  children: React.ReactNode;
}) {
  const showcase = isShowcase(business);
  const hero =
    business.publicStyle === "SHOWCASE" &&
    (business.logoFullUrl ?? business.logoUrl);
  const coverUrl = cover ? coverImage(business) : null;
  return (
    <div
      style={brandStyle(business.brandColor)}
      data-public-style={showcase ? "showcase" : undefined}
      className={`flex flex-1 flex-col ${showcase && !hero && !coverUrl ? "pt-[env(safe-area-inset-top,0px)]" : ""}`}
    >
      {coverUrl && <CoverHero imageUrl={coverUrl}>{cover}</CoverHero>}
      {hero && (
        // El logo original, con su proporción (un logo subido antes de
        // guardarlo usa el recorte, cuadrado), sin el círculo, entero (nunca
        // recortado), pegado arriba y debajo de la cámara del teléfono, al
        // centro. Tan grande como quepa: todo el ancho de la pantalla y hasta
        // el 75% de su alto (para que se vea que siguen los servicios). Se
        // agranda si hace falta (el original se guarda de hasta 2560 px, así
        // que casi nunca; un logo antiguo de 512 px sí). Un logo apaisado
        // llena el ancho; uno cuadrado o alto llega al 75% del alto y queda
        // con el fondo de la página a los lados (object-contain dentro de la
        // caja de todo el ancho)
        // eslint-disable-next-line @next/next/no-img-element -- el logo ya viene reducido; no usamos el optimizador de Vercel
        <img
          src={hero}
          alt={`Logo de ${business.name}`}
          className="block h-auto max-h-[75vh] w-full object-contain"
        />
      )}
      {children}
    </div>
  );
}

// Portada: el logo original de fondo, cubriendo la pantalla del computador
// (desde lg todo el alto; en el teléfono el 70%, para que se vea que siguen
// los servicios), recortado para llenarla (object-cover, centrado) y oscurecido
// para que el texto blanco se lea sobre cualquier foto. El encabezado va al
// centro, con el espacio de la cámara arriba; abajo, un enlace a los servicios
// (en una pantalla completa no se ve que la página sigue). Crece si el
// encabezado no cabe (pantalla baja, dirección larga)
function CoverHero({
  imageUrl,
  children,
}: {
  imageUrl: string;
  children: React.ReactNode;
}) {
  return (
    <section className="relative isolate flex min-h-[70svh] flex-col overflow-hidden bg-gray-900 px-6 pt-[max(2.5rem,env(safe-area-inset-top))] pb-6 lg:min-h-svh">
      {/* eslint-disable-next-line @next/next/no-img-element -- el logo ya viene reducido; no usamos el optimizador de Vercel */}
      <img
        src={imageUrl}
        alt=""
        className="absolute inset-0 -z-10 h-full w-full object-cover"
      />
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_center,rgb(0_0_0/0.55),rgb(0_0_0/0.35))]"
      />
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center py-6">
        {children}
      </div>
      <a
        href="#reservar"
        className="mx-auto inline-flex min-h-10 items-center gap-1.5 px-3 text-sm font-medium text-white/90 transition hover:text-white"
      >
        Reservar
        <svg
          aria-hidden
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
          className="h-4 w-4 motion-safe:animate-bounce"
        >
          <path d="m5 8 5 5 5-5" />
        </svg>
      </a>
    </section>
  );
}

// Instagram del negocio en el encabezado: "@usuario", abre su perfil en otra
// pestaña (en el teléfono, la app de Instagram si está instalada)
function InstagramLink({
  handle,
  className,
  iconClassName,
}: {
  handle: string;
  className: string;
  iconClassName: string;
}) {
  return (
    <a
      href={instagramUrl(handle)}
      target="_blank"
      rel="noopener noreferrer"
      title="Ver en Instagram"
      className={`${className} min-w-0`}
    >
      <InstagramIcon className={`h-4 w-4 shrink-0 ${iconClassName}`} />
      <span className="min-w-0 break-all">
        <span className="sr-only">Instagram </span>@{handle}
      </span>
    </a>
  );
}

// Encabezado de la Vitrina: sin franja (el color ya está en el fondo; el logo
// lo pone PublicFrame de borde a borde, encima), el nombre grande y angosto,
// como un letrero, y el contacto en píldoras blancas sobre el fondo teñido.
// En la Portada (`onImage`) va centrado sobre la imagen, con el texto blanco
// y el nombre más grande en el computador
function ShowcaseHeader({
  name,
  phone,
  instagram,
  address,
  logoUrl,
  todayHours,
  vocabulary,
  onImage = false,
}: Omit<Parameters<typeof BusinessHeader>[0], "wide"> & {
  onImage?: boolean;
}) {
  const centered = onImage || !!logoUrl;
  const contact =
    // 20 px de radio: píldora con una línea y sin volverse óvalo si la
    // dirección ocupa dos
    "inline-flex min-h-10 max-w-full items-center gap-2 rounded-[1.25rem] bg-white px-4 py-2 text-sm font-medium text-ink shadow-[0_1px_0_var(--color-line)] transition hover:bg-gray-100";
  return (
    // Debajo del logo, el nombre y el contacto van centrados. Sin logo, el
    // nombre parte a la izquierda como el resto de la página
    <header
      className={`${centered ? "text-center" : ""} ${onImage ? "text-white [text-shadow:0_1px_12px_rgb(0_0_0/0.35)]" : ""}`}
    >
      <h1
        className={`text-[2.5rem] leading-[1.02] font-bold tracking-[-0.02em] text-balance break-words [font-stretch:75%] ${onImage ? "sm:text-6xl lg:text-7xl" : ""}`}
      >
        {name}
      </h1>
      {todayHours !== undefined && (
        <p
          className={`mt-2 text-[15px] ${onImage ? "text-white/85 sm:mt-3 sm:text-base" : "text-muted"}`}
        >
          {todayHours ? (
            <>
              {vocabulary.todayOpenFrom}{" "}
              <span className={`time ${onImage ? "text-white" : "text-ink"}`}>
                {todayHours.opensAt}
              </span>{" "}
              a{" "}
              <span className={`time ${onImage ? "text-white" : "text-ink"}`}>
                {todayHours.closesAt}
              </span>
            </>
          ) : (
            vocabulary.todayClosed
          )}
        </p>
      )}
      {(phone || instagram || address) && (
        <div
          className={`mt-4 flex flex-wrap gap-2 [text-shadow:none] ${centered ? "justify-center" : ""} ${onImage ? "sm:mt-6" : ""}`}
        >
          {phone && <PhoneLink phone={phone} className={contact} />}
          {instagram && (
            <InstagramLink
              handle={instagram}
              className={contact}
              iconClassName="text-brand-ring"
            />
          )}
          {address && (
            <a
              href={mapsUrl(address)}
              target="_blank"
              rel="noopener noreferrer"
              title="Ver en Google Maps"
              className={`${contact} min-w-0`}
            >
              <MapPinIcon className="h-4 w-4 shrink-0 text-brand-ring" />
              <span className="min-w-0 break-words">{address}</span>
            </a>
          )}
        </div>
      )}
    </header>
  );
}

function BusinessHeader({
  name,
  phone,
  instagram,
  address,
  logoUrl,
  todayHours,
  vocabulary,
  wide = false,
}: {
  name: string;
  // Textos según el rubro (la línea del horario de hoy)
  vocabulary: Vocabulary;
  phone?: string | null;
  instagram?: string | null;
  address?: string | null;
  logoUrl?: string | null;
  // Sin pasarlo no se muestra la línea del horario (negocio que no recibe reservas)
  todayHours?: PublicBusiness["todayHours"];
  // Desde lg el texto va del ancho de la grilla de servicios (la pone
  // WIDE_SECTION): el nombre a la izquierda y el contacto a la derecha, en
  // una fila, para no dejar la franja con un hueco a la derecha
  wide?: boolean;
}) {
  // Contacto: enlaces de texto sobre la franja, no botones, para no competir
  // con los pasos de la reserva (40 px de alto igual, para tocarlos fácil)
  const contact =
    "inline-flex min-h-10 max-w-full items-center gap-2 text-sm font-medium underline decoration-current/30 underline-offset-4 transition hover:decoration-current";
  return (
    <header
      className={`${headerBand} bg-brand text-brand-fg [--bleed:var(--brand,#4f39f6)] ${
        // el texto de borde a borde de la grilla (sin el relleno de la columna)
        wide ? "lg:mx-0 lg:flex lg:items-center lg:justify-between lg:gap-8 lg:px-0" : ""
      }`}
    >
      <div
        className={`flex min-w-0 items-center gap-4 ${
          // el nombre en una línea mientras quepa; el contacto se acomoda en
          // lo que queda (si no cabe en una fila, sigue debajo)
          wide ? "lg:max-w-[60%] lg:shrink-0" : ""
        }`}
      >
        {/* Circular, como la foto de perfil de Instagram, para que el negocio
            use la misma imagen: recortada al círculo (object-cover). Sin logo
            no hay nada en su lugar: el nombre queda solo */}
        {logoUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- el logo ya viene reducido; no usamos el optimizador de Vercel
          <img
            src={logoUrl}
            alt={`Logo de ${name}`}
            className="h-16 w-16 shrink-0 rounded-full bg-white object-cover ring-1 ring-black/10"
          />
        )}
        <div className="min-w-0">
          <h1
            className={`text-[1.75rem] leading-tight font-semibold tracking-tight text-balance ${wide ? "lg:text-[2.25rem]" : ""}`}
          >
            {name}
          </h1>
          {todayHours !== undefined && (
            <p className="mt-1 text-[15px] text-brand-fg/80">
              {todayHours ? (
                <>
                  {vocabulary.todayOpenFrom}{" "}
                  <span className="time text-brand-fg">
                    {todayHours.opensAt}
                  </span>{" "}
                  a{" "}
                  <span className="time text-brand-fg">
                    {todayHours.closesAt}
                  </span>
                </>
              ) : (
                vocabulary.todayClosed
              )}
            </p>
          )}
        </div>
      </div>
      {(phone || instagram || address) && (
        <div
          className={`mt-4 flex flex-wrap gap-x-5 ${
            // a la derecha, en una fila (si no cabe, sigue debajo) alineada
            // al borde
            wide ? "lg:mt-0 lg:justify-end" : ""
          }`}
        >
          {phone && <PhoneLink phone={phone} className={contact} />}
          {instagram && (
            <InstagramLink
              handle={instagram}
              className={contact}
              iconClassName="opacity-80"
            />
          )}
          {address && (
            <a
              href={mapsUrl(address)}
              target="_blank"
              rel="noopener noreferrer"
              title="Ver en Google Maps"
              className={`${contact} min-w-0`}
            >
              <MapPinIcon className="h-4 w-4 shrink-0 opacity-80" />
              <span className="min-w-0 break-words">{address}</span>
            </a>
          )}
        </div>
      )}
    </header>
  );
}

// Bajo el corte del comprobante: el enlace para ver o cancelar la reserva o el
// pedido, abrirlo y copiarlo
function SaveLink({
  href,
  text,
  open,
}: {
  href: string;
  text: string;
  open: string;
}) {
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}${href}`;
  return (
    <>
      <p className="text-sm font-medium text-gray-800">{text}</p>
      <p className="mt-1 break-all text-xs text-gray-500">{link}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link
          href={href}
          className="inline-flex min-h-10 items-center rounded-control bg-brand px-3 text-sm font-medium text-brand-fg hover:bg-brand-hover"
        >
          {open}
        </Link>
        <button
          type="button"
          onClick={() =>
            navigator.clipboard
              .writeText(link)
              .then(() => setCopied(true))
              .catch(() => {})
          }
          className="inline-flex min-h-10 items-center rounded-control border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          {copied ? "Copiado" : "Copiar enlace"}
        </button>
      </div>
    </>
  );
}

function SectionTitle({
  id,
  children,
  aside,
}: {
  id?: string;
  children: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <div className="mb-3 mt-8 flex items-baseline justify-between gap-3">
      <h2 id={id} className="scroll-mt-6 text-base font-semibold text-gray-900">
        {children}
      </h2>
      {aside && <p className="text-right text-xs text-gray-500">{aside}</p>}
    </div>
  );
}

export default function PublicPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = use(params);
  const [business, setBusiness] = useState<PublicBusiness | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [memberId, setMemberId] = useState("");
  // servicios elegidos, en el orden en que se marcaron (es el orden en que se hacen)
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  // productos elegidos con su cantidad, en el orden en que se sumaron
  // (docs/plan-productos.md, 2e)
  const [productLines, setProductLines] = useState<
    { productId: string; quantity: number }[]
  >([]);
  const [date, setDate] = useState(todayISO());
  const [startsAt, setStartsAt] = useState("");
  // Cuándo eligió la hora: si ya está dentro del plazo para cancelar, el
  // formulario lo dice (la regla de pureza no permite Date.now() en el render)
  const [pickedAt, setPickedAt] = useState(0);
  const [form, setForm] = useState({ name: "", email: "", phone: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState<BookingResult | null>(null);
  // Pedido de solo productos (docs/plan-productos.md, 3e): "Hacer pedido" en
  // la barra abre el formulario; sin hora ni profesional
  const [ordering, setOrdering] = useState(false);
  const [notes, setNotes] = useState("");
  const [orderDone, setOrderDone] = useState<OrderResult | null>(null);
  // Detalle de lo elegido desplegado en la barra de abajo
  const [detailsOpen, setDetailsOpen] = useState(false);
  // Al tocar una hora, "Tus datos" aparece debajo de la grilla, a veces fuera
  // de la pantalla: se baja hasta ahí una vez que se dibuja
  const scrollToDetails = useRef(false);
  useEffect(() => {
    if (!startsAt || !scrollToDetails.current) return;
    scrollToDetails.current = false;
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    document.getElementById("tus-datos")?.scrollIntoView({
      behavior: reduce ? "auto" : "smooth",
      block: "start",
    });
  }, [startsAt]);

  // Igual al abrir el formulario del pedido
  const scrollToOrder = useRef(false);
  useEffect(() => {
    if (!ordering || !scrollToOrder.current) return;
    scrollToOrder.current = false;
    const reduce = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    document.getElementById("tu-pedido")?.scrollIntoView({
      behavior: reduce ? "auto" : "smooth",
      block: "start",
    });
  }, [ordering]);

  // Escape lo cierra esté donde esté el foco (al quitar un servicio, su botón
  // desaparece y el foco queda en la página)
  useEffect(() => {
    if (!detailsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDetailsOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [detailsOpen]);

  // Al volver con "atrás" desde Mercado Pago el navegador puede restaurar la
  // página tal como quedó, con el botón en "Abriendo Mercado Pago...": se
  // puede reservar de nuevo (el backend suelta la reserva sin pagar anterior)
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setLoading(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  useEffect(() => {
    api<PublicBusiness>(`/public/${slug}`)
      .then((b) => {
        setBusiness(b);
        // El hoy del negocio: de madrugada puede ser el día anterior
        if (b.today) setDate(b.today);
      })
      .catch(() => setNotFound(true));
  }, [slug]);

  const {
    slots,
    loading: slotsLoading,
    reload,
  } = useSlots({
    slug,
    serviceIds,
    date,
    memberId,
    // Horas nuevas: se olvida la hora elegida; si fallaron, se muestra por qué
    onResult: (err) => {
      if (err) return setError(err);
      setStartsAt("");
      setError("");
    },
  });

  // Recarga las horas tras un error al reservar (ej. alguien tomó la hora)
  async function reloadSlots() {
    try {
      await reload();
      setStartsAt("");
    } catch {
      // el error de la reserva es el que importa mostrar
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    // Si se cobra, el botón sigue en "Abriendo Mercado Pago..." hasta salir
    let leaving = false;
    try {
      const result = await api<BookingResult>(`/public/${slug}/bookings`, {
        method: "POST",
        body: JSON.stringify({
          serviceIds,
          // solo si hay: así la reserva de siempre no cambia
          ...(productLines.length > 0 && { products: productLines }),
          startsAt,
          ...(memberId && { memberId }),
          name: form.name,
          email: form.email,
          ...(form.phone && { phone: form.phone }),
        }),
      });
      // Por pagar: a la página de pago de Mercado Pago, que vuelve a /pago
      if (result.payment?.checkoutUrl && business) {
        savePaymentReturn({
          token: result.manageToken,
          slug,
          brandColor: business.brandColor,
          showcase: isShowcase(business),
        });
        leaving = true;
        window.location.assign(result.payment.checkoutUrl);
        return;
      }
      setDone(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Error inesperado";
      await reloadSlots();
      setError(message);
    } finally {
      if (!leaving) setLoading(false);
    }
  }

  // Un pedido de solo productos. Si el negocio cobra los pedidos
  // (deposit.orders), queda por pagar y sigue en Mercado Pago, que vuelve a
  // /pago; si no, se paga al retirar
  async function submitOrder(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    let leaving = false;
    try {
      const result = await api<OrderResult>(`/public/${slug}/orders`, {
        method: "POST",
        body: JSON.stringify({
          products: productLines,
          name: form.name,
          email: form.email,
          ...(form.phone && { phone: form.phone }),
          ...(notes.trim() && { notes: notes.trim() }),
        }),
      });
      if (result.payment?.checkoutUrl && business) {
        savePaymentReturn({
          kind: "order",
          token: result.manageToken,
          slug,
          brandColor: business.brandColor,
          showcase: isShowcase(business),
        });
        leaving = true;
        window.location.assign(result.payment.checkoutUrl);
        return;
      }
      setOrderDone(result);
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
    } finally {
      if (!leaving) setLoading(false);
    }
  }

  if (notFound)
    return (
      <main className="mx-auto w-full max-w-md px-6 py-16 text-center">
        <h1 className="text-xl font-semibold tracking-tight">
          No encontramos este negocio
        </h1>
        <p className="mt-2 text-gray-600">
          Revisa que el enlace esté bien escrito o pídeselo de nuevo al negocio.
        </p>
      </main>
    );

  if (!business)
    return (
      <main
        className="mx-auto w-full max-w-md px-6 py-10"
        aria-busy="true"
        aria-label="Cargando"
      >
        {/* La misma franja del encabezado, en gris mientras carga */}
        <div
          className={`${headerBand} animate-pulse bg-gray-200 [--bleed:var(--color-gray-200)]`}
        >
          <div className="flex items-center gap-4">
            <div className="h-16 w-16 rounded-card bg-gray-300/70" />
            <div className="flex flex-col gap-2">
              <div className="h-7 w-44 rounded bg-gray-300/70" />
              <div className="h-4 w-36 rounded bg-gray-300/70" />
            </div>
          </div>
        </div>
        <div className="mt-10 flex animate-pulse flex-col gap-2">
          <div className="h-16 rounded-card bg-gray-200/70" />
          <div className="h-16 rounded-card bg-gray-200/70" />
        </div>
      </main>
    );

  const v = vocabularyFor(business.kind);
  // Portada con imagen: el encabezado va sobre ella (PublicFrame), no en <main>
  const cover = !!coverImage(business);

  if (!business.acceptsBookings) {
    const props = {
      name: business.name,
      phone: business.phone,
      instagram: business.instagram,
      address: business.address,
      logoUrl: business.logoUrl,
      vocabulary: v,
    };
    const header = isShowcase(business) ? (
      <ShowcaseHeader {...props} onImage={cover} />
    ) : (
      <BusinessHeader {...props} />
    );
    return (
      <PublicFrame business={business} cover={cover && header}>
        <main id="reservar" className="mx-auto w-full max-w-md px-6 py-10">
          {!cover && header}
          <p className={`${cover ? "" : "mt-6"} text-gray-600`}>
            Este negocio todavía no recibe reservas online. Vuelve a intentarlo
            pronto.
          </p>
        </main>
      </PublicFrame>
    );
  }

  const tz = business.timezone;
  const fmt = (iso: string) => formatTime(iso, tz);
  const selected = serviceIds
    .map((id) => business.services.find((s) => s.id === id))
    .filter((s) => s !== undefined);
  // Un mismo profesional hace todos los servicios elegidos
  const eligible = business.members.filter((m) =>
    serviceIds.every((id) => m.services.some((s) => s.serviceId === id)),
  );
  const noOneDoesAll = selected.length > 1 && eligible.length === 0;
  const totalMin = selected.reduce((sum, s) => sum + s.durationMin, 0);
  const totalPrice = selected.every((s) => s.price !== null)
    ? selected.reduce((sum, s) => sum + (s.price ?? 0), 0)
    : null;
  // Los productos activos del negocio, para sumarlos a la reserva
  // (docs/plan-productos.md, 2e). Un backend anterior no los manda
  const products = business.products ?? [];
  const chosenProducts = productLines.flatMap((line) => {
    const product = products.find((p) => p.id === line.productId);
    return product ? [{ ...product, quantity: line.quantity }] : [];
  });
  const quantities = Object.fromEntries(
    chosenProducts.map((p) => [p.id, p.quantity]),
  );
  const productsTotal = chosenProducts.reduce(
    (sum, p) => sum + p.price * p.quantity,
    0,
  );
  // Lo elegido, servicios y productos: "Corte + Pelota × 2"
  const chosenNames = [
    ...selected.map((s) => s.name),
    ...chosenProducts.map(productLine),
  ].join(" + ");
  // La segunda línea de la barra de abajo y del resumen del formulario: la
  // duración de los servicios y el total con los productos (sin total si un
  // servicio no tiene precio)
  const summary = [
    selected.length === 1
      ? publicDuration(selected[0])
      : `${selected.length} ${v.servicesInRow} · ${formatTotal(totalMin)}`,
    totalPrice !== null && formatPrice(totalPrice + productsTotal),
  ]
    .filter(Boolean)
    .join(" · ");

  const member = eligible.find((m) => m.id === memberId);
  // Lo que se paga al reservar, con la misma regla con que se cobra
  // (depositFor, con los productos por su cantidad: bookingAmounts); null si
  // se paga todo en el local
  const deposit =
    business.deposit &&
    depositFor(
      bookingAmounts(
        selected.map((s) => s.price),
        chosenProducts,
      ),
      business.deposit.percent,
    );
  const charge = deposit && deposit.amount > 0 ? deposit : null;
  const atBusiness = charge ? charge.total - charge.amount : 0;
  // El porcentaje daba menos que el pago mínimo de Mercado Pago y subió a él
  const atMinimum =
    !!charge &&
    !!business.deposit &&
    Math.round((charge.total * business.deposit.percent) / 100) < MIN_CHARGE;
  const unpriced = selected.some((s) => s.price === null);
  const policy = business.deposit?.policy.trim();
  // Lo mismo para un pedido de solo productos, si el negocio cobra también
  // los pedidos (deposit.orders, docs/plan-cobro-pedidos.md): todos tienen
  // precio, así que el total siempre se sabe
  const orderDeposit =
    business.deposit?.orders &&
    depositFor(bookingAmounts([], chosenProducts), business.deposit.percent);
  const orderCharge =
    orderDeposit && orderDeposit.amount > 0 ? orderDeposit : null;
  const orderAtPickup = orderCharge
    ? orderCharge.total - orderCharge.amount
    : 0;
  const orderAtMinimum =
    !!orderCharge &&
    !!business.deposit &&
    Math.round((orderCharge.total * business.deposit.percent) / 100) <
      MIN_CHARGE;

  // Cambia la cantidad de un producto (0 lo quita). Uno nuevo va al final, si
  // no se llegó al máximo de productos distintos. No cambia la hora: los
  // productos no ocupan la agenda
  function setQuantity(id: string, quantity: number) {
    const n = Math.min(Math.max(quantity, 0), MAX_PRODUCT_QUANTITY);
    setProductLines((lines) =>
      n === 0
        ? lines.filter((l) => l.productId !== id)
        : lines.some((l) => l.productId === id)
          ? lines.map((l) => (l.productId === id ? { ...l, quantity: n } : l))
          : lines.length < MAX_PRODUCT_LINES
            ? [...lines, { productId: id, quantity: n }]
            : lines,
    );
    // sin productos no hay pedido: "Hacer pedido" vuelve a abrir el formulario
    if (n === 0 && productLines.every((l) => l.productId === id)) {
      setOrdering(false);
    }
  }

  function toggleService(id: string) {
    setServiceIds((ids) =>
      ids.includes(id)
        ? ids.filter((x) => x !== id)
        : ids.length < MAX_SERVICES
          ? [...ids, id]
          : ids,
    );
    setMemberId("");
    setStartsAt("");
    // con un servicio ya es una reserva: el formulario del pedido se cierra
    setOrdering(false);
  }

  // Dónde: la dirección con su enlace a Google Maps, en los dos comprobantes
  const whereRow = business.address
    ? [
        {
          label: "Dónde",
          value: (
            <a
              href={mapsUrl(business.address)}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-gray-300 underline-offset-4 hover:decoration-current"
            >
              {business.address}
            </a>
          ),
        },
      ]
    : [];

  if (orderDone)
    return (
      <PublicFrame business={business}>
        <main className="mx-auto w-full max-w-md px-6 py-10">
          <BookingReceipt
            state="confirmed"
            title="Pedido recibido"
            note="Te avisaremos por correo cuando esté listo para retirar."
            businessName={business.name}
            rows={[
              // con los precios de cuando se pidió (los trae la respuesta)
              ...productRows(orderDone.products, orderDone.total),
              { label: "Se paga", value: "Al retirar" },
              ...whereRow,
            ]}
          >
            <SaveLink
              href={`/pedido/${orderDone.manageToken}`}
              text="Guarda este enlace para ver o cancelar tu pedido"
              open="Abrir mi pedido"
            />
          </BookingReceipt>
        </main>
      </PublicFrame>
    );

  if (done) {

    return (
      <PublicFrame business={business}>
        <main className="mx-auto w-full max-w-md px-6 py-10">
          <BookingReceipt
            state="confirmed"
            title="¡Reserva confirmada!"
            date={capitalize(longDate(done.startsAt, tz))}
            time={fmt(done.startsAt)}
            businessName={business.name}
            rows={[
              {
                label: v.serviceLabel[selected.length > 1 ? 1 : 0],
                value: selected.map((s) => s.name).join(" + "),
              },
              // con los precios de cuando se reservó (los trae la respuesta)
              ...productRows(
                done.products,
                totalPrice === null
                  ? null
                  : totalPrice +
                      (done.products ?? []).reduce(
                        (sum, p) => sum + p.unitPrice * p.quantity,
                        0,
                      ),
              ),
              ...(member ? [{ label: "Con", value: member.displayName }] : []),
              ...whereRow,
            ]}
          >
            <SaveLink
              href={`/reserva/${done.manageToken}`}
              text="Guarda este enlace para ver o cancelar tu reserva"
              open="Abrir mi reserva"
            />
          </BookingReceipt>
        </main>
      </PublicFrame>
    );
  }

  // Solo productos: un pedido para retirar, sin hora (docs/plan-productos.md,
  // 3e). En canchas no (productOrders): van con un arriendo y la barra dice
  // que falta uno
  const orderOnly =
    kindFeatures(business.kind).productOrders &&
    selected.length === 0 &&
    chosenProducts.length > 0;
  const showOrderForm = orderOnly && ordering;
  // La barra de abajo acompaña mientras se elige; con la hora elegida, o con
  // el formulario del pedido abierto, se oculta para no tapar el formulario
  // (que ya muestra el resumen)
  const showBar =
    (selected.length > 0 || chosenProducts.length > 0) &&
    !startsAt &&
    !showOrderForm;
  // Lo que se hace con lo elegido, en la barra y su detalle
  const barTitle = orderOnly
    ? "Lo que estás pidiendo"
    : "Lo que estás reservando";
  // Si alguno tiene foto, el detalle de la barra muestra miniaturas (como la lista)
  const withThumbs = [...business.services, ...products].some(
    (s) => s.imageUrl,
  );
  // Columnas de categorías en una pantalla grande (0: sin grilla)
  const columns = serviceColumns(business.services, products);
  // con grilla, el encabezado va de su ancho (salvo la Vitrina con logo, centrada)
  const wideHeader =
    columns > 0 && !(isShowcase(business) && business.logoUrl);
  const header = isShowcase(business) ? (
    <ShowcaseHeader
      name={business.name}
      phone={business.phone}
      instagram={business.instagram}
      address={business.address}
      logoUrl={business.logoUrl}
      todayHours={business.todayHours}
      vocabulary={v}
      onImage={cover}
    />
  ) : (
    <BusinessHeader
      name={business.name}
      phone={business.phone}
      instagram={business.instagram}
      address={business.address}
      logoUrl={business.logoUrl}
      todayHours={business.todayHours}
      vocabulary={v}
      wide={wideHeader}
    />
  );

  return (
    // El color de marca del negocio reemplaza al índigo en lo elegido y en
    // los botones principales (clases `bg-brand`, `text-brand-fg`...)
    <PublicFrame business={business} cover={cover && header}>
      <main
        id="reservar"
        className={`mx-auto w-full max-w-md px-6 py-10 ${showBar ? "pb-[calc(8rem+var(--safe-bottom-max))]" : ""}`}
      >
        {/* En una pantalla grande con la sección de servicios ancha, el encabezado
          toma su ancho: la franja del clásico va de un borde de la grilla al
          otro y, en la Vitrina sin logo, el nombre parte en su borde izquierdo
          (con logo va centrado) */}
        {!cover && (
          <div
            style={{ "--cols": columns } as React.CSSProperties}
            className={wideHeader ? WIDE_SECTION : undefined}
          >
            {header}
          </div>
        )}

        {/* Negocio de demostración: el backend no guarda la reserva y responde
          con un mensaje que se muestra al confirmar */}
        {business.demo && (
          <p className="mt-6 rounded-card border border-line bg-white p-4 text-sm text-muted">
            <strong className="font-semibold text-ink">
              Negocio de demostración.
            </strong>{" "}
            Puedes probar la reserva completa, pero no se guarda. ¿Quieres ver
            el otro lado?{" "}
            <Link
              href="/login"
              className="font-medium text-accent underline hover:no-underline"
            >
              Ver el panel del negocio
            </Link>
          </p>
        )}

        <ServicePicker
          services={business.services}
          products={products}
          selectedIds={serviceIds}
          onToggle={toggleService}
          quantities={quantities}
          onQuantity={setQuantity}
          productLinesFull={productLines.length >= MAX_PRODUCT_LINES}
          productsNote={v.productsPublicNote}
          maxReached={serviceIds.length >= MAX_SERVICES}
          // en canchas, tocar la tarjeta del arriendo lo elige
          cardSelects={kindFeatures(business.kind).cardSelects}
          emptyText={v.noServicesAvailable}
          serviceNoun={v.serviceNoun}
          // El aviso del máximo va a la derecha del título o, en un celular
          // muy angosto donde no caben los dos, encima de él (sin alto propio:
          // al aparecer no corre la lista bajo el dedo). Sin servicios no hay
          // nada que elegir: el título queda para los lectores de pantalla
          title={
            <div className="relative mt-8 mb-3">
              {business.services.length > 0 ? (
                <h2 className="text-base font-semibold text-gray-900">
                  {v.chooseService}
                </h2>
              ) : (
                <h2 className="sr-only">{v.services}</h2>
              )}
              {serviceIds.length >= MAX_SERVICES && (
                <p className="absolute right-0 bottom-full text-xs min-[23rem]:bottom-1 text-gray-500">
                  Máximo {MAX_SERVICES} por reserva
                </p>
              )}
            </div>
          }
        />

        {showBar && detailsOpen && (
          // desplegado, tocar fuera del detalle lo cierra
          <div
            aria-hidden
            onClick={() => setDetailsOpen(false)}
            className="fixed inset-0 z-10 bg-black/20"
          />
        )}
        {showBar && (
          // data-fixed-bottom: centerInView descuenta lo que tapa esta barra
          <div
            data-fixed-bottom
            className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom,0px)-var(--safe-bottom-max))] z-20 border-t border-gray-200 bg-white/95 pb-[var(--safe-bottom-max)] backdrop-blur"
          >
            <div className="mx-auto w-full max-w-md px-6 py-3">
              {detailsOpen && (
                <div
                  id="booking-details"
                  // con muchos servicios se desplaza adentro: la barra no tapa
                  // toda la pantalla
                  className="mb-3 max-h-[min(55vh,26rem)] overflow-y-auto border-b border-gray-200 pb-3"
                >
                  <p className="text-sm font-semibold text-gray-900">
                    {barTitle}
                  </p>
                  <ul className="mt-2 flex flex-col gap-3">
                    {selected.map((s) => (
                      <li key={s.id} className="flex items-start gap-3">
                        {withThumbs && (
                          <ServiceThumb
                            src={s.imageUrl}
                            blank
                            className="h-10 w-10"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-gray-900">
                            {s.name}
                          </p>
                          <p className="text-sm text-gray-500">
                            {[
                              publicDuration(s),
                              s.price !== null &&
                                `$${s.price.toLocaleString("es-CL")}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                          {s.description && (
                            // la completa está en el detalle de la lista
                            <p className="mt-0.5 line-clamp-2 text-sm text-gray-600">
                              {s.description}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          aria-label={`Quitar ${s.name}`}
                          onClick={() => {
                            if (
                              selected.length + chosenProducts.length ===
                              1
                            )
                              setDetailsOpen(false);
                            toggleService(s.id);
                          }}
                          className="h-10 shrink-0 rounded-control border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50"
                        >
                          Quitar
                        </button>
                      </li>
                    ))}
                    {chosenProducts.map((p) => (
                      <li key={p.id} className="flex items-start gap-3">
                        {withThumbs && (
                          <ServiceThumb
                            src={p.imageUrl}
                            blank
                            className="h-10 w-10"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-gray-900">
                            {productLine(p)}
                          </p>
                          <p className="text-sm tabular-nums text-gray-500">
                            {p.quantity > 1
                              ? `${p.quantity} × ${formatPrice(p.price)} = ${formatPrice(p.quantity * p.price)}`
                              : formatPrice(p.price)}
                          </p>
                        </div>
                        <button
                          type="button"
                          aria-label={`Quitar ${p.name}`}
                          onClick={() => {
                            if (
                              selected.length + chosenProducts.length ===
                              1
                            )
                              setDetailsOpen(false);
                            setQuantity(p.id, 0);
                          }}
                          className="h-10 shrink-0 rounded-control border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50"
                        >
                          Quitar
                        </button>
                      </li>
                    ))}
                  </ul>
                  {selected.length > 1 && (
                    <p className="mt-3 text-sm text-gray-600">
                      {v.sameMemberNote}
                    </p>
                  )}
                  {member && (
                    <p className="mt-1 text-sm text-gray-600">
                      Con {member.displayName}
                    </p>
                  )}
                </div>
              )}
              <div className="flex items-center justify-between gap-3">
                {/* tocar lo elegido despliega su detalle (y lo vuelve a cerrar) */}
                <button
                  type="button"
                  aria-expanded={detailsOpen}
                  aria-controls="booking-details"
                  // nombre propio: si empezara con el del servicio se confundiría
                  // con su fila de la lista
                  aria-label={`${barTitle}: ${chosenNames}`}
                  onClick={() => setDetailsOpen(!detailsOpen)}
                  className="-m-1 flex min-w-0 flex-1 items-center gap-2 rounded-control p-1 text-left transition hover:bg-gray-50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-gray-900">
                      {chosenNames}
                    </span>
                    {orderOnly ? (
                      // el total; "Hacer pedido" ya dice qué sigue
                      <span className="block text-sm tabular-nums text-gray-600">
                        {formatPrice(productsTotal)}
                      </span>
                    ) : selected.length === 0 ? (
                      // solo productos en canchas: sin un arriendo no hay
                      // reserva (productOrders)
                      <span className="block text-sm text-amber-800">
                        {v.productsNeedService}
                      </span>
                    ) : noOneDoesAll ? (
                      <span className="block text-sm text-amber-800">
                        {v.noMemberForServices}
                      </span>
                    ) : (
                      <span className="block text-sm text-gray-600">
                        {summary}
                      </span>
                    )}
                  </span>
                  <svg
                    aria-hidden
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    // hacia arriba: el detalle se despliega sobre la barra
                    className={`h-5 w-5 shrink-0 text-gray-400 transition-transform ${detailsOpen ? "" : "rotate-180"}`}
                  >
                    <path
                      fillRule="evenodd"
                      d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.17l3.71-3.94a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
                      clipRule="evenodd"
                    />
                  </svg>
                </button>
                {orderOnly && (
                  <button
                    type="button"
                    onClick={() => {
                      setDetailsOpen(false);
                      scrollToOrder.current = true;
                      setOrdering(true);
                    }}
                    className="inline-flex min-h-10 shrink-0 items-center rounded-control bg-brand px-3 text-sm font-medium text-brand-fg hover:bg-brand-hover"
                  >
                    Hacer pedido
                  </button>
                )}
                {selected.length > 0 && !noOneDoesAll && (
                  <a
                    href="#dia-y-hora"
                    onClick={() => setDetailsOpen(false)}
                    className="inline-flex min-h-10 shrink-0 items-center rounded-control bg-brand px-3 text-sm font-medium text-brand-fg hover:bg-brand-hover"
                  >
                    Ver horas
                  </a>
                )}
              </div>
            </div>
          </div>
        )}

        {selected.length > 0 && !noOneDoesAll && (
          <>
            {eligible.length > 1 && (
              <>
                <SectionTitle>{v.member}</SectionTitle>
                <MemberPicker
                  members={eligible}
                  value={memberId}
                  onChange={(id) => {
                    setMemberId(id);
                    setStartsAt("");
                  }}
                />
              </>
            )}

            <SectionTitle id="dia-y-hora">Día y hora</SectionTitle>
            {selected.some(hasLongerTotal) && (
              <p className="mb-3 text-sm text-gray-600">
                Elige la hora en que llegarás al local.
              </p>
            )}
            <DayStrip
              value={date}
              onChange={setDate}
              closedDays={business.closedDays}
              today={business.today}
            />
            <p className="mb-3 mt-4 text-sm font-medium text-gray-700">
              {capitalize(longDate(`${date}T12:00:00`, tz))}
            </p>

            <SlotGrid
              slots={slots}
              loading={slotsLoading}
              date={date}
              timeZone={tz}
              value={startsAt}
              onChange={(s) => {
                scrollToDetails.current = true;
                setStartsAt(s);
                setPickedAt(Date.now());
              }}
              hideEmpty={!!error}
            />
          </>
        )}

        {startsAt && (
          <form onSubmit={submit}>
            <SectionTitle id="tus-datos">Tus datos</SectionTitle>
            <div className="mb-4 rounded-card border border-brand/20 bg-brand/5 p-3 text-sm">
              <p className="font-medium text-gray-900">{chosenNames}</p>
              <p className="mt-0.5 text-gray-700">
                {capitalize(longDate(startsAt, tz))}, a las {fmt(startsAt)}
                {member && ` · con ${member.displayName}`}
              </p>
              <p className="mt-0.5 text-gray-600">{summary}</p>
              {charge && (
                // Cuánto se paga y dónde, tras un corte como el del comprobante
                <dl className="mt-3 flex flex-col gap-1 border-t border-dashed border-brand/30 pt-3">
                  <div className="flex items-baseline justify-between gap-3">
                    <dt className="text-gray-700">Ahora, con Mercado Pago</dt>
                    <dd className="font-semibold tabular-nums text-gray-900">
                      {formatPrice(charge.amount)}
                    </dd>
                  </div>
                  {atBusiness > 0 && (
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-gray-700">En el local</dt>
                      <dd className="tabular-nums text-gray-700">
                        {formatPrice(atBusiness)}
                      </dd>
                    </div>
                  )}
                  {atMinimum && (
                    <p className="text-gray-600">
                      Es el pago mínimo de Mercado Pago.
                    </p>
                  )}
                  {unpriced && (
                    <p className="text-gray-600">{v.unpricedServicesNote}</p>
                  )}
                </dl>
              )}
            </div>
            <div className="flex flex-col gap-3">
              <Field label="Nombre">
                <Input
                  autoComplete="name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                />
              </Field>
              <Field label="Correo" hint="Te enviaremos la confirmación">
                <Input
                  type="email"
                  autoComplete="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  required
                />
              </Field>
              <Field label="Teléfono (opcional)">
                <Input
                  type="tel"
                  autoComplete="tel"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
              </Field>
              {charge && policy && (
                <div className="mt-1 text-sm">
                  <p className="font-medium text-gray-900">
                    Política de devolución
                  </p>
                  <p className="mt-0.5 whitespace-pre-line break-words text-gray-600">
                    {policy}
                  </p>
                </div>
              )}
              <CancelNotice
                minutes={business.cancelNoticeMinutes}
                startsAt={startsAt}
                pickedAt={pickedAt}
                businessName={business.name}
              />
              {error && <p className="text-sm text-red-600">{error}</p>}
              <Button
                disabled={loading}
                className="mt-1 h-11 w-full bg-brand text-brand-fg hover:bg-brand-hover"
              >
                {charge
                  ? loading
                    ? "Abriendo Mercado Pago..."
                    : `Pagar ${formatPrice(charge.amount)} y reservar`
                  : loading
                    ? "Reservando..."
                    : "Confirmar reserva"}
              </Button>
              {charge && (
                <p className="text-sm text-gray-600">
                  Tienes {PAY_WINDOW_MIN} minutos para pagar en Mercado Pago.
                  Mientras, la hora queda guardada para ti.
                </p>
              )}
              <p className="text-xs text-gray-500">
                Al reservar aceptas que {business.name} use tus datos para
                gestionar tu reserva. Más información en la{" "}
                {/* Aparte, para no perder la reserva a medio llenar */}
                <Link href="/privacidad" target="_blank" className="underline">
                  política de privacidad
                </Link>
                .
              </p>
            </div>
          </form>
        )}
        {showOrderForm && (
          <form onSubmit={submitOrder}>
            <SectionTitle id="tu-pedido">Tu pedido</SectionTitle>
            {/* Lo pedido con su precio y, tras el corte, lo que se paga y
              cuándo: sin hora, se retira cuando esté listo */}
            <div className="mb-4 rounded-card border border-brand/20 bg-brand/5 p-3 text-sm">
              <dl className="flex flex-col gap-1">
                {chosenProducts.map((p) => (
                  <div
                    key={p.id}
                    className="flex items-baseline justify-between gap-3"
                  >
                    <dt className="min-w-0 wrap-anywhere text-gray-900">
                      {productLine(p)}
                    </dt>
                    <dd className="shrink-0 tabular-nums text-gray-700">
                      {formatPrice(p.price * p.quantity)}
                    </dd>
                  </div>
                ))}
                {orderCharge ? (
                  // Cuánto se paga ahora y al retirar, tras el corte
                  <>
                    <div className="mt-1 flex items-baseline justify-between gap-3">
                      <dt className="text-gray-700">Total</dt>
                      <dd className="shrink-0 tabular-nums text-gray-700">
                        {formatPrice(orderCharge.total)}
                      </dd>
                    </div>
                    <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-dashed border-brand/30 pt-3">
                      <dt className="text-gray-700">Ahora, con Mercado Pago</dt>
                      <dd className="shrink-0 font-semibold tabular-nums text-gray-900">
                        {formatPrice(orderCharge.amount)}
                      </dd>
                    </div>
                    {orderAtPickup > 0 && (
                      <div className="flex items-baseline justify-between gap-3">
                        <dt className="text-gray-700">Al retirar</dt>
                        <dd className="shrink-0 tabular-nums text-gray-700">
                          {formatPrice(orderAtPickup)}
                        </dd>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-dashed border-brand/30 pt-3">
                    <dt className="text-gray-700">Total, al retirar</dt>
                    <dd className="shrink-0 font-semibold tabular-nums text-gray-900">
                      {formatPrice(productsTotal)}
                    </dd>
                  </div>
                )}
              </dl>
              {orderAtMinimum && (
                <p className="mt-1 text-gray-600">
                  Es el pago mínimo de Mercado Pago.
                </p>
              )}
              <p className="mt-2 text-gray-600">
                {orderCharge
                  ? "Te avisaremos por correo cuando esté listo para retirar."
                  : "Lo pagas en el local cuando lo retires. Te avisaremos por correo cuando esté listo."}
              </p>
            </div>
            <div className="flex flex-col gap-3">
              <Field label="Nombre">
                <Input
                  autoComplete="name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  required
                />
              </Field>
              <Field label="Correo" hint="Te avisaremos cuando esté listo">
                <Input
                  type="email"
                  autoComplete="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  required
                />
              </Field>
              <Field label="Teléfono (opcional)">
                <Input
                  type="tel"
                  autoComplete="tel"
                  value={form.phone}
                  onChange={(e) => setForm({ ...form, phone: e.target.value })}
                />
              </Field>
              <Field
                label="Notas (opcional)"
                hint="Por ejemplo, cuándo pasarás a retirarlo"
              >
                <Textarea
                  rows={3}
                  maxLength={500}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </Field>
              {orderCharge && policy && (
                <div className="mt-1 text-sm">
                  <p className="font-medium text-gray-900">
                    Política de devolución
                  </p>
                  <p className="mt-0.5 whitespace-pre-line break-words text-gray-600">
                    {policy}
                  </p>
                </div>
              )}
              {error && <p className="text-sm text-red-600">{error}</p>}
              <Button
                disabled={loading}
                className="mt-1 h-11 w-full bg-brand text-brand-fg hover:bg-brand-hover"
              >
                {orderCharge
                  ? loading
                    ? "Abriendo Mercado Pago..."
                    : `Pagar ${formatPrice(orderCharge.amount)} y pedir`
                  : loading
                    ? "Enviando pedido..."
                    : "Hacer pedido"}
              </Button>
              {orderCharge && (
                <p className="text-sm text-gray-600">
                  Tienes {PAY_WINDOW_MIN} minutos para pagar en Mercado Pago.
                  Si no, el pedido se cancela.
                </p>
              )}
              <p className="text-xs text-gray-500">
                Al hacer el pedido aceptas que {business.name} use tus datos
                para gestionarlo. Más información en la{" "}
                <Link href="/privacidad" target="_blank" className="underline">
                  política de privacidad
                </Link>
                .
              </p>
            </div>
          </form>
        )}
        {!startsAt && !showOrderForm && error && (
          <p className="mt-3 text-sm text-red-600">{error}</p>
        )}
      </main>
    </PublicFrame>
  );
}

// Hasta cuándo podrá cancelar con el enlace de su reserva, antes de reservar
// (docs/plan-cancelacion.md). Si la hora elegida ya está dentro del plazo, que
// no podrá. Sin el dato (un backend anterior), nada
function CancelNotice({
  minutes,
  startsAt,
  pickedAt,
  businessName,
}: {
  minutes: number | null | undefined;
  startsAt: string;
  pickedAt: number;
  businessName: string;
}) {
  if (minutes === undefined) return null;
  const deadline = cancelDeadline(
    { status: "CONFIRMED", startsAt },
    minutes,
  );
  const text =
    deadline === null
      ? `Esta reserva no se puede cancelar con el enlace: para cancelarla, comunícate con ${businessName}.`
      : pickedAt >= deadline.getTime()
        ? `Como falta poco para esta hora, no podrás cancelarla con el enlace: para cancelarla, comunícate con ${businessName}.`
        : `Puedes cancelar ${cancelNoticeText(minutes)} con el enlace que te enviaremos.`;
  return <p className="text-sm text-gray-600">{text}</p>;
}
