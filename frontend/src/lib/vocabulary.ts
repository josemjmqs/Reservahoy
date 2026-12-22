import type { BusinessKind } from "./business-kind";

// Textos que dependen del rubro del negocio (docs/tipos-de-negocio.md). Van
// como frases enteras, no palabras sueltas: en español cambian el género y el
// número ("Ningún profesional" / "Ninguna cancha"). El panel los lee con
// useVocabulary() (lib/me.tsx) y las páginas que ven los clientes con
// vocabularyFor(kind), con el rubro que trae la API. Solo entran las frases que nombran
// a quien atiende, al equipo, los servicios o "Completada"; "Guardar",
// "Cancelar", las páginas legales y los textos de Mercado Pago no. Sin React
// ni dependencias, para que el backend pueda importarlo en sus pruebas
export interface Vocabulary {
  // Quien atiende (o lo que se reserva)
  member: string;
  allMembers: string;
  memberNamePlaceholder: string;
  // Etiqueta del rol que no es dueño, en Equipo
  staffRole: string;
  memberServices: string;
  noMemberServices: string;
  createServicesFirst: string;
  // Equipo
  team: string;
  teamIntro: string;
  backToTeam: string;
  inviteAccess: string;
  // Al invitar a alguien que no atiende como recepción: lo que podrá hacer
  inviteReceptionAccess: string;
  // Equipo sin nadie que atienda (un negocio de canchas recién registrado)
  noMembers: string;
  // Al editar: si atiende (aparece para reservar) o pasa al bloque de
  // quienes no atienden
  bookableToggle: string;
  // El bloque de quienes no atienden: entran al panel y no se reservan
  nonBookableTitle: string;
  nonBookableIntro: string;
  nonBookableNamePlaceholder: string;
  // Foto de quien atiende, en los rubros que la usan (kindFeatures
  // memberPhotos): el texto de ayuda y el alt de la vista previa
  memberPhotoHint: string;
  memberPhotoAlt: string;
  // Horario de un miembro, visto por el dueño
  hoursTitle: string;
  hoursIntro: string;
  // Quien no atiende elige en Horario de quién es y puede ponerlo en todos
  copyHoursToAll: string;
  copyHoursToAllConfirm: string;
  // Servicios
  services: string;
  // [singular, plural], en minúscula: "1 servicio", "3 servicios". Por ahora
  // masculino: CatalogOrder escribe "los servicios"
  serviceNoun: [string, string];
  newService: string;
  orderServices: string;
  noServices: string;
  serviceNamePlaceholder: string;
  serviceCategoryPlaceholder: string;
  serviceSubcategoryPlaceholder: string;
  serviceDuration: string;
  // En la lista de Servicios: "45 min de atención". Plantilla con {min}
  serviceDurationLine: string;
  serviceCategoryHint: string;
  serviceTotalDuration: string;
  serviceTotalDurationHint: string;
  serviceDescriptionHint: string;
  servicePhotoAlt: string;
  servicePhotoFailed: string;
  // Productos: qué son (el aviso de arriba de la lista) y los ejemplos del
  // formulario. En canchas no se venden: se arriendan con la cancha
  productsIntro: string;
  // Cómo los piden los clientes: sumados a una reserva
  productsInBooking: string;
  productNamePlaceholder: string;
  productCategoryPlaceholder: string;
  productSubcategoryPlaceholder: string;
  // Estado COMPLETED de una reserva y su botón
  completed: string;
  // Aviso de servicio listo (CompleteBookingDialog y la Agenda). Plantillas:
  // {customer} y {email} los pone la pantalla (fill, templateParts)
  completeDialogTitle: string;
  completeDialogBody: string;
  completeDialogSubmit: string;
  completedNoticeSent: string;
  // "Nueva reserva" en la Agenda (docs/plan-reservas-panel.md): el botón y el
  // título de la hoja, y el aviso al anotarla. Plantilla: {day}, {time} y
  // {member} los pone la Agenda
  newBooking: string;
  newBookingHint: string;
  // Desde un espacio libre de la grilla, que ya trae el día y la hora
  newBookingServiceHint: string;
  bookingCreated: string;
  // Página pública y de la reserva
  todayOpenFrom: string; // "Hoy atiende de 10:00 a 19:00"
  todayClosed: string;
  chooseService: string; // el título de arriba de la lista de servicios
  // [singular, plural] con mayúscula: la fila "Servicios" del comprobante
  serviceLabel: [string, string];
  servicesInRow: string; // "2 servicios seguidos · 1 h 30 min"
  sameMemberNote: string;
  noMemberForServices: string;
  noServicesAvailable: string;
  unpricedServicesNote: string;
  // Productos en la página pública: arriba de una categoría de productos, y
  // en el resumen de abajo si solo se eligieron productos
  productsPublicNote: string;
  productsNeedService: string;
  // Ajustes: correo y avisos de reservas nuevas
  allBookingsHint: string;
  ownBookings: string;
  bookingEmailDetails: string;
  pushDetails: string;
}

