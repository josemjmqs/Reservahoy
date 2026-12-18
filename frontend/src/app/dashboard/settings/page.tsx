"use client";

import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import { ColorPicker } from "@/components/ColorPicker";
import { CustomerDataSettings } from "@/components/CustomerDataSettings";
import { DataExportCard } from "@/components/DataExportCard";
import { InstallAppCard } from "@/components/InstallAppCard";
import { PaymentSettings } from "@/components/PaymentSettings";
import { CancelNoticeSettings } from "@/components/CancelNoticeSettings";
import { PushSettings } from "@/components/PushSettings";
import { LogoCropper } from "@/components/LogoCropper";
import { PhotoPicker } from "@/components/PhotoPicker";
import { Button, buttonClass, Field, Input, Select } from "@/components/ui";
import { BUSINESS_KINDS, type BusinessKind } from "@/lib/business-kind";
import { api } from "@/lib/api";
import { brandStyle, DEFAULT_BRAND } from "@/lib/brand";
import { removeBusinessLogo, uploadBusinessLogo } from "@/lib/image";
import { can, isOwner, useMe, useVocabulary } from "@/lib/me";
import { tintedStyle } from "@/lib/public-style";
import type {
  BusinessInfo,
  NotifyScope,
  PublicStyle,
  Settings,
  TeamMember,
} from "@/lib/types";

type BusinessForm = {
  name: string;
  phone: string;
  address: string;
  instagram: string;
  brandColor: string;
  publicStyle: PublicStyle;
  kind: BusinessKind;
};

const toForm = (b: BusinessInfo): BusinessForm => ({
  name: b.name,
  phone: b.phone ?? "",
  address: b.address ?? "",
  instagram: b.instagram ? `@${b.instagram}` : "",
  brandColor: b.brandColor ?? "",
  publicStyle: b.publicStyle ?? "CLASSIC",
  kind: b.kind ?? "OTHER",
});

const isHex = (c: string) => /^#[0-9a-f]{6}$/i.test(c);

// Colores sugeridos: tonos apagados (la paleta del sistema solo trae colores
// muy saturados) y todos con texto blanco legible (4,5:1 o más)
const SUGGESTED_COLORS = [
  { name: "Salvia", hex: "#5b7560" },
  { name: "Verde agua", hex: "#4e7c78" },
  { name: "Petróleo", hex: "#4f6d7a" },
  { name: "Pizarra", hex: "#5a6b8c" },
  { name: "Lavanda", hex: "#6d6593" },
  { name: "Malva", hex: "#8a5a6e" },
  { name: "Rosa viejo", hex: "#9b5f5f" },
  { name: "Terracota", hex: "#a0583f" },
  { name: "Café", hex: "#8a6a4a" },
  { name: "Grafito", hex: "#4b5563" },
];

// Arcoíris del círculo "Otro color" mientras no hay uno propio elegido
const RAINBOW =
  "conic-gradient(#e0605a, #e8a04a, #e6d35a, #6fbf73, #4fa3d9, #7d6bd1, #c45fae, #e0605a)";

