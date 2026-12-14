"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { Button } from "@/components/ui";
import {
  BanIcon,
  CalendarIcon,
  ClockIcon,
  HelpIcon,
  SlidersIcon,
  TagIcon,
  UsersIcon,
} from "@/components/icons";
import { isOwner, MeProvider } from "@/lib/me";
import { vocabularyFor } from "@/lib/vocabulary";
import { DEMOS, demoKindOf, type DemoKind } from "@/lib/demos";
import { clearDrafts } from "@/lib/photo-drafts";
import { disablePush, syncPush } from "@/lib/push";
import { unsubscribeDevice } from "@/lib/push-device";
// Desde que carga el panel: Chrome avisa que se puede instalar al cargar la
// página, antes de que se abra Ajustes (InstallAppCard)
import "@/lib/install";
import type { Me } from "@/lib/types";

// ownerOnly: pestañas que un profesional no ve (Servicios y Equipo son del
// dueño; el backend igual responde 403 a sus cambios). Icon: solo en la barra
// de abajo del celular. vocab: el nombre depende del rubro (lib/vocabulary.ts)
const TABS = [
  { href: "/dashboard/agenda", label: "Agenda", Icon: CalendarIcon },
  {
    href: "/dashboard/services",
    label: "Servicios",
    vocab: "services" as const,
    Icon: TagIcon,
    ownerOnly: true,
  },
  {
    href: "/dashboard/team",
    label: "Equipo",
    vocab: "team" as const,
    Icon: UsersIcon,
    ownerOnly: true,
  },
  { href: "/dashboard/hours", label: "Horario", Icon: ClockIcon },
  { href: "/dashboard/blocks", label: "Bloqueos", Icon: BanIcon },
  { href: "/dashboard/settings", label: "Ajustes", Icon: SlidersIcon },
];

const SUPPORT_HREF = "/dashboard/support";

const ownerOnly = (pathname: string) =>
  TABS.some((t) => t.ownerOnly && pathname.startsWith(t.href));

function VerifyEmailBanner({ email }: { email: string }) {
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  async function resend() {
    setStatus("sending");
    setError("");
    try {
      const r = await api<{ alreadyVerified: boolean }>(
        "/auth/resend-verification",
        { method: "POST" },
      );
      if (r.alreadyVerified) window.location.reload();
      else setStatus("sent");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado");
      setStatus("idle");
    }
  }

  return (
    <div className="border-b border-amber-200 bg-amber-50">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm text-amber-900 sm:px-6">
        <p>
          Confirma tu correo (<strong>{email}</strong>) para que tu página
          pública empiece a recibir reservas.
        </p>
        {status === "sent" ? (
          <span className="font-medium">Te enviamos un correo nuevo</span>
        ) : (
          <button
            type="button"
            onClick={resend}
            disabled={status === "sending"}
            className="font-medium underline hover:no-underline disabled:opacity-50"
          >
            {status === "sending" ? "Enviando..." : "Reenviar correo"}
          </button>
        )}
        {error && <p className="w-full text-red-700">{error}</p>}
      </div>
    </div>
  );
}

// Panel de demostración (POST /auth/demo): todo se puede abrir, pero el backend
// rechaza los cambios. Deja cambiar de cuenta para ver el panel de cada rol, en
// la demo del mismo rubro (sin el rubro, el backend entra a la peluquería)
function DemoBanner({ owner, kind }: { owner: boolean; kind: DemoKind }) {
  const [switching, setSwitching] = useState(false);
  const demo = DEMOS[kind];
  const [current, next] = owner
    ? [demo.owner, demo.other]
    : [demo.other, demo.owner];

  async function switchRole() {
    setSwitching(true);
    await api("/auth/demo", {
      method: "POST",
      body: JSON.stringify({ role: owner ? "staff" : "owner", kind }),
    }).catch(() => {});
    // Navegación completa a propósito: el panel vuelve a cargar /auth/me con la
    // otra cuenta y deja atrás el estado de la anterior
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/dashboard/agenda");
  }

  return (
    <div className="border-b border-accent/20 bg-accent-soft">
      <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5 text-sm text-ink sm:px-6">
        <p className="min-w-0">
          <strong className="font-semibold">Panel de demostración</strong>, como{" "}
          {current.as}. Recorre todo: los cambios no se guardan.
        </p>
        <button
          type="button"
          onClick={switchRole}
          disabled={switching}
          className="font-medium whitespace-nowrap text-accent underline hover:no-underline disabled:opacity-50"
        >
          Ver como {next.view}
        </button>
      </div>
    </div>
  );
}