export const DEFAULT_VOCABULARY: Vocabulary = {
  member: "Profesional",
  allMembers: "Todos los profesionales",
  memberNamePlaceholder: "Nombre del profesional",
  staffRole: "Profesional",
  memberServices: "Servicios que realiza",
  noMemberServices: "Sin servicios: no recibe reservas",
  createServicesFirst: "Primero crea servicios.",
  team: "Equipo",
  teamIntro:
    "Agrega profesionales, define qué servicios hace cada uno y su horario.",
  backToTeam: "← Volver al equipo",
  inviteAccess:
    "Al aceptar tendrá acceso a todo el panel, igual que tú: agenda, servicios, equipo y datos del negocio.",
  inviteReceptionAccess:
    "Maneja la agenda y los bloqueos de todo el equipo. No cambia servicios, equipo ni datos del negocio.",
  noMembers: "Aún no hay profesionales.",
  bookableToggle: "Atiende clientes",
  nonBookableTitle: "No atienden",
  nonBookableIntro:
    "Tienen acceso al panel, pero no aparecen para reservar ni tienen horario.",
  nonBookableNamePlaceholder: "Nombre de la persona",
  memberPhotoHint:
    "Opcional. Aparece al elegir quién atiende en tu página. JPG, PNG o WebP; se ajusta de tamaño automáticamente",
  memberPhotoAlt: "Foto del profesional",
  hoursTitle: "Horario de atención",
  hoursIntro:
    "Marca los días en que atiende y define su horario. El almuerzo corta el día: esa franja no se ofrece a los clientes.",
  copyHoursToAll: "Copiar a todos los profesionales",
  copyHoursToAllConfirm:
    "¿Poner este horario a todos los profesionales? Reemplaza el horario de cada uno.",
  services: "Servicios",
  serviceNoun: ["servicio", "servicios"],
  newService: "Nuevo servicio",
  orderServices: "Ordenar servicios",
  noServices: "Aún no tienes servicios.",
  serviceNamePlaceholder: "Ej. Corte clásico",
  serviceCategoryPlaceholder: "Ej. Cortes de pelo",
  serviceSubcategoryPlaceholder: "Ej. Hombre",
  serviceDuration: "Tiempo de atención (min)",
  serviceDurationLine: "{min} min de atención",
  serviceCategoryHint: "Utilízalo para agrupar servicios",
  serviceTotalDuration: "Duración total del servicio",
  serviceTotalDurationHint:
    "Opcional, solo necesario si el servicio tiene una duración mayor al tiempo de atención",
  serviceDescriptionHint: "Opcional. Indica en qué consiste el servicio",
  servicePhotoAlt: "Foto del servicio",
  servicePhotoFailed: "El servicio se creó, pero la foto no se pudo subir",
  productsIntro:
    "Los productos son lo que vendes y tus clientes retiran, como un repuesto o un shampoo: no tienen duración ni ocupan tu agenda.",
  productsInBooking:
    "Aparecen en tu página: tus clientes los suman a su reserva o los piden solos para retirar.",
  productNamePlaceholder: "Ej. Filtro de aceite",
  productCategoryPlaceholder: "Ej. Repuestos",
  productSubcategoryPlaceholder: "Ej. Filtros",
  completed: "Completada",
  completeDialogTitle: "Avisar que está listo",
  completeDialogBody:
    "Le estás avisando a {customer} que su servicio está terminado. Le enviaremos un correo a {email} para que pase a buscarlo.",
  completeDialogSubmit: "Completar y avisar",
  completedNoticeSent:
    "Le avisamos a {customer} por correo que su servicio está listo.",
  newBooking: "Nueva reserva",
  newBookingHint: "Elige el servicio, el día y la hora.",
  newBookingServiceHint: "Elige el servicio.",
  bookingCreated: "Reserva anotada: {day} a las {time}, con {member}.",
  todayOpenFrom: "Hoy atiende de",
  todayClosed: "Hoy no atiende",
  chooseService: "Selecciona tus servicios",
  serviceLabel: ["Servicio", "Servicios"],
  servicesInRow: "servicios seguidos",
  sameMemberNote:
    "Se hacen seguidos, en este orden y con un mismo profesional.",
  noMemberForServices:
    "Ningún profesional hace todos estos servicios en una misma visita. Quita alguno o resérvalos por separado.",
  noServicesAvailable: "Sin servicios disponibles.",
  unpricedServicesNote: "Los servicios sin precio se pagan en el local.",
  productsPublicNote:
    "Súmalos a tu reserva o pídelos solos y los retiras en el local.",
  productsNeedService: "Elige al menos un servicio para reservar.",
  allBookingsHint: "Las de cualquier profesional.",
  ownBookings: "Solo las que atiendo yo",
  bookingEmailDetails:
    "con el servicio, la hora y los datos de contacto del cliente.",
  pushDetails:
    "Una notificación por cada reserva que te llega por correo, con el servicio, el día y la hora (sin los datos del cliente).",
};