// Color de los botones de la página pública: uno sugerido u "Otro color" (tono,
// saturación y brillo en `ColorPicker`), y una vista previa. El código (#RRGGBB) queda escondido
// para quien ya tiene el de su marca. Vacío = el color de Reservahoy
function BrandColorField({
  value,
  onChange,
}: {
  value: string;
  onChange: (color: string) => void;
}) {
  const valid = isHex(value);
  const custom =
    valid && !SUGGESTED_COLORS.some((c) => c.hex === value.toLowerCase());
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-gray-700">
        Color de tu página
      </span>
      <div
        role="group"
        aria-label="Colores sugeridos"
        className="flex flex-wrap gap-2"
      >
        {SUGGESTED_COLORS.map((c) => {
          const selected = value.toLowerCase() === c.hex;
          return (
            <button
              key={c.hex}
              type="button"
              aria-label={c.name}
              aria-pressed={selected}
              title={c.name}
              onClick={() => onChange(c.hex)}
              style={{ backgroundColor: c.hex }}
              className={`h-10 w-10 rounded-full transition ${
                selected
                  ? "ring-2 ring-gray-900 ring-offset-2"
                  : "hover:scale-110"
              }`}
            />
          );
        })}
        <ColorPicker
          label="Otro color"
          value={valid ? value.toLowerCase() : DEFAULT_BRAND}
          onChange={onChange}
          style={{ background: custom ? value : RAINBOW }}
          className={`flex h-10 w-10 items-center justify-center rounded-full transition ${
            custom
              ? "ring-2 ring-gray-900 ring-offset-2"
              : "hover:scale-110"
          }`}
        >
          {!custom && (
            <span
              aria-hidden
              className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-sm leading-none font-semibold text-gray-700"
            >
              +
            </span>
          )}
        </ColorPicker>
      </div>
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          className="-ml-3 min-h-10 self-start rounded-control px-3 text-sm font-medium text-gray-600 transition hover:bg-gray-100"
        >
          Usar el de Reservahoy
        </button>
      )}
      <span className="text-xs text-gray-500">
        Lo usan los botones de tu página de reservas. Si es un color claro, el
        texto de los botones se ve oscuro para que se lea bien.
      </span>
      <div
        aria-hidden
        style={brandStyle(valid ? value : null)}
        className="mt-1 flex flex-wrap items-center gap-2 rounded-card bg-gray-50 p-3"
      >
        <span className="text-xs text-gray-500">Vista previa</span>
        <span className="rounded-control bg-brand px-3 py-2 text-sm font-medium text-brand-fg">
          Confirmar reserva
        </span>
        <span className="rounded-control border border-brand bg-brand px-3 py-2 text-[15px] time text-brand-fg">
          10:30
        </span>
        <span className="rounded-control border border-gray-200 bg-white px-3 py-2 text-[15px] time">
          11:00
        </span>
      </div>
      <details className="group text-xs text-gray-500">
        <summary className="flex min-h-10 w-fit cursor-pointer list-none items-center gap-1 [&::-webkit-details-marker]:hidden">
          <span
            aria-hidden
            className="inline-block transition group-open:rotate-90"
          >
            ›
          </span>
          Ya tengo el código de mi color
        </summary>
        <div className="flex flex-wrap items-center gap-2 pb-1">
          <Input
            aria-label="Código del color"
            value={value}
            onChange={(e) => onChange(e.target.value.trim())}
            placeholder={DEFAULT_BRAND}
            pattern="#[0-9a-fA-F]{6}"
            title="Seis cifras o letras después del #, por ejemplo #0f766e"
            maxLength={7}
            className="w-28 font-mono"
          />
          <span>
            Por ejemplo #0f766e. Te lo puede dar quien diseñó tu logo.
          </span>
        </div>
      </details>
    </div>
  );
}

const PUBLIC_STYLES: {
  value: PublicStyle;
  name: string;
  description: string;
}[] = [
  {
    value: "CLASSIC",
    name: "Clásico",
    description: "Una franja de tu color arriba, con tu nombre.",
  },
  {
    value: "SHOWCASE",
    name: "Vitrina",
    description:
      "Tu logo de borde a borde arriba y toda la página con el tono de tu color.",
  },
  {
    value: "COVER",
    name: "Portada",
    description:
      "Tu logo o una foto cubre la pantalla, con tu nombre al centro, y la página con el tono de tu color.",
  },
];