export function DashboardShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [me, setMe] = useState<Me | null>(null);

  useEffect(() => {
    // Sin sesión, al login. Con sesión pero sin membresía activa (403: lo
    // desactivaron), se cierra la sesión y el login lo explica, en vez de
    // mostrar un panel donde todo responde 403
    const loadMe = () =>
      api<Me>("/auth/me")
        .then(setMe)
        .catch(async (err) => {
          if (err instanceof ApiError && err.status === 403) {
            // Al quitarle el acceso el backend ya borró sus avisos push
            await Promise.all([clearDrafts(), unsubscribeDevice()]);
            await api("/auth/logout", { method: "POST" }).catch(() => {});
            router.replace("/login?revoked=1");
          } else {
            router.replace("/login");
          }
        });
    loadMe();
    // Ajustes avisa cuando cambia el nombre del negocio, para el encabezado
    window.addEventListener("business-updated", loadMe);
    return () => window.removeEventListener("business-updated", loadMe);
  }, [router]);

  // Servicios y Equipo son del dueño: un profesional que abre esas direcciones
  // a mano va a su Agenda
  useEffect(() => {
    if (me && !isOwner(me) && ownerOnly(pathname)) {
      router.replace("/dashboard/agenda");
    }
  }, [me, pathname, router]);

  // Avisos push de este equipo: se renuevan, o se quitan si ya no son de esta
  // cuenta (lib/push.ts)
  const memberId = me?.membership.memberId;
  useEffect(() => {
    if (memberId) void syncPush(memberId);
  }, [memberId]);

  // Las fotos guardadas sin enviar pueden ser cosas de clientes: no quedan en
  // un equipo compartido después de cerrar la sesión, y el equipo deja de
  // recibir avisos de reservas (antes de cerrarla, para avisarle al backend)
  async function logout() {
    await Promise.all([clearDrafts(), disablePush()]);
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    router.push("/login");
  }

  if (!me) return <p className="p-6 text-gray-600">Cargando...</p>;

  const owner = isOwner(me);
  const vocabulary = vocabularyFor(me.membership.business.kind);
  const { business } = me.membership;
  // Mientras se va a la Agenda no se muestra la pantalla del dueño
  const redirecting = !owner && ownerOnly(pathname);

  return (
    <div className="min-h-screen">
      {/* pt: en la app instalada (lib/panel-app.ts) el blanco del encabezado
          sigue bajo la barra de la hora si el sistema dibuja la página ahí; en
          el navegador vale 0 */}
      <header className="border-b border-gray-200 bg-white pt-[env(safe-area-inset-top,0px)]">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-2 sm:px-6 sm:py-3">
          <div className="min-w-0">
            <p className="truncate font-semibold tracking-tight">
              {business.name}
            </p>
            <Link
              href={`/${business.slug}`}
              target="_blank"
              className="text-xs text-indigo-600 hover:underline"
            >
              {owner ? "Ver mi página pública ↗" : "Ver la página del negocio ↗"}
            </Link>
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2">
            {/* Ayuda y sugerencias: fuera de las pestañas (en el celular la
                barra de abajo ya va llena). Lleva la pantalla actual para que
                el mensaje diga desde dónde se escribió */}
            <Link
              href={
                pathname === SUPPORT_HREF
                  ? SUPPORT_HREF
                  : `${SUPPORT_HREF}?from=${encodeURIComponent(pathname)}`
              }
              aria-current={pathname === SUPPORT_HREF ? "page" : undefined}
              aria-label="Ayuda y sugerencias"
              title="Ayuda y sugerencias"
              className={`inline-flex h-10 items-center gap-1.5 rounded-control px-2 text-sm font-medium transition hover:bg-gray-100 sm:px-3 ${
                pathname === SUPPORT_HREF
                  ? "text-indigo-600"
                  : "text-gray-600 hover:text-gray-900"
              }`}
            >
              <HelpIcon className="h-6 w-6 sm:h-5 sm:w-5" />
              <span className="hidden sm:inline">Ayuda</span>
            </Link>
            <Button
              variant="secondary"
              onClick={logout}
              className="px-3 py-1.5 sm:px-4 sm:py-2"
            >
              Cerrar sesión
            </Button>
          </div>
        </div>
        {/* Un solo menú que cambia de forma: en el celular es una barra fija
            abajo, una columna por pestaña con su ícono (como una app); desde
            `sm`, pestañas debajo del encabezado. Su alto es --tabbar-h
            (globals.css) más lo que tapa el sistema abajo: el relleno es el
            máximo (--safe-bottom-max) y `bottom` la baja lo que el sistema no
            tapa en ese momento */}
        <nav aria-label="Secciones del panel" className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom,0px)-var(--safe-bottom-max))] z-20 grid h-[calc(var(--tabbar-h)+var(--safe-bottom-max))] auto-cols-fr grid-flow-col border-t border-gray-200 bg-white pb-[var(--safe-bottom-max)] sm:static sm:mx-auto sm:flex sm:h-auto sm:max-w-3xl sm:gap-6 sm:border-0 sm:px-6 sm:pb-0">
          {TABS.filter((t) => owner || !t.ownerOnly).map((t) => {
            // También en lo que va dentro de la pestaña (Productos en
            // Servicios, la vuelta de Mercado Pago en Ajustes)
            const active =
              pathname === t.href || pathname.startsWith(`${t.href}/`);
            return (
              <Link
                key={t.href}
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={`flex min-w-0 flex-col items-center justify-center gap-0.5 text-[11px] font-medium max-[359px]:[font-stretch:85%] transition sm:shrink-0 sm:border-b-2 sm:py-2 sm:text-sm ${
                  active
                    ? "text-indigo-600 sm:border-indigo-600"
                    : "text-gray-600 hover:text-gray-900 sm:border-transparent"
                }`}
              >
                {/* Bajo 360 px (plegables, letra grande en Android) los nombres van
                    angostos para no juntarse */}
                <t.Icon className="h-6 w-6 sm:hidden" />
                {t.vocab ? vocabulary[t.vocab] : t.label}
              </Link>
            );
          })}
        </nav>
      </header>
      {/* Solo el dueño: sin su correo verificado el negocio no recibe reservas
          ni puede invitar (quien acepta una invitación entra ya verificado) */}
      {owner && !me.emailVerifiedAt && <VerifyEmailBanner email={me.email} />}
      {business.demo && (
        <DemoBanner owner={owner} kind={demoKindOf(business.kind)} />
      )}
      <MeProvider value={me}>
        {/* En el celular deja lugar abajo para la barra de navegación */}
        <main className="mx-auto max-w-3xl px-4 pt-6 pb-[calc(var(--tabbar-h)+2.5rem+var(--safe-bottom-max))] sm:px-6 sm:pb-6">
          {redirecting ? null : children}
        </main>
      </MeProvider>
    </div>
  );
}