// Canchas: lo que se reserva es una cancha (femenino: "Todas las canchas",
// "Ninguna cancha") y los servicios son arriendos (masculino, como lo que
// escribe CatalogOrder: "los arriendos"). Al marcar una reserva "Jugada", el
// correo agradece en vez de decir que pase a buscar algo
const COURTS: Partial<Vocabulary> = {
  member: "Cancha",
  allMembers: "Todas las canchas",
  memberNamePlaceholder: "Ej. Cancha 1",
  staffRole: "Cancha",
  memberServices: "Arriendos que ofrece",
  noMemberServices: "Sin arriendos: no recibe reservas",
  createServicesFirst: "Primero crea arriendos.",
  memberPhotoHint:
    "Opcional. Aparece al elegir la cancha en tu página. JPG, PNG o WebP; se ajusta de tamaño automáticamente",
  memberPhotoAlt: "Foto de la cancha",
  team: "Canchas",
  teamIntro:
    "Agrega tus canchas, define qué arriendos ofrece cada una y su horario.",
  backToTeam: "← Volver a las canchas",
  inviteAccess:
    "Al aceptar tendrá acceso a todo el panel, igual que tú: agenda, arriendos, canchas y datos del negocio.",
  inviteReceptionAccess:
    "Maneja la agenda y los bloqueos de todas las canchas. No cambia arriendos, canchas ni datos del negocio.",
  noMembers: "Aún no tienes canchas. Agrega la primera arriba.",
  nonBookableTitle: "Personas con acceso",
  nonBookableIntro:
    "Entran al panel para ver la agenda y administrar el negocio. No se arriendan.",
  hoursTitle: "Horario de la cancha",
  hoursIntro:
    "Marca los días en que se arrienda y define su horario. El almuerzo corta el día: esa franja no se ofrece a los clientes.",
  copyHoursToAll: "Copiar a todas las canchas",
  copyHoursToAllConfirm:
    "¿Poner este horario a todas las canchas? Reemplaza el horario de cada una.",
  services: "Arriendos",
  serviceNoun: ["arriendo", "arriendos"],
  newService: "Nuevo arriendo",
  orderServices: "Ordenar arriendos",
  noServices: "Aún no tienes arriendos.",
  serviceNamePlaceholder: "Ej. Futbolito 1 hora",
  serviceCategoryPlaceholder: "Ej. Futbolito",
  serviceSubcategoryPlaceholder: "Ej. Techada",
  // una sola duración: canchas no tiene duración total (kindFeatures)
  serviceDuration: "Duración (min)",
  serviceDurationLine: "{min} min",
  serviceCategoryHint: "Utilízalo para agrupar arriendos",
  serviceDescriptionHint: "Opcional. Indica qué incluye el arriendo",
  servicePhotoAlt: "Foto del arriendo",
  servicePhotoFailed: "El arriendo se creó, pero la foto no se pudo subir",
  productsIntro:
    "Los productos son lo que arriendas o vendes junto con la cancha, como una pelota, petos o bebidas: no tienen duración ni ocupan una cancha.",
  productsInBooking:
    "Aparecen en tu página y tus clientes los suman a su arriendo.",
  productNamePlaceholder: "Ej. Arriendo de pelota",
  productCategoryPlaceholder: "Ej. Implementos",
  productSubcategoryPlaceholder: "Ej. Pelotas",
  completed: "Jugada",
  newBooking: "Nuevo arriendo",
  newBookingHint: "Elige el arriendo, el día y la hora.",
  newBookingServiceHint: "Elige el arriendo.",
  bookingCreated: "Arriendo anotado: {day} a las {time}, en {member}.",
  todayOpenFrom: "Hoy abre de",
  todayClosed: "Hoy cerrado",
  chooseService: "Selecciona tus arriendos",
  serviceLabel: ["Arriendo", "Arriendos"],
  servicesInRow: "arriendos seguidos",
  sameMemberNote: "Se juegan seguidos, en este orden y en la misma cancha.",
  noMemberForServices:
    "Ninguna cancha tiene todos estos arriendos seguidos. Quita alguno o resérvalos por separado.",
  noServicesAvailable: "Sin arriendos disponibles.",
  unpricedServicesNote: "Los arriendos sin precio se pagan en el recinto.",
  productsPublicNote: "Súmalos a tu arriendo y los recibes en el recinto.",
  productsNeedService: "Elige al menos un arriendo para reservar.",
  allBookingsHint: "Las de cualquier cancha.",
  bookingEmailDetails:
    "con el arriendo, la hora y los datos de contacto del cliente.",
  pushDetails:
    "Una notificación por cada reserva que te llega por correo, con el arriendo, el día y la hora (sin los datos del cliente).",
};

