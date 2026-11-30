import type { Metadata } from "next";

// El panel como app instalable (PWA). El manifest es un archivo estático
// (public/panel.webmanifest) y no app/manifest.ts, porque Next enlaza ese en
// todas las páginas: un cliente que agrega a inicio la página de su negocio se
// llevaría un ícono que abre el panel. Solo lo enlazan el panel y /login (desde
// donde también se puede agregar a inicio)
export const PANEL_APP_METADATA: Metadata = {
  manifest: "/panel.webmanifest",
};
