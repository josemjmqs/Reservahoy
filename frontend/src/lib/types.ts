import type { BookingProductLine } from "./booking-products";
import type { BusinessKind } from "./business-kind";

export interface Service {
  id: string;
  name: string;
  description: string | null;
  durationMin: number;
  totalMin: number | null;
  // máximo si la duración total es un rango ("2 a 3 días"); con él, totalMin es el mínimo
  totalMaxMin?: number | null; // opcional: un backend anterior no lo manda
  price: number | null;
  active: boolean;
  category: string | null;
  subcategories: string[]; // niveles bajo la categoría, en orden
  imageUrl: string | null;
}

// Algo que el negocio vende y el cliente retira (docs/plan-productos.md): sin
// duración ni profesionales. El precio es obligatorio
export interface Product {
  id: string;
  name: string;
  description: string | null;
  price: number;
  active: boolean;
  category: string | null;
  subcategories: string[];
  imageUrl: string | null;
}

export interface WorkingHour {
  weekday: number;
  opensAt: string;
  closesAt: string;
  breakStartsAt: string | null;
  breakEndsAt: string | null;
}

export interface PublicBusiness {
  name: string;
  slug: string;
  timezone: string;
  phone: string | null;
  address: string | null;
  // Usuario de Instagram, sin @; sin el campo (backend anterior), ninguno
  instagram?: string | null;
  brandColor: string | null;
  // Sin el campo (backend anterior), el clásico
  publicStyle?: PublicStyle;
  // Rubro: los textos de la página (vocabularyFor). Opcional porque un backend
  // anterior no lo manda
  kind?: BusinessKind;
  logoUrl: string | null; // el recorte circular (estilo clásico)
  // El original con su proporción, para la Vitrina; null en un logo subido
  // antes de guardarlo (y sin el campo en un backend anterior): se usa logoUrl
  logoFullUrl?: string | null;
  acceptsBookings: boolean;
  // Negocio de demostración: se puede probar la reserva, pero no se guarda
  demo: boolean;
  // Hoy en la zona del negocio ("YYYY-MM-DD"), como en la Agenda: de
  // madrugada, mientras dura la jornada del día anterior, sigue siendo ese día
  // (docs/plan-medianoche.md). La grilla de días parte aquí. Opcional mientras
  // responda un backend anterior: sin él, el día del navegador
  today?: string;
  // Hoy, de la primera apertura al último cierre del equipo ("HH:mm"); null si
  // hoy no atiende nadie (AvailabilityService.todayHours)
  todayHours: { opensAt: string; closesAt: string } | null;
  // Días de las próximas dos semanas en que no atiende nadie ("YYYY-MM-DD"),
  // para marcarlos en la grilla (AvailabilityService.dailyHours). Opcional
  // mientras el backend anterior siga respondiendo durante un despliegue
  closedDays?: string[];
  // Si se paga al reservar: el porcentaje sobre los servicios con precio y la
  // política que acepta el cliente; null si no. Opcional mientras responda un
  // backend anterior (docs/plan-pagos.md, 2b). orders: si también se paga al
  // pedir productos (docs/plan-cobro-pedidos.md); sin el campo, no
  deposit?: { percent: number; policy: string; orders?: boolean } | null;
  // Hasta cuántos minutos antes se cancela con el enlace (0, hasta que
  // empieza; null, solo hablando con el negocio; docs/plan-cancelacion.md).
  // Sin el campo (un backend anterior), el formulario no dice nada
  cancelNoticeMinutes?: number | null;
  services: Omit<Service, "active">[];
  // Los productos activos, en su orden (docs/plan-productos.md, 2a), que el
  // cliente suma a su reserva (2e). Opcional mientras responda un backend
  // anterior
  products?: Omit<Product, "active">[];
  members: {
    id: string;
    displayName: string;
    services: { serviceId: string }[];
    // Solo en un rubro que la usa (canchas); null sin foto. Opcional mientras
    // responda un backend anterior
    imageUrl?: string | null;
  }[];
}

export interface BookingResult {
  id: string;
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  manageToken: string;
  // Los productos sumados, con el precio de cuando se reservó, para el
  // comprobante. Opcional mientras responda un backend anterior
  // (docs/plan-productos.md, PR 2c)
  products?: BookingProductLine[];
  // Si se cobra al reservar: la reserva queda por pagar y el cliente sigue en
  // la página de pago de Mercado Pago
  payment?: { amount: number; total: number; checkoutUrl: string } | null;
}

