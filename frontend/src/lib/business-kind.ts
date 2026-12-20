// Rubros del negocio (docs/tipos-de-negocio.md), con el nombre que ve el dueño.
// Deben ser los mismos que el enum BusinessKind de Prisma: lo revisa
// backend/src/shared-rules.spec.ts. Sin React ni dependencias, para que el spec
// del backend pueda importarlo
export const BUSINESS_KINDS = [
  { value: "HAIR", label: "Barbería y peluquería" },
  { value: "BEAUTY", label: "Estética" },
  { value: "DENTAL", label: "Dentista" },
  { value: "MECHANIC", label: "Mecánico" },
  { value: "COURTS", label: "Canchas" },
  { value: "OTHER", label: "Otro" },
] as const;

export type BusinessKind = (typeof BUSINESS_KINDS)[number]["value"];

// Lo que cambia en el funcionamiento según el rubro: la misma tabla que
// kindFeatures del backend (backend/src/business/kind-features.ts; iguales:
// shared-rules.spec.ts). Las pantallas preguntan por la función, nunca por el
// rubro suelto
export interface KindFeatures {
  // Correo al cliente al completar: sin él, "Completada" (en canchas,
  // "Jugada") la marca directo, sin el diálogo de las fotos
  completedEmail: boolean;
  // Si se puede invitar al panel a quien atiende: en canchas, una cancha no
  // tiene "Invitar" (las personas con acceso sí)
  inviteBookable: boolean;
  // Duración total del servicio, además del tiempo de atención: en canchas
  // no, el arriendo tiene una sola duración ("Duración"); en barbería y
  // peluquería tampoco, solo el tiempo de atención
  totalDuration: boolean;
  // Si quien atiende y se agrega parte con el horario de los que ya atienden
  // (en canchas sí: la cancha nueva queda lista para arrendarse)
  copyHoursToNew: boolean;
  // Foto de quien atiende (en Equipo y al elegirlo en la página pública):
  // la del profesional o, en canchas, la de la cancha. Hoy todos los rubros
  // la usan; nunca la de una persona con acceso que no atiende
  memberPhotos: boolean;
  // En la página pública, tocar cualquier parte de la tarjeta de un servicio
  // lo elige (o lo quita), no solo el "+". En canchas sí: el arriendo se elige
  // de un toque; la descripción se lee entera en la tarjeta (sin detalle que
  // abrir)
  cardSelects: boolean;
  // Foto de cada servicio: en canchas no (la foto es la de la cancha), así
  // que el formulario de los arriendos no la ofrece
  servicePhotos: boolean;
  // Si en Equipo se pasa a alguien entre quienes atienden y quienes no (la
  // casilla al editar). En canchas no: una cancha no se vuelve persona con
  // acceso ni al revés
  switchBookable: boolean;
  // Pedir solo productos en la página pública ("Hacer pedido"), sin reserva.
  // En canchas no: los productos se llevan con el arriendo (la barra sigue
  // diciendo productsNeedService) y no hay pestaña Pedidos
  productOrders: boolean;
}

const DEFAULT_FEATURES: KindFeatures = {
  completedEmail: true,
  inviteBookable: true,
  totalDuration: true,
  copyHoursToNew: false,
  memberPhotos: true,
  cardSelects: false,
  servicePhotos: true,
  switchBookable: true,
  productOrders: true,
};

const FEATURES_BY_KIND: Partial<Record<BusinessKind, Partial<KindFeatures>>> = {
  HAIR: {
    totalDuration: false,
  },
  COURTS: {
    completedEmail: false,
    inviteBookable: false,
    totalDuration: false,
    copyHoursToNew: true,
    cardSelects: true,
    servicePhotos: false,
    switchBookable: false,
    productOrders: false,
  },
};

export function kindFeatures(
  kind: BusinessKind | null | undefined,
): KindFeatures {
  return { ...DEFAULT_FEATURES, ...(kind && FEATURES_BY_KIND[kind]) };
}
