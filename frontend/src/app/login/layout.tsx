import type { Metadata, Viewport } from "next";
import { PANEL_APP_METADATA, PANEL_APP_VIEWPORT } from "@/lib/panel-app";

// La página es de cliente y no puede exportar metadata: lo de la app instalable
// (lib/panel-app.ts) va acá, para que agregarla a inicio instale el panel
export const metadata: Metadata = PANEL_APP_METADATA;
export const viewport: Viewport = PANEL_APP_VIEWPORT;

export default function LoginLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