export type BookingStatus =
  | "PENDING"
  | "CONFIRMED"
  | "COMPLETED"
  | "CANCELLED"
  | "NO_SHOW";
export type SettableStatus = Exclude<BookingStatus, "PENDING">;

// Se puede marcar Completada (y avisar al cliente) desde una reserva activa o
// desde "No se presentó", por si se marcó por error y el cliente sí vino. La
// misma regla que COMPLETABLE en el backend (agenda.service.ts); lo revisa
// backend/src/shared-rules.spec.ts
export const canComplete = (status?: string) =>
  status === "PENDING" || status === "CONFIRMED" || status === "NO_SHOW";

export interface AgendaBooking {
  id: string;
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  notes: string | null;
  services: { name: string; durationMin: number }[];
  // Productos sumados a la reserva. Opcional mientras responda un backend
  // anterior (docs/plan-productos.md, PR 2c)
  products?: BookingProductLine[];
  member: { id: string; displayName: string };
  customer: { name: string; email: string | null; phone: string | null };
  // Si se cobró al reservar; null si no. Opcional mientras responda un
  // backend anterior (docs/plan-pagos.md, PR 3)
  payment?: BookingPayment | null;
}

// Estado del cobro de una reserva (Payment.status en el backend)
export type BookingPaymentStatus =
  | "PENDING"
  | "APPROVED"
  | "EXPIRED"
  | "CANCELLED"
  // El negocio la confirmó sin el pago ("Confirmar sin pago" en la Agenda)
  | "WAIVED"
  | "UNMATCHED"
  | "REFUNDED"
  | "CHARGED_BACK";

export interface BookingPayment {
  status: BookingPaymentStatus;
  // Lo cobrado y la suma de los servicios con precio, en pesos
  amount: number;
  total: number;
  // Hasta cuándo se retiene la hora mientras está por pagar
  expiresAt: string;
  paidAt: string | null;
  // Lo devuelto desde Mercado Pago (una devolución parcial deja el pago
  // APPROVED). Opcional mientras responda un backend anterior
  refundedAmount?: number;
}

// Un pago que llegó sin reserva o sin pedido (UNMATCHED) y que ningún dueño
// marcó como resuelto: GET /agenda/unmatched, solo los dueños
export type UnmatchedPayment = UnmatchedBookingPayment | UnmatchedOrderPayment;

interface UnmatchedCommon {
  id: string;
  amount: number;
  refundedAmount: number;
  paidAt: string | null;
  customer: { name: string; email: string | null; phone: string | null };
}

// La hora la tomó otro, o se canceló antes del pago. `kind` falta en un
// backend anterior
export interface UnmatchedBookingPayment extends UnmatchedCommon {
  kind?: "booking";
  startsAt: string;
  member: { displayName: string };
  services: string[];
}

// El pedido se canceló antes del pago (docs/plan-cobro-pedidos.md)
export interface UnmatchedOrderPayment extends UnmatchedCommon {
  kind: "order";
  products: { name: string; quantity: number }[];
}

export interface ManagedBooking {
  id: string;
  startsAt: string;
  endsAt: string;
  status: BookingStatus;
  services: { name: string; durationMin: number }[];
  // Productos sumados y lo que suma todo (servicios y productos), con los
  // precios de cuando se reservó; null si un servicio no tiene precio (se
  // paga en el local). Opcionales mientras responda un backend anterior
  // (docs/plan-productos.md, PR 2c)
  products?: BookingProductLine[];
  total?: number | null;
  business: {
    name: string;
    timezone: string;
    phone: string | null;
    address: string | null;
    // Rubro: los textos de la página (vocabularyFor). Opcional porque un
    // backend anterior no lo manda
    kind?: BusinessKind;
    // Hasta cuántos minutos antes puede cancelar con el enlace (0, hasta que
    // empieza; null, solo hablando con el negocio). Sin él (un backend
    // anterior), como antes: hasta que empieza
    cancelNoticeMinutes?: number | null;
  };
  // El cobro al reservar, si hubo; la dirección para pagar solo mientras está
  // por pagar
  payment?: ManagedPayment | null;
}

export interface ManagedPayment {
  status: BookingPaymentStatus;
  amount: number;
  total: number;
  policyText: string;
  checkoutUrl: string | null;
  expiresAt: string;
  paidAt: string | null;
  refundedAmount?: number;
}

