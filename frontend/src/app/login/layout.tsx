import type { Metadata } from "next";
import { PANEL_APP_METADATA } from "@/lib/panel-app";

// La página es de cliente y no puede exportar metadata: el manifest del panel
// va acá, para que agregarla a inicio instale el panel
export const metadata: Metadata = PANEL_APP_METADATA;

export default function LoginLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
