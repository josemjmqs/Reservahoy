import type { Metadata, Viewport } from "next";
import { PANEL_APP_METADATA, PANEL_APP_VIEWPORT } from "@/lib/panel-app";
import { DashboardShell } from "./DashboardShell";

// De servidor solo para el metadata y el viewport (la app instalable); el
// panel en sí, que carga /auth/me, es DashboardShell
export const metadata: Metadata = PANEL_APP_METADATA;
export const viewport: Viewport = PANEL_APP_VIEWPORT;

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <DashboardShell>{children}</DashboardShell>;
}