// RECEPTION ve toda la agenda sin atender (docs/plan-recepcion.md). Qué puede
// cada uno se decide con isOwner, nunca comparando con un rol
export type MemberRole = "OWNER" | "STAFF" | "RECEPTION";
// Con qué rol se invita a quien no atiende (a quien atiende, siempre dueño)
export type InviteRole = "OWNER" | "RECEPTION";

export interface TeamMember {
  id: string;
  displayName: string;
  role: MemberRole;
  bookable: boolean;
  active: boolean;
  services: { serviceId: string }[];
  // Foto de quien atiende (en canchas, kindFeatures.memberPhotos). Opcional
  // mientras responda un backend anterior
  imageUrl?: string | null;
  // 'active': tiene cuenta; 'invited': invitación vigente; 'none': sin cuenta
  account: "active" | "invited" | "none";
  // Solo llega cuando quien pide es el dueño
  // role: con qué rol queda al aceptar (opcional: un backend anterior no lo
  // manda; sin él, dueño)
  invitation?: { email: string; expiresAt: string; role?: InviteRole } | null;
}

// GET /auth/me: la cuenta y su membresía activa (sin ella responde 403)
export interface Me {
  id: string;
  name: string;
  email: string;
  emailVerifiedAt: string | null;
  membership: {
    memberId: string;
    role: MemberRole;
    displayName: string;
    // Si atiende (aparece para reservar). Opcional porque un backend anterior
    // no lo manda: sin él, atiende
    bookable?: boolean;
    business: {
      id: string;
      name: string;
      slug: string;
      // Panel de demostración: solo lectura (el backend rechaza los cambios)
      demo: boolean;
      // Rubro: elige los textos (useVocabulary). Opcional porque un backend
      // anterior no lo manda
      kind?: BusinessKind;
      // Si vende productos (tiene uno activo) o ya tiene pedidos: la pestaña
      // Pedidos y su planilla salen solo entonces. Opcional mientras responda
      // un backend anterior: sin él, no
      sellsProducts?: boolean;
    };
  };
}

// Lo que muestra la página de una invitación antes de aceptarla
export interface InvitationPreview {
  businessName: string;
  memberName: string;
  email: string;
  expiresAt: string;
  // Con qué rol entrará; un backend anterior no lo manda (sin él, dueño)
  role?: MemberRole;
}

export interface TimeBlock {
  id: string;
  startsAt: string;
  endsAt: string;
  reason: string | null;
  allDay: boolean;
  member: { id: string; displayName: string } | null;
}

export interface TimeBlockList {
  timezone: string;
  blocks: TimeBlock[];
}

// Qué reservas nuevas llegan por correo: todas las del negocio (solo un
// dueño), solo las que atiende o ninguna
export type NotifyScope = "ALL" | "OWN" | "NONE";

export interface Settings {
  newBookings: NotifyScope;
  email: string;
}

// Estilo de la página pública: el clásico (franja de color arriba), "Vitrina"
// (logo en grande y página teñida con el color del negocio) o "Portada" (como
// la Vitrina, pero el logo cubre la pantalla con los datos encima)
export type PublicStyle = "CLASSIC" | "SHOWCASE" | "COVER";

export interface BusinessInfo {
  name: string;
  slug: string;
  phone: string | null;
  address: string | null;
  instagram?: string | null; // sin @; sin el campo (backend anterior), ninguno
  brandColor: string | null;
  publicStyle?: PublicStyle; // sin el campo (backend anterior), el clásico
  kind?: BusinessKind; // rubro; sin el campo (backend anterior), Otro
  logoUrl: string | null; // el recorte circular (estilo clásico)
  // El original con su proporción (Vitrina); null en un logo subido antes de
  // guardarlo, y sin el campo en un backend anterior: se usa logoUrl
  logoFullUrl?: string | null;
  // Pago al reservar; sin los campos (backend anterior), en el local
  depositPercent?: number | null;
  paymentPolicy?: string | null;
  // Hasta cuántos minutos antes el cliente cancela con su enlace (0, hasta que
  // empieza; null, solo hablando con el negocio). Sin el campo, un backend
  // anterior
  cancelNoticeMinutes?: number | null;
}

// GET /payments/account: la cuenta de Mercado Pago del negocio (solo un dueño)
export interface PaymentStatus {
  available: boolean; // false: el servidor no tiene las claves de los cobros
  account: {
    mpUserId: string;
    connectedAt: string;
    needsReconnect: boolean; // Mercado Pago ya no acepta la conexión
  } | null;
}
