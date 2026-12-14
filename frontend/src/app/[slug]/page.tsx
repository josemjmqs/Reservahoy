"use client";

import { Fragment, use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/api";
import { Button, Field, Input } from "@/components/ui";
import type { BookingResult, PublicBusiness } from "@/lib/types";
import {
  ServicePicker,
  serviceColumns,
  WIDE_SECTION,
} from "@/components/ServicePicker";
import { ServiceThumb } from "@/components/ServiceThumb";
import { DayStrip, todayISO } from "@/components/DayStrip";
import { InstagramIcon, MapPinIcon } from "@/components/icons";
import { BookingReceipt } from "@/components/BookingReceipt";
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
  depositFor,
  formatPrice,
  MIN_CHARGE,
  PAY_WINDOW_MIN,
} from "@/lib/payments";
import { savePaymentReturn } from "@/lib/payment-return";
import { vocabularyFor, type Vocabulary } from "@/lib/vocabulary";

const MAX_SERVICES = 5; // igual que MAX_SERVICES_PER_BOOKING en el backend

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

const isShowcase = (b: PublicBusiness) => b.publicStyle === "SHOWCASE";

// Contenedor de la página con el color del negocio (brandStyle) y su estilo:
// el clásico no cambia nada; la Vitrina (globals.css) tiñe todo el ancho de la
// pantalla y abre con el logo de borde a borde (sin logo, deja arriba el
// espacio de la cámara del teléfono, que en el clásico deja la franja). Crece
// hasta abajo (body es flex) para que el fondo teñido llegue al final aunque la
// página sea corta
function PublicFrame({
  business,
  children,
}: {
  business: PublicBusiness;
  children: React.ReactNode;
}) {
  const showcase = isShowcase(business);
  const hero = showcase && (business.logoFullUrl ?? business.logoUrl);
  return (
    <div
      style={brandStyle(business.brandColor)}
      data-public-style={showcase ? "showcase" : undefined}
      className={`flex flex-1 flex-col ${showcase && !hero ? "pt-[env(safe-area-inset-top,0px)]" : ""}`}
    >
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
// como un letrero, y el contacto en píldoras blancas sobre el fondo teñido
function ShowcaseHeader({
  name,
  phone,
  instagram,
  address,
  logoUrl,
  todayHours,
  vocabulary,
}: Omit<Parameters<typeof BusinessHeader>[0], "wide">) {
  const contact =
    // 20 px de radio: píldora con una línea y sin volverse óvalo si la
    // dirección ocupa dos
    "inline-flex min-h-10 max-w-full items-center gap-2 rounded-[1.25rem] bg-white px-4 py-2 text-sm font-medium text-ink shadow-[0_1px_0_var(--color-line)] transition hover:bg-gray-100";
  return (
    // Debajo del logo, el nombre y el contacto van centrados. Sin logo, el
    // nombre parte a la izquierda como el resto de la página
    <header className={logoUrl ? "text-center" : undefined}>
      <h1 className="text-[2.5rem] leading-[1.02] font-bold tracking-[-0.02em] text-balance break-words [font-stretch:75%]">
        {name}
      </h1>
      {todayHours !== undefined && (
        <p className="mt-2 text-[15px] text-muted">
          {todayHours ? (
            <>
              {vocabulary.todayOpenFrom}{" "}
              <span className="time text-ink">{todayHours.opensAt}</span> a{" "}
              <span className="time text-ink">{todayHours.closesAt}</span>
            </>
          ) : (
            vocabulary.todayClosed
          )}
        </p>
      )}
      {(phone || instagram || address) && (
        <div
          className={`mt-4 flex flex-wrap gap-2 ${logoUrl ? "justify-center" : ""}`}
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
  const [date, setDate] = useState(todayISO());
  const [slots, setSlots] = useState<string[]>([]);
  // Para qué búsqueda son las horas de `slots`: si no es la actual, se están
  // cargando (así no se muestra "No hay horas" mientras llega la respuesta)
  const [slotsFor, setSlotsFor] = useState("");
  const [startsAt, setStartsAt] = useState("");
  const [form, setForm] = useState({ name: "", email: "", phone: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState<BookingResult | null>(null);
  const [copied, setCopied] = useState(false);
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

  const serviceKey = serviceIds.join(",");
  const slotsKey = `${serviceKey}|${date}|${memberId}`;

  const fetchSlots = useCallback(
    (signal?: AbortSignal) =>
      api<{ slots: string[] }>(
        `/public/${slug}/availability?serviceIds=${serviceKey}&date=${date}${
          memberId ? `&memberId=${memberId}` : ""
        }`,
        { signal },
      ),
    [slug, serviceKey, date, memberId],
  );

  // Recarga las horas tras un error al reservar (ej. alguien tomó la hora)
  async function reloadSlots() {
    try {
      setSlots((await fetchSlots()).slots);
      setStartsAt("");
    } catch {
      // el error de la reserva es el que importa mostrar
    }
  }

  useEffect(() => {
    if (!serviceKey || !date) return;
    const controller = new AbortController();
    fetchSlots(controller.signal)
      .then((r) => {
        setSlots(r.slots);
        setSlotsFor(slotsKey);
        setStartsAt("");
        setError("");
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setSlots([]);
        setSlotsFor(slotsKey);
        setError(err instanceof Error ? err.message : "Error inesperado");
      });
    return () => controller.abort();
  }, [fetchSlots, serviceKey, date, slotsKey]);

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

  const Header = isShowcase(business) ? ShowcaseHeader : BusinessHeader;
  const v = vocabularyFor(business.kind);

  if (!business.acceptsBookings)
    return (
      <PublicFrame business={business}>
        <main className="mx-auto w-full max-w-md px-6 py-10">
          <Header
            name={business.name}
            phone={business.phone}
            instagram={business.instagram}
            address={business.address}
            logoUrl={business.logoUrl}
            vocabulary={v}
          />
          <p className="mt-6 text-gray-600">
            Este negocio todavía no recibe reservas online. Vuelve a intentarlo
            pronto.
          </p>
        </main>
      </PublicFrame>
    );

  const tz = business.timezone;
  const fmt = (iso: string) => formatTime(iso, tz);
  // Fecha real ("YYYY-MM-DD") y nombre del día de una hora, en la zona del
  // negocio
  const dayOf = (iso: string) =>
    new Date(iso).toLocaleDateString("en-CA", { timeZone: tz });
  const weekdayOf = (iso: string) =>
    new Date(iso).toLocaleDateString("es-CL", {
      weekday: "long",
      timeZone: tz,
    });
  const slotsLoading = slotsFor !== slotsKey;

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
  const summary = [
    selected.length === 1
      ? publicDuration(selected[0])
      : `${selected.length} ${v.servicesInRow} · ${formatTotal(totalMin)}`,
    totalPrice !== null && `$${totalPrice.toLocaleString("es-CL")}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const member = eligible.find((m) => m.id === memberId);
  // Lo que se paga al reservar, con la misma regla con que se cobra
  // (depositFor); null si se paga todo en el local
  const deposit =
    business.deposit &&
    depositFor(
      selected.map((s) => s.price),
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
  }

  if (done) {
    const link = `${window.location.origin}/reserva/${done.manageToken}`;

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
              ...(member ? [{ label: "Con", value: member.displayName }] : []),
              ...(business.address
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
                : []),
            ]}
          >
            <p className="text-sm font-medium text-gray-800">
              Guarda este enlace para ver o cancelar tu reserva
            </p>
            <p className="mt-1 break-all text-xs text-gray-500">{link}</p>
            <div className="mt-3 flex gap-2">
              <Link
                href={`/reserva/${done.manageToken}`}
                className="inline-flex min-h-10 items-center rounded-control bg-brand px-3 text-sm font-medium text-brand-fg hover:bg-brand-hover"
              >
                Abrir mi reserva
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
          </BookingReceipt>
        </main>
      </PublicFrame>
    );
  }

  // La barra de abajo acompaña mientras se elige; con la hora elegida se
  // oculta para no tapar el formulario (que ya muestra el resumen)
  const showBar = selected.length > 0 && !startsAt;
  // Si alguno tiene foto, el detalle de la barra muestra miniaturas (como la lista)
  const withThumbs = business.services.some((s) => s.imageUrl);
  // Columnas de categorías en una pantalla grande (0: sin grilla)
  const columns = serviceColumns(business.services);
  // con grilla, el encabezado va de su ancho (salvo la Vitrina con logo, centrada)
  const wideHeader =
    columns > 0 && !(isShowcase(business) && business.logoUrl);

  return (
    // El color de marca del negocio reemplaza al índigo en lo elegido y en
    // los botones principales (clases `bg-brand`, `text-brand-fg`...)
    <PublicFrame business={business}>
      <main
        className={`mx-auto w-full max-w-md px-6 py-10 ${showBar ? "pb-[calc(8rem+var(--safe-bottom-max))]" : ""}`}
      >
        {/* En una pantalla grande con la sección de servicios ancha, el encabezado
          toma su ancho: la franja del clásico va de un borde de la grilla al
          otro y, en la Vitrina sin logo, el nombre parte en su borde izquierdo
          (con logo va centrado) */}
        <div
          style={{ "--cols": columns } as React.CSSProperties}
          className={wideHeader ? WIDE_SECTION : undefined}
        >
          {isShowcase(business) ? (
            <ShowcaseHeader
              name={business.name}
              phone={business.phone}
              instagram={business.instagram}
              address={business.address}
              logoUrl={business.logoUrl}
              todayHours={business.todayHours}
              vocabulary={v}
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
          )}
        </div>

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
          selectedIds={serviceIds}
          onToggle={toggleService}
          maxReached={serviceIds.length >= MAX_SERVICES}
          emptyText={v.noServicesAvailable}
          serviceNoun={v.serviceNoun}
          // Sin título visible: debajo del encabezado se entiende que son los
          // servicios. Queda para los lectores de pantalla. El aviso del
          // máximo va en el espacio de arriba de la lista (sin alto propio: al
          // aparecer no corre la lista bajo el dedo)
          title={
            <div className="relative mt-8 mb-3">
              <h2 className="sr-only">{v.services}</h2>
              {serviceIds.length >= MAX_SERVICES && (
                <p className="absolute right-0 bottom-0 text-xs text-gray-500">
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
                    Lo que estás reservando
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
                            if (selected.length === 1) setDetailsOpen(false);
                            toggleService(s.id);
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
                  aria-label={`Lo que estás reservando: ${selected.map((s) => s.name).join(" + ")}`}
                  onClick={() => setDetailsOpen(!detailsOpen)}
                  className="-m-1 flex min-w-0 flex-1 items-center gap-2 rounded-control p-1 text-left transition hover:bg-gray-50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-gray-900">
                      {selected.map((s) => s.name).join(" + ")}
                    </span>
                    {noOneDoesAll ? (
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
                {!noOneDoesAll && (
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
                <div className="flex flex-wrap gap-2">
                  {[
                    { id: "", displayName: "Sin preferencia" },
                    ...eligible,
                  ].map((m) => (
                    <button
                      key={m.id || "any"}
                      type="button"
                      aria-pressed={memberId === m.id}
                      onClick={() => {
                        setMemberId(m.id);
                        setStartsAt("");
                      }}
                      className={`min-h-10 rounded-control border px-3 text-sm transition ${
                        memberId === m.id
                          ? "border-brand bg-brand text-brand-fg"
                          : "border-gray-200 bg-white hover:border-brand/40"
                      }`}
                    >
                      {m.displayName}
                    </button>
                  ))}
                </div>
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

            {slotsLoading ? (
              // mismo tamaño que los botones: la página no salta al llegar las horas
              <div
                className="grid grid-cols-4 gap-2 sm:grid-cols-5"
                aria-busy="true"
                aria-label="Buscando horas"
              >
                {Array.from({ length: 8 }, (_, i) => (
                  <div
                    key={i}
                    className="h-10 animate-pulse rounded-control bg-gray-200/70"
                  />
                ))}
              </div>
            ) : slots.length > 0 ? (
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
                {slots.map((s, i) => (
                  <Fragment key={s}>
                    {/* Las horas después de la medianoche son de este día (la
                      jornada), pero su fecha real es la del día siguiente */}
                    {dayOf(s) !== date &&
                      (i === 0 || dayOf(slots[i - 1]) === date) && (
                        <p className="col-span-full mt-2 text-sm font-medium text-gray-700 first:mt-0">
                          Madrugada del {weekdayOf(s)}
                        </p>
                      )}
                    <button
                      type="button"
                      aria-pressed={startsAt === s}
                      onClick={() => {
                        scrollToDetails.current = true;
                        setStartsAt(s);
                      }}
                      className={`h-10 rounded-control border text-[15px] time transition ${
                        startsAt === s
                          ? "border-brand bg-brand text-brand-fg"
                          : "border-gray-200 bg-white hover:border-brand/40"
                      }`}
                    >
                      {fmt(s)}
                    </button>
                  </Fragment>
                ))}
              </div>
            ) : (
              !error && (
                <p className="rounded-card border border-dashed border-gray-300 p-4 text-center text-sm text-gray-600">
                  No hay horas disponibles ese día. Prueba con otro.
                </p>
              )
            )}
          </>
        )}

        {startsAt && (
          <form onSubmit={submit}>
            <SectionTitle id="tus-datos">Tus datos</SectionTitle>
            <div className="mb-4 rounded-card border border-brand/20 bg-brand/5 p-3 text-sm">
              <p className="font-medium text-gray-900">
                {selected.map((s) => s.name).join(" + ")}
              </p>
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
        {!startsAt && error && (
          <p className="mt-3 text-sm text-red-600">{error}</p>
        )}
      </main>
    </PublicFrame>
  );
}