// Miniatura de cada estilo con el color del formulario (aunque no esté
// guardado). La de la Vitrina y la Portada usa sus mismas variables (globals.css)
function StylePreview({
  style,
  brandColor,
}: {
  style: PublicStyle;
  brandColor: string | null;
}) {
  const showcase = style === "SHOWCASE";
  return (
    <span
      aria-hidden
      style={brandStyle(brandColor)}
      data-public-style={tintedStyle(style) ? "showcase" : undefined}
      // Radio fijo: rounded-control dentro de la Vitrina es una píldora
      className="flex h-24 flex-col overflow-hidden rounded-[10px] border border-line bg-gray-50"
    >
      {style === "COVER" ? (
        // La imagen (un bloque oscurecido del color del negocio, con el
        // dibujo de una montaña) llena casi toda la miniatura, con el nombre y
        // el contacto al centro, encima
        <span className="relative flex h-16 shrink-0 flex-col items-center justify-center gap-1.5 bg-brand">
          <span className="absolute inset-0 bg-black/35" />
          <svg viewBox="0 0 64 24" fill="currentColor" className="absolute inset-x-0 bottom-0 h-8 w-full text-black/25" preserveAspectRatio="none">
            <path d="M0 24 18 8l10 9 12-13 24 20Z" />
          </svg>
          <span className="relative block h-2.5 w-20 rounded-full bg-white" />
          <span className="relative flex gap-1">
            <span className="block h-2 w-7 rounded-full bg-white/80" />
            <span className="block h-2 w-7 rounded-full bg-white/80" />
          </span>
        </span>
      ) : showcase ? (
        // El logo de borde a borde (un bloque del color del negocio, con el
        // dibujo de una imagen) y el nombre centrado debajo
        <span className="flex flex-col items-center gap-2">
          <span className="flex h-9 w-full items-center justify-center bg-brand text-brand-fg/70">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} className="h-5 w-5">
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <circle cx="9" cy="10" r="1.75" />
              <path d="m21 16-5-5-9 9" />
            </svg>
          </span>
          <span className="block h-2.5 w-20 rounded-full bg-gray-900" />
        </span>
      ) : (
        <span className="block h-9 shrink-0 bg-brand px-3 pt-3">
          <span className="block h-2.5 w-20 rounded-full bg-brand-fg/85" />
        </span>
      )}
      <span className="mt-auto flex gap-1.5 p-3">
        <span className="h-5 w-9 rounded-control bg-brand" />
        <span className="h-5 w-9 rounded-control border border-gray-200 bg-white" />
        <span className="h-5 w-9 rounded-control border border-gray-200 bg-white" />
      </span>
    </span>
  );
}

