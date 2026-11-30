import type { Metadata } from "next";
import { PANEL_APP_METADATA } from "@/lib/panel-app";
import { DashboardShell } from "./DashboardShell";

// De servidor solo para el metadata (el manifest de la app instalable); el
// panel en sí, que carga /auth/me, es DashboardShell
export const metadata: Metadata = PANEL_APP_METADATA;

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <DashboardShell>{children}</DashboardShell>;
}
