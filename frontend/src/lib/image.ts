import { api } from "@/lib/api";
import type { BookingStatus, BusinessInfo, Service } from "@/lib/types";

const MAX_SIDE = 1200; // px del lado más largo
const QUALITY = 0.82;

// Reduce la foto en el navegador antes de subirla: una foto de celular pasa de
// 3-5 MB a ~150 KB, así sube rápido y casi no ocupa espacio en el bucket.
// `fallback` es el formato si el navegador no genera WebP: PNG para un logo,
// que suele tener fondo transparente (JPG lo dejaría negro)
export async function resizeImage(
  file: File,
  { maxSide = MAX_SIDE, fallback = "image/jpeg" } = {},
): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("No se pudo leer la imagen. Prueba con una foto JPG o PNG");
  }
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return encodeCanvas(canvas, fallback);
}

// WebP, o `fallback` si el navegador no lo genera
export async function encodeCanvas(canvas: HTMLCanvasElement, fallback: string) {
  const encode = (type: string) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, QUALITY));
  // Safari antiguo no genera WebP: en ese caso entrega PNG y usamos el de respaldo
  const webp = await encode("image/webp");
  if (webp?.type === "image/webp") return webp;
  const other = await encode(fallback);
  if (!other) throw new Error("No se pudo procesar la imagen");
  return other;
}

const EXT: Record<string, string> = { "image/webp": "webp", "image/png": "png" };
const fileName = (blob: Blob, name: string) => `${name}.${EXT[blob.type] ?? "jpg"}`;

// Foto de un servicio, un producto o una cancha (members): las rutas
// responden igual
type CatalogKind = "services" | "products" | "members";

export async function uploadCatalogImage<T>(
  kind: CatalogKind,
  id: string,
  file: File,
) {
  const blob = await resizeImage(file);
  const body = new FormData();
  body.append("image", blob, fileName(blob, "foto"));
  return api<T>(`/${kind}/${id}/image`, { method: "POST", body });
}

export function removeCatalogImage<T>(kind: CatalogKind, id: string) {
  return api<T>(`/${kind}/${id}/image`, { method: "DELETE" });
}

export const uploadServiceImage = (serviceId: string, file: File) =>
  uploadCatalogImage<Service>("services", serviceId, file);

export const removeServiceImage = (serviceId: string) =>
  removeCatalogImage<Service>("services", serviceId);

// Lados largos con que se intenta guardar el original del logo (el que usa la
// Vitrina, a todo el ancho): el primero cuyo archivo quepa en el límite de la
// API (2 MB). 2560 px para que llene una pantalla grande sin agrandarse; un
// logo con mucho detalle, como una foto, o el respaldo PNG de un Safari
// antiguo pueden necesitar uno menor. Nunca se agranda
const LOGO_ORIGINAL_SIDES = [2560, 1600, 1200, 800];
const LOGO_MAX_BYTES = 1.9 * 1024 * 1024; // bajo los 2 MB del backend

// El original del logo, con su proporción, reducido para subirlo
export async function encodeLogoOriginal(bitmap: ImageBitmap): Promise<Blob> {
  let blob: Blob | null = null;
  for (const side of LOGO_ORIGINAL_SIDES) {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas
      .getContext("2d")!
      .drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    // PNG si no hay WebP: el logo puede tener fondo transparente
    blob = await encodeCanvas(canvas, "image/png");
    if (blob.size <= LOGO_MAX_BYTES) break;
  }
  return blob!;
}

// El LogoCropper manda las dos versiones del logo: el recorte circular del
// estilo clásico (cuadrado de 512 px) y el original reducido, para la Vitrina
export async function uploadBusinessLogo(logo: Blob, full: Blob) {
  const body = new FormData();
  body.append("logo", logo, fileName(logo, "logo"));
  body.append("logoFull", full, fileName(full, "logo-original"));
  return api<BusinessInfo>("/business/logo", { method: "POST", body });
}

// Completa una reserva desde la agenda. Las fotos (opcionales, ya reducidas
// con resizeImage al elegirlas) van dentro del correo de "servicio listo"; el
// servidor no las guarda
export async function completeBooking(id: string, photos: Blob[]) {
  const body = new FormData();
  for (const [index, blob] of photos.entries()) {
    body.append("photos", blob, fileName(blob, `foto-${index + 1}`));
  }
  return api<{ id: string; status: BookingStatus; notified: boolean }>(
    `/agenda/${id}/complete`,
    { method: "POST", body },
  );
}

export function removeBusinessLogo() {
  return api<BusinessInfo>("/business/logo", { method: "DELETE" });
}