// Lo que cambia cada rubro sobre los textos por defecto. Qué cambia en cada uno
// se decide de a uno (docs/tipos-de-negocio.md); los vacíos usan los de siempre
const BY_KIND: Record<BusinessKind, Partial<Vocabulary>> = {
  HAIR: {},
  BEAUTY: {},
  DENTAL: {},
  MECHANIC: {},
  COURTS,
  OTHER: {},
};

// Sin rubro (un backend anterior que no lo manda) o uno desconocido, los
// textos por defecto
export function vocabularyFor(
  kind: BusinessKind | undefined,
  byKind: Partial<Record<string, Partial<Vocabulary>>> = BY_KIND,
): Vocabulary {
  return { ...DEFAULT_VOCABULARY, ...((kind && byKind[kind]) ?? {}) };
}

// "Sin servicios", "1 servicio", "3 servicios"
export const countLabel = (n: number, [one, many]: [string, string]) =>
  n === 0 ? `Sin ${many}` : n === 1 ? `1 ${one}` : `${n} ${many}`;

// Reemplaza {nombre} por su valor; un nombre sin valor queda tal cual
export function fill(template: string, values: Record<string, string>) {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.hasOwn(values, key) ? values[key] : match,
  );
}

// Una plantilla en partes, para poner algo que no es texto (un <strong>) en
// cada {nombre}: los índices pares son texto y los impares, nombres
export const templateParts = (template: string) => template.split(/\{(\w+)\}/);
