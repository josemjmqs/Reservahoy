import type { Metadata, Viewport } from "next";

// El panel como app instalable (PWA). El manifest es un archivo estático
// (public/panel.webmanifest) y no app/manifest.ts, porque Next enlaza ese en
// todas las páginas: un cliente que agrega a inicio la página de su negocio se
// llevaría un ícono que abre el panel. Solo lo enlazan el panel y /login (desde
// donde también se puede agregar a inicio)
//
// appleWebApp: en iPhone, agregada a inicio se abre a pantalla completa con
// ese nombre bajo el ícono (el ícono es app/apple-icon.png). statusBarStyle
// "default": la barra de la hora y la batería va blanca y sobre el contenido
// no; aun así el encabezado del panel deja safe-area-inset-top por si el
// sistema dibuja la página debajo de ella
export const PANEL_APP_METADATA: Metadata = {
  manifest: "/panel.webmanifest",
  appleWebApp: {
    capable: true,
    title: "Reservahoy",
    statusBarStyle: "default",
  },
};

// Blanco como el encabezado del panel: la barra de estado de Android (y la de
// direcciones de Chrome) se ve como parte de él. Solo en el panel y /login: la
// página pública lleva arriba el color del negocio. Se suma al viewport de
// app/layout.tsx (viewportFit: "cover" sigue)
export const PANEL_APP_VIEWPORT: Viewport = {
  themeColor: "#ffffff",
};