// Estilo de la página pública: lo ven los clientes, así que lo elige el dueño
// para todo el negocio (Business.publicStyle). Se guarda con "Guardar"
function PublicStyleField({
  value,
  brandColor,
  onChange,
}: {
  value: PublicStyle;
  brandColor: string | null;
  onChange: (style: PublicStyle) => void;
}) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-1">
      <legend className="mb-1 text-xs font-medium text-gray-700">
        Estilo de tu página
      </legend>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(11rem,100%),1fr))] gap-2">
        {PUBLIC_STYLES.map((s) => (
          <label
            key={s.value}
            className="flex min-w-0 cursor-pointer flex-col gap-2 rounded-card border border-line p-2 transition hover:border-gray-300 has-checked:border-accent has-checked:ring-1 has-checked:ring-accent has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent"
          >
            <input
              type="radio"
              name="publicStyle"
              value={s.value}
              checked={value === s.value}
              onChange={() => onChange(s.value)}
              className="sr-only"
            />
            <StylePreview style={s.value} brandColor={brandColor} />
            <span className="px-1 pb-1">
              <span className="block text-sm font-medium text-ink">
                {s.name}
              </span>
              <span className="block text-xs text-gray-500">
                {s.description}
              </span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// Nombre, teléfono, Instagram, dirección, logo y color del negocio: los ven los
// clientes en la página pública (nombre, teléfono y dirección también en su
// reserva y en los correos)
function BusinessSection() {
  const [form, setForm] = useState<BusinessForm | null>(null);
  // Lo guardado: el estilo y el Instagram se mandan solo si cambiaron, así un
  // backend anterior a esos campos (mientras se despliega) no rechaza el
  // formulario
  const [savedForm, setSavedForm] = useState<BusinessForm | null>(null);
  // Las dos versiones del logo: el recorte circular y el original (null en un
  // logo subido antes de guardarlo: se usa el recorte)
  const [logo, setLogo] = useState<{ url: string | null; full: string | null }>(
    { url: null, full: null },
  );
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoError, setLogoError] = useState("");
  // Imagen recién elegida, mientras se encuadra antes de subirla
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api<BusinessInfo>("/business")
      .then((b) => {
        setForm(toForm(b));
        setSavedForm(toForm(b));
        setLogo({ url: b.logoUrl, full: b.logoFullUrl ?? null });
      })
      .catch((e) =>
        setError(e instanceof Error ? e.message : "Error inesperado"),
      );
  }, []);

  // El logo se sube (o se quita) al instante, como las fotos de los servicios
  async function changeLogo(action: () => Promise<BusinessInfo>) {
    setLogoBusy(true);
    setLogoError("");
    try {
      const b = await action();
      setLogo({ url: b.logoUrl, full: b.logoFullUrl ?? null });
    } catch (e) {
      setLogoError(e instanceof Error ? e.message : "Error inesperado");
    } finally {
      setLogoBusy(false);
    }
  }

  const logoUnreadable = useCallback((message: string) => {
    setLogoFile(null);
    setLogoError(message);
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setSaved(false);
    setError("");
    try {
      const b = await api<BusinessInfo>("/business", {
        method: "PATCH",
        body: JSON.stringify({
          name: form.name,
          phone: form.phone,
          address: form.address,
          brandColor: form.brandColor,
          ...(form.publicStyle !== savedForm?.publicStyle && {
            publicStyle: form.publicStyle,
          }),
          ...(form.instagram.trim() !== savedForm?.instagram && {
            instagram: form.instagram,
          }),
          ...(form.kind !== savedForm?.kind && { kind: form.kind }),
        }),
      });
      setForm(toForm(b));
      setSavedForm(toForm(b));
      setSaved(true);
      window.dispatchEvent(new Event("business-updated"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error inesperado");
    } finally {
      setSaving(false);
    }
  }

  // El logo se muestra como en el estilo elegido (aunque no esté guardado):
  // la Vitrina y la Portada usan el original
  const showcase = tintedStyle(form?.publicStyle);

  return (
    <>
      <h2 className="mb-2 mt-6 text-sm font-medium text-gray-900">
        Datos del negocio
      </h2>
      <form
        onSubmit={save}
        className="space-y-3 rounded-card border border-line bg-white p-4"
      >
        {form ? (
          <>
            <Field label="Nombre del negocio">
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
                minLength={2}
                maxLength={80}
              />
            </Field>
            <Field
              label="Rubro"
              hint="A qué se dedica tu negocio: nos ayuda a adaptar Reservahoy a él."
            >
              <Select
                value={form.kind}
                onChange={(e) =>
                  setForm({ ...form, kind: e.target.value as BusinessKind })
                }
              >
                {BUSINESS_KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label="Teléfono"
              hint="Lo ven tus clientes en tu página, en su reserva y en los correos. En tu página, si es un celular, les abre WhatsApp para escribirte; si es un fijo, la llamada. Déjalo vacío para no mostrarlo."
            >
              <Input
                type="tel"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="+56 9 1234 5678"
                maxLength={20}
              />
            </Field>
            <Field
              label="Instagram"
              hint="Tus clientes lo ven en tu página, con un enlace a tu perfil. Escribe tu usuario o pega el enlace de tu perfil; déjalo vacío para no mostrarlo."
            >
              <Input
                value={form.instagram}
                onChange={(e) =>
                  setForm({ ...form, instagram: e.target.value })
                }
                placeholder="@tunegocio"
                maxLength={200}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
            </Field>
            <Field
              label="Dirección"
              hint="Tus clientes la ven con un enlace a Google Maps en tu página y en el correo de su reserva. Incluye la comuna; déjala vacía para no mostrarla."
            >
              <Input
                value={form.address}
                onChange={(e) => setForm({ ...form, address: e.target.value })}
                placeholder="Av. Providencia 1234, local 5, Providencia"
                minLength={5}
                maxLength={150}
                autoComplete="street-address"
              />
            </Field>
            <div>
              {/* Como lo muestra el estilo elegido abajo (aunque no esté
                  guardado): el recorte en un círculo en el clásico, la
                  imagen completa en la Vitrina */}
              <PhotoPicker
                noun="logo"
                round={!showcase}
                alt="Logo del negocio"
                hint={
                  form.publicStyle === "COVER"
                    ? "Opcional. Con el estilo Portada cubre la pantalla de fondo, con tu nombre encima: usa una foto horizontal de tu local. JPG, PNG o WebP."
                    : showcase
                    ? "Opcional. Con el estilo Vitrina aparece completo, con su forma, de borde a borde arriba de tu página. JPG, PNG o WebP."
                    : "Opcional. Aparece en tu página en un círculo, junto al nombre: puedes usar tu foto de perfil de Instagram. JPG, PNG o WebP."
                }
                imageUrl={showcase ? (logo.full ?? logo.url) : logo.url}
                busy={logoBusy}
                onPick={(file) => {
                  setLogoError("");
                  setLogoFile(file);
                }}
                onRemove={() => changeLogo(removeBusinessLogo)}
              />
              {logoFile && (
                <LogoCropper
                  file={logoFile}
                  businessName={form.name}
                  showcase={showcase}
                  // El color del formulario, aunque no esté guardado todavía
                  brandColor={
                    /^#[0-9a-f]{6}$/i.test(form.brandColor)
                      ? form.brandColor
                      : null
                  }
                  onCancel={() => setLogoFile(null)}
                  onError={logoUnreadable}
                  onSave={(crop, full) => {
                    setLogoFile(null);
                    changeLogo(() => uploadBusinessLogo(crop, full));
                  }}
                />
              )}
              {logoError && (
                <p className="mt-1 text-sm text-red-600">{logoError}</p>
              )}
            </div>
            <BrandColorField
              value={form.brandColor}
              onChange={(brandColor) => setForm({ ...form, brandColor })}
            />
            <PublicStyleField
              value={form.publicStyle}
              brandColor={isHex(form.brandColor) ? form.brandColor : null}
              onChange={(publicStyle) => setForm({ ...form, publicStyle })}
            />
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={saving}>
                {saving ? "Guardando..." : "Guardar"}
              </Button>
              {saved && (
                <span role="status" className="text-sm text-green-700">
                  Guardado.
                </span>
              )}
            </div>
          </>
        ) : (
          !error && <p className="text-sm text-gray-500">Cargando...</p>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
      </form>
    </>
  );
}

export default function SettingsPage() {
  const me = useMe();
  const v = useVocabulary();
  const owner = isOwner(me);
  // Dueño y recepción pueden recibir las reservas de todo el negocio
  const allNotices = can(me, "allBookingNotices");
  const myMemberId = me.membership.memberId;
  const [settings, setSettings] = useState<Settings | null>(null);
  // Cuántos otros miembros activos atienden (solo se pide para un dueño)
  const [others, setOthers] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api<Settings>("/settings")
      .then(setSettings)
      .catch((e) =>
        setError(e instanceof Error ? e.message : "Error inesperado"),
      );
  }, []);

  useEffect(() => {
    if (!owner) return;
    api<TeamMember[]>("/members")
      .then((list) =>
        setOthers(
          list.filter((m) => m.active && m.bookable && m.id !== myMemberId)
            .length,
        ),
      )
      // Sin saber del equipo, se muestran todas las opciones
      .catch(() => setOthers(1));
  }, [owner, myMemberId]);

  // Un dueño sin nadie más que atienda atiende todas las reservas: "todas" y
  // "las que atiendo yo" son lo mismo, así que solo elige recibirlas o no. Lo
  // mismo si no atiende (el dueño de unas canchas): no tiene reservas propias.
  // También recepción, que no atiende. "Recibir" guarda ALL para que, al
  // sumar a alguien, siga recibiendo las de todo el negocio. Quien no atiende
  // y tiene OWN no recibe ninguna: "Recibir" aparece marcado solo con ALL
  const attends = me.membership.bookable !== false;
  const alone = allNotices && (!attends || (owner && others === 0));
  const ready = settings !== null && (!owner || others !== null);
  const receives = attends
    ? settings?.newBookings !== "NONE"
    : settings?.newBookings === "ALL";
  const isChecked = (value: NotifyScope) =>
    alone ? (value === "NONE") !== receives : settings?.newBookings === value;

  // Todas las del negocio es solo para un dueño o recepción (el backend
  // también lo niega): un profesional no recibe datos de clientes de otros
  const options: { value: NotifyScope; label: string; hint: string }[] = alone
    ? [
        { value: "ALL", label: "Recibir", hint: "Por cada reserva nueva." },
        { value: "NONE", label: "No recibir", hint: "No te escribimos." },
      ]
    : [
        ...(allNotices
          ? [
              {
                value: "ALL" as const,
                label: "Todas las reservas del negocio",
                hint: v.allBookingsHint,
              },
            ]
          : []),
        {
          value: "OWN",
          label: v.ownBookings,
          hint: "Cuando un cliente reserva contigo.",
        },
        { value: "NONE", label: "Ninguna", hint: "No te escribimos." },
      ];

  async function changeNewBookings(newBookings: NotifyScope) {
    if (!settings || isChecked(newBookings)) return;
    // Se marca al instante; si no se guarda, vuelve a la opción anterior
    const previous = settings;
    setSettings({ ...settings, newBookings });
    setSaving(true);
    setError("");
    try {
      setSettings(
        await api<Settings>("/settings", {
          method: "PATCH",
          body: JSON.stringify({ newBookings }),
        }),
      );
    } catch (e) {
      setSettings(previous);
      setError(e instanceof Error ? e.message : "Error inesperado");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <h1 className="text-xl font-semibold tracking-tight">Ajustes</h1>

      {/* Los datos del negocio son del dueño */}
      {owner && <BusinessSection />}
      {owner && <CancelNoticeSettings />}
      {owner && <PaymentSettings />}
      {owner && <CustomerDataSettings />}
      {owner && <DataExportCard />}

      <h2 className="mb-2 mt-6 text-sm font-medium text-gray-900">
        Notificaciones
      </h2>
      <div className="rounded-card border border-line bg-white p-4">
        {settings && ready ? (
          <fieldset disabled={saving}>
            <legend className="font-medium">
              Correo cuando entra una reserva
            </legend>
            <p className="mt-0.5 text-sm text-gray-600">
              Te escribimos a <strong>{settings.email}</strong>{" "}
              {v.bookingEmailDetails}
            </p>
            <div className="mt-3 space-y-2">
              {options.map((o) => (
                <label
                  key={o.value}
                  className={`flex min-h-10 cursor-pointer items-start gap-3 rounded-control border px-3 py-2 transition has-[:disabled]:cursor-default has-[:disabled]:opacity-60 ${
                    isChecked(o.value)
                      ? "border-indigo-600 bg-indigo-50"
                      : "border-gray-200 hover:bg-gray-50"
                  }`}
                >
                  <input
                    type="radio"
                    name="new-bookings"
                    value={o.value}
                    checked={isChecked(o.value)}
                    onChange={() => changeNewBookings(o.value)}
                    className="mt-1 h-4 w-4 accent-indigo-600"
                  />
                  <span>
                    <span className="block text-sm font-medium text-gray-900">
                      {o.label}
                    </span>
                    <span className="block text-sm text-gray-600">
                      {o.hint}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            {saving && (
              <p role="status" className="mt-2 text-sm text-gray-500">
                Guardando...
              </p>
            )}
          </fieldset>
        ) : (
          !error && <p className="text-sm text-gray-500">Cargando...</p>
        )}
        {/* Los avisos en el teléfono siguen a la opción de correo */}
        {settings && ready && (
          <PushSettings newBookings={settings.newBookings} />
        )}
        {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      </div>

      {/* Solo si se puede instalar y todavía no se abrió como app */}
      <InstallAppCard />

      <h2 className="mb-2 mt-6 text-sm font-medium text-gray-900">
        Ayuda y sugerencias
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-white p-4">
        <p className="text-sm text-gray-600">
          ¿Algo no funciona, se te ocurre una mejora o tienes una duda?
          Escríbenos.
        </p>
        <Link
          href="/dashboard/support?from=/dashboard/settings"
          className={buttonClass(
            "secondary",
            "inline-flex h-10 items-center sm:h-auto",
          )}
        >
          Escribirnos
        </Link>
      </div>
    </div>
  );
}
