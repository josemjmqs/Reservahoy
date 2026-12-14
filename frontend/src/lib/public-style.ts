import type { PublicStyle } from "./types";

// La Vitrina y la Portada comparten el tema de la página (globals.css,
// `data-public-style="showcase"`: fondo y grises teñidos con el color del
// negocio, píldoras) y el logo original con su proporción (logoFullUrl). Solo
// cambia el encabezado: la Vitrina pone el logo entero arriba y la Portada lo
// usa de fondo, cubriendo la pantalla, con los datos del negocio encima
export const tintedStyle = (style: PublicStyle | undefined) =>
  style === "SHOWCASE" || style === "COVER";
