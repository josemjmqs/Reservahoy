import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { DateTime } from 'luxon';
import { Resend } from 'resend';
import * as Sentry from '@sentry/nestjs';
import { scrubText } from '../monitoring/scrub';
import type { BusinessKind } from '@prisma/client';
import { emailVocabularyFor, fill } from './vocabulary';
import { isErasedEmail } from '../customers/erased';
import { productLine } from '../bookings/booking-products';
import { cancelDeadline } from '../bookings/cancel-notice';

type EmailOptions = Parameters<Resend['emails']['send']>[0];
interface SendError {
  name: string;
  message: string;
  statusCode: number | null;
}

// Fallas pasajeras de Resend (saturación, error interno o sin conexión): vale la
// pena reintentar. Las definitivas (clave inválida, dirección mal escrita, cuota
// del día agotada) fallarían igual, así que no se reintentan
const TRANSIENT = new Set([
  'rate_limit_exceeded',
  'application_error',
  'internal_server_error',
  'concurrent_idempotent_requests',
]);
export const isTransient = (e: SendError) =>
  TRANSIENT.has(e.name) || (e.statusCode !== null && e.statusCode >= 500);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface BookingEmailData {
  // Sin correo (una reserva anotada desde el panel), no se le escribe
  to: string | null;
  customerName: string;
  businessName: string;
  serviceName: string;
  // Productos sumados a la reserva (docs/plan-productos.md, PR 2c)
  products?: EmailProductLine[];
  startsAt: Date;
  timezone: string;
  manageToken: string;
  businessAddress: string | null;
  // Si se pagó al reservar: lo pagado y la suma de los servicios con precio
  paid?: { amount: number; total: number };
  // El plazo del negocio para cancelar con el enlace
  // (Business.cancelNoticeMinutes): el correo dice hasta cuándo se puede
  cancelNoticeMinutes: number | null;
}

const clp = (n: number) => `$${n.toLocaleString('es-CL')}`;

// El enlace a la reserva y hasta cuándo se puede cancelar con él
// (docs/plan-cancelacion.md). El correo sale con la reserva ya confirmada
// (pagada, si se cobró), así que vale el plazo del negocio sin la excepción de
// las por pagar. Hecha cuando ya estaba dentro del plazo, que hable con el
// negocio
function manageLine(link: string, data: BookingEmailData): string {
  const deadline = cancelDeadline(
    { status: 'CONFIRMED', startsAt: data.startsAt },
    data.cancelNoticeMinutes,
  );
  const business = escapeHtml(data.businessName);
  const view = `<a href="${link}">ver mi reserva</a>`;
  if (!deadline) {
    return `<p>Para verla: ${view}. Si necesitas cancelarla, comunícate con ${business}.</p>`;
  }
  if (deadline.getTime() <= Date.now()) {
    return `<p>Para verla: ${view}. Ya no se puede cancelar por el enlace: si necesitas cancelarla, comunícate con ${business}.</p>`;
  }
  const until = DateTime.fromJSDate(deadline, { zone: data.timezone })
    .setLocale('es')
    .toFormat("cccc d 'de' LLLL 'a las' HH:mm");
  return `<p>Si necesitas verla o cancelarla: <a href="${link}">administrar mi reserva</a>. Puedes cancelarla con ese enlace hasta el ${until}.</p>`;
}

export interface EmailProductLine {
  name: string;
  quantity: number;
}

// "Filtro de aceite × 1": cada producto de la reserva con su cantidad, como en
// la Agenda
const productItems = (products: EmailProductLine[] = []) =>
  products.map((p) => escapeHtml(productLine(p)));

// Párrafo con los productos de la reserva, o nada si no lleva
function productsParagraph(label: string, products?: EmailProductLine[]) {
  const items = productItems(products);
  return items.length ? `<p>${label}: ${items.join(', ')}.</p>` : '';
}

// Enlace de búsqueda de Google Maps: no necesita clave y en el celular abre la
// app de Maps. Igual que mapsUrl en el frontend (lib/maps.ts), lo revisa
// shared-rules.spec.ts
export const mapsUrl = (address: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

// Enlace de WhatsApp (wa.me) para el teléfono del negocio, o null si es un fijo
// chileno (no tiene WhatsApp) o no se reconoce. Sin código de país se asume
// Chile. Igual que whatsappUrl en el frontend (lib/whatsapp.ts), lo revisa
// shared-rules.spec.ts
export function whatsappUrl(phone: string): string | null {
  let digits = phone.replace(/\D/g, '');
  const international = phone.trim().startsWith('+') || digits.startsWith('00');
  digits = digits.replace(/^0+/, '');
  if (!international && digits.length === 9) digits = `56${digits}`;
  // Chile: los celulares son +56 9 y ocho cifras; el resto son fijos
  if (digits.startsWith('56')) {
    return digits.length === 11 && digits[2] === '9'
      ? `https://wa.me/${digits}`
      : null;
  }
  return international && digits.length >= 8 && digits.length <= 15
    ? `https://wa.me/${digits}`
    : null;
}

// "Si tienes dudas…" al final de los correos al cliente: un celular, con
// enlace a WhatsApp para escribirle; un fijo, para llamar
function questionsLine(phone: string | null) {
  if (!phone) return '';
  const whatsapp = whatsappUrl(phone);
  return whatsapp
    ? `<p>Si tienes dudas, puedes escribir por WhatsApp al <a href="${escapeHtml(whatsapp)}">${escapeHtml(phone)}</a>.</p>`
    : `<p>Si tienes dudas, puedes llamar al ${escapeHtml(phone)}.</p>`;
}

// Las reservas que se estaban pagando cuando Mercado Pago rechazó la conexión:
// sin ella no se sabe si alguna se pagó. Lleva los datos del cliente porque
// es para los dueños, que podrían tener que devolverle o confirmarle
function unpaidAtDisconnection(unpaid: UnpaidAtDisconnection[]) {
  if (unpaid.length === 0) return '';
  const items = unpaid.map((u) => {
    const when = DateTime.fromJSDate(u.startsAt, { zone: u.timezone })
      .setLocale('es')
      .toFormat("cccc d 'de' LLLL 'a las' HH:mm");
    const contact = [u.customerEmail, u.customerPhone]
      .filter(Boolean)
      .map((c) => escapeHtml(c!))
      .join(' · ');
    return `<li><strong>${escapeHtml(u.serviceName)}</strong>, ${when}, con
      ${escapeHtml(u.memberName)}: ${escapeHtml(u.customerName)}${contact && ` · ${contact}`} ·
      ${clp(u.amount)}</li>`;
  });
  return `<p>Cuando se cortó, ${unpaid.length === 1 ? 'una reserva se estaba pagando' : `${unpaid.length} reservas se estaban pagando`}.
    Si alguna alcanzó a pagarse, el dinero llegó a tu cuenta de Mercado Pago,
    pero sin la conexión no lo podemos saber, y esas horas se liberan:</p>
    <ul>${items.join('')}</ul>
    <p>Al conectar de nuevo la misma cuenta las revisamos y te avisamos si
    alguna se pagó. Si no la vas a conectar, revisa esos pagos en tu cuenta de
    Mercado Pago.</p>`;
}

// Los pedidos que se estaban pagando cuando Mercado Pago rechazó la conexión,
// como las reservas de arriba: vencen sin que se sepa si alguno se pagó
function unpaidOrdersAtDisconnection(unpaid: UnpaidOrderAtDisconnection[]) {
  if (unpaid.length === 0) return '';
  const items = unpaid.map(
    (u) =>
      `<li>${productItems(u.products).join(', ')}: ${customerContact(u)} · ${clp(u.amount)}</li>`,
  );
  return `<p>${unpaid.length === 1 ? 'Un pedido se estaba pagando' : `${unpaid.length} pedidos se estaban pagando`}.
    Si alguno alcanzó a pagarse, el dinero llegó a tu cuenta de Mercado Pago,
    pero sin la conexión no lo podemos saber, y esos pedidos se cancelan:</p>
    <ul>${items.join('')}</ul>
    <p>Al conectar de nuevo la misma cuenta los revisamos: uno que se pagó
    aparece en Pedidos y te avisamos como un pedido nuevo.</p>`;
}

// "Nombre · correo · teléfono", con lo que tenga
function customerContact(c: {
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
}) {
  const contact = [c.customerEmail, c.customerPhone]
    .filter(Boolean)
    .map((x) => escapeHtml(x!))
    .join(' · ');
  return `${escapeHtml(c.customerName)}${contact && ` · ${contact}`}`;
}

export interface CancelledByBusinessEmailData {
  // Sin correo (una reserva anotada desde el panel), no se le escribe
  to: string | null;
  customerName: string;
  businessName: string;
  businessSlug: string;
  businessPhone: string | null;
  serviceName: string;
  // Productos sumados a la reserva (docs/plan-productos.md, PR 2c)
  products?: EmailProductLine[];
  startsAt: Date;
  timezone: string;
  reason: string | null;
  // Si la había pagado con Mercado Pago: lo pagado y la política que aceptó
  paid?: { amount: number; policy: string };
}

// El cliente canceló con su enlace, o un profesional desde la Agenda, una
// reserva pagada: a cada dueño, para que devuelva si corresponde
export interface PaidCancelledOwnerEmailData {
  // Día de la Agenda donde aparece (agendaDate: de madrugada, el anterior)
  agendaDate: string;
  to: string;
  recipientName: string;
  businessName: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  serviceName: string;
  memberName: string;
  startsAt: Date;
  timezone: string;
  amount: number;
  policy: string;
  // Quién la canceló: null si fue el cliente con su enlace
  cancelledBy: string | null;
}

// Foto que va dentro del correo (imagen en línea, referenciada con cid:)
export interface EmailPhoto {
  content: Buffer;
  mime: string;
  ext: string;
}

export interface CompletedEmailData {
  // Sin correo (una reserva anotada desde el panel), no se le escribe
  to: string | null;
  customerName: string;
  businessName: string;
  // Rubro: elige los textos del correo (notifications/vocabulary.ts)
  businessKind?: BusinessKind;
  businessPhone: string | null;
  businessAddress: string | null;
  serviceName: string;
  // Productos sumados a la reserva (docs/plan-productos.md, PR 2c)
  products?: EmailProductLine[];
  photos?: EmailPhoto[];
}

export interface MemberInvitationEmailData {
  to: string;
  memberName: string;
  businessName: string;
  inviterName: string;
  // Con qué rol entra: cambia lo que dice que podrá hacer. Sin él, dueño
  role?: 'OWNER' | 'RECEPTION';
  token: string;
}

export interface NewBookingEmailData {
  // Día de la Agenda donde aparece (agendaDate: de madrugada, el anterior)
  agendaDate: string;
  to: string;
  recipientName: string;
  businessName: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  serviceName: string;
  // Productos sumados a la reserva (docs/plan-productos.md, PR 2c)
  products?: EmailProductLine[];
  memberName: string;
  notes: string | null;
  startsAt: Date;
  timezone: string;
}

export interface PaymentAccountDisconnectedEmailData {
  to: string;
  recipientName: string;
  businessName: string;
  // Reservas cuya order se podía pagar cuando se cortó la conexión (puede
  // venir vacío, o faltar en un llamado anterior)
  unpaid?: UnpaidAtDisconnection[];
  // Lo mismo con los pedidos (docs/plan-cobro-pedidos.md)
  unpaidOrders?: UnpaidOrderAtDisconnection[];
}

export interface UnpaidOrderAtDisconnection {
  amount: number;
  products: EmailProductLine[];
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
}

export interface UnpaidAtDisconnection {
  amount: number;
  timezone: string;
  startsAt: Date;
  serviceName: string;
  memberName: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
}

// Un pago con Mercado Pago que llegó sin reserva (UNMATCHED): la reserva se
// canceló antes de recibirlo, o venció el tiempo para pagar y la hora la tomó
// otra reserva
interface UnmatchedPaymentEmailData {
  // Sin correo (una reserva anotada desde el panel), no se le escribe
  to: string | null;
  businessName: string;
  customerName: string;
  serviceName: string;
  startsAt: Date;
  timezone: string;
  amount: number;
  reason: 'cancelled' | 'taken';
}

export interface UnmatchedPaymentCustomerEmailData extends UnmatchedPaymentEmailData {
  businessPhone: string | null;
}

export interface UnmatchedPaymentOwnerEmailData extends UnmatchedPaymentEmailData {
  // Día de la Agenda donde aparece (agendaDate: de madrugada, el anterior)
  agendaDate: string;
  recipientName: string;
  memberName: string;
  customerEmail: string | null;
  customerPhone: string | null;
}

const UNMATCHED_REASON: Record<UnmatchedPaymentEmailData['reason'], string> = {
  cancelled: 'la reserva se canceló antes de que llegara el pago',
  taken:
    'el tiempo para pagar se agotó y la hora la tomó otra reserva antes de que llegara el pago',
};

export interface SupportRequestEmailData {
  id: string;
  kind: 'PROBLEM' | 'SUGGESTION' | 'QUESTION';
  message: string;
  page: string | null;
  userAgent: string | null;
  createdAt: Date;
  userName: string;
  userEmail: string;
  memberName: string;
  role: string;
  businessName: string;
  businessSlug: string;
}

export interface NewBusinessEmailData {
  businessName: string;
  businessSlug: string;
  createdAt: Date;
  verifiedAt: Date;
  ownerName: string;
  ownerEmail: string;
}

// Cómo se nombra el rol de quien escribe a ayuda (los demás, profesional)
// Pedidos de productos (docs/plan-productos.md, PR 3b). Cada producto con su
// cantidad y el precio al pedir
export interface OrderEmailLine {
  name: string;
  quantity: number;
  unitPrice: number;
}

// Lo pagado con Mercado Pago de un pedido (docs/plan-cobro-pedidos.md) y su
// total: lo que falta se paga al retirar
export interface OrderPaid {
  amount: number;
  total: number;
}

interface OrderCustomerEmailData {
  // Un cliente borrado no recibe nada (send)
  to: string | null;
  customerName: string;
  businessName: string;
  businessPhone: string | null;
  products: OrderEmailLine[];
  total: number;
  // Si se pagó con Mercado Pago; sin esto, se paga al retirar
  paid?: OrderPaid | null;
}

// Pedido recibido o listo para retirar: dónde y cuándo retirarlo, y su enlace
export interface OrderPickupEmailData extends OrderCustomerEmailData {
  manageToken: string;
  businessAddress: string | null;
  // weeklyHours (orders/weekly-hours.ts): "Lunes a viernes: 09:00 a 18:00"
  hours: string[];
}

export interface OrderCancelledEmailData extends Omit<
  OrderCustomerEmailData,
  'paid'
> {
  businessSlug: string;
  reason: string | null;
  // Si lo había pagado con Mercado Pago: lo pagado y la política que aceptó
  paid?: { amount: number; policy: string };
}

// Un pago con Mercado Pago que llegó sin pedido (UNMATCHED): el cliente lo
// canceló con su enlace antes de que llegara (docs/plan-cobro-pedidos.md)
interface UnmatchedOrderPaymentEmailData {
  // Un cliente borrado no recibe nada (send)
  to: string | null;
  businessName: string;
  customerName: string;
  products: EmailProductLine[];
  amount: number;
}

export interface UnmatchedOrderPaymentCustomerEmailData extends UnmatchedOrderPaymentEmailData {
  businessPhone: string | null;
}

export interface UnmatchedOrderPaymentOwnerEmailData extends UnmatchedOrderPaymentEmailData {
  recipientName: string;
  customerEmail: string | null;
  customerPhone: string | null;
}

// El cliente canceló con su enlace, o recepción desde Pedidos, un pedido
// pagado: a cada dueño, para que devuelva si corresponde
export interface PaidOrderCancelledOwnerEmailData {
  to: string;
  recipientName: string;
  businessName: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  products: EmailProductLine[];
  amount: number;
  policy: string;
  // Quién lo canceló: null si fue el cliente con su enlace
  cancelledBy: string | null;
}

// A quienes manejan los pedidos (dueños y recepción): pedido nuevo o
// cancelado por el cliente
export interface OrderForStaffEmailData {
  to: string;
  recipientName: string;
  businessName: string;
  customerName: string;
  customerEmail: string | null;
  customerPhone: string | null;
  products: OrderEmailLine[];
  total: number;
  notes: string | null;
  // Si se pagó con Mercado Pago; sin esto, se paga al retirar
  paid?: OrderPaid | null;
}

// Cada producto con su cantidad y lo que suma, y el total con lo que se pagó
// con Mercado Pago y lo que queda al retirar. A quien pidió (customer) o a
// quienes lo entregan (staff), que cobran lo que queda
function orderLines(
  products: OrderEmailLine[],
  total: number,
  paid: OrderPaid | null | undefined,
  to: 'customer' | 'staff',
) {
  const items = products.map(
    (p) =>
      `<li>${escapeHtml(productLine(p))}: ${clp(p.unitPrice * p.quantity)}</li>`,
  );
  return `<ul>${items.join('')}</ul>
    <p>Total: <strong>${clp(total)}</strong>. ${orderPaidLine(paid, to)}</p>`;
}

function orderPaidLine(
  paid: OrderPaid | null | undefined,
  to: 'customer' | 'staff',
) {
  if (!paid) return 'Se paga al retirar.';
  const remaining = paid.total - paid.amount;
  if (to === 'customer') {
    return remaining > 0
      ? `Pagaste ${clp(paid.amount)} con Mercado Pago; quedan <strong>${clp(remaining)}</strong> para pagar al retirar.`
      : 'Lo pagaste entero con Mercado Pago.';
  }
  return remaining > 0
    ? `Pagó ${clp(paid.amount)} con Mercado Pago; quedan <strong>${clp(remaining)}</strong> por cobrar al retirar.`
    : 'Lo pagó entero con Mercado Pago: no hay nada que cobrar al retirar.';
}

// Dónde retirarlo: la dirección (con Google Maps) y el horario
function pickupLines(address: string | null, hours: string[]) {
  const where = address
    ? `<p>Dirección: <a href="${escapeHtml(mapsUrl(address))}">${escapeHtml(address)}</a> (ver en Google Maps)</p>`
    : '';
  const when = hours.length
    ? `<p>Horario:</p><ul>${hours.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>`
    : '';
  return where + when;
}

const ROLE_LABEL: Record<string, string> = {
  OWNER: 'dueño',
  RECEPTION: 'recepción',
};

const SUPPORT_KIND_LABEL: Record<SupportRequestEmailData['kind'], string> = {
  PROBLEM: 'Problema',
  SUGGESTION: 'Sugerencia',
  QUESTION: 'Duda',
};

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly resend: Resend | null;
  private readonly from: string;
  private readonly frontendUrl: string;
  // Buzón del equipo de Reservahoy para "Ayuda y sugerencias"
  private readonly supportEmail: string | null;
  // Espera antes de cada reintento: 3 intentos en total
  private readonly retryDelaysMs = [2000, 5000];

  constructor(config: ConfigService) {
    const key = config.get<string>('RESEND_API_KEY');
    this.resend = key ? new Resend(key) : null;
    // Con Sentry activo (producción) esto significa que no sale ningún correo
    if (!key) {
      Sentry.captureMessage(
        'RESEND_API_KEY no configurada: no se envía ningún correo',
        'warning',
      );
    }
    this.from =
      config.get<string>('MAIL_FROM') ??
      'Reservahoy <reservas@mail.reservahoy.cl>';
    this.frontendUrl =
      config.get<string>('FRONTEND_URL') ?? 'http://localhost:3001';
    this.supportEmail = config.get<string>('SUPPORT_EMAIL') || null;
  }

  // Envía con reintentos ante fallas pasajeras. Nunca lanza: un correo que no
  // sale queda en el log, pero no rompe la reserva ni el registro
  private async send(
    label: string,
    options: Omit<EmailOptions, 'to'> & { to: EmailOptions['to'] | null },
  ): Promise<void> {
    // Un cliente sin correo (una reserva anotada desde el panel) no recibe
    // nada
    if (options.to === null) return;
    let email = options as EmailOptions;
    // Un cliente borrado (customers/erased.ts) no recibe nada: completar o
    // cancelar una reserva pasada suya no le escribe ni rebota en Resend
    if (Array.isArray(email.to)) {
      const to = email.to.filter((address) => !isErasedEmail(address));
      if (to.length === 0) return;
      email = { ...email, to };
    } else if (isErasedEmail(email.to)) {
      return;
    }
    if (!this.resend) {
      this.logger.warn(
        `RESEND_API_KEY no configurada: correo "${label}" omitido`,
      );
      return;
    }
    // La misma clave en todos los intentos: si un intento sí llegó a Resend
    // aunque la respuesta se perdió, Resend no manda el correo dos veces
    const idempotencyKey = randomUUID();

    for (let attempt = 0; ; attempt++) {
      let error: SendError | null;
      try {
        ({ error } = await this.resend.emails.send(email, { idempotencyKey }));
      } catch (e) {
        error = {
          name: 'application_error',
          message: (e as Error).message,
          statusCode: null,
        };
      }
      if (!error) return;

      if (!isTransient(error) || attempt >= this.retryDelaysMs.length) {
        this.logger.error(
          `Correo "${label}" no enviado tras ${attempt + 1} intento(s): ${error.name}: ${error.message}`,
        );
        // Un correo que no sale no rompe nada en pantalla: sin este aviso nadie
        // se entera (ej. la cuota diaria de Resend agotada). Agrupado por tipo
        // de correo y de error; sin el destinatario
        Sentry.captureMessage(`Correo "${label}" no enviado: ${error.name}`, {
          level: 'error',
          fingerprint: ['email-not-sent', label, error.name],
          tags: { email: label, resendError: error.name },
          extra: {
            attempts: attempt + 1,
            statusCode: error.statusCode,
            message: scrubText(error.message),
          },
        });
        return;
      }
      this.logger.warn(
        `Correo "${label}" falló (${error.name}); reintento en ${this.retryDelaysMs[attempt] / 1000} s`,
      );
      await sleep(this.retryDelaysMs[attempt]);
    }
  }

  // Nunca lanza: un fallo de correo no debe romper la reserva
  async bookingConfirmed(data: BookingEmailData): Promise<void> {
    const when = DateTime.fromJSDate(data.startsAt, { zone: data.timezone })
      .setLocale('es')
      .toFormat("cccc d 'de' LLLL 'a las' HH:mm");
    const link = `${this.frontendUrl}/reserva/${data.manageToken}`;
    const address = data.businessAddress
      ? `<p>Dirección: <a href="${escapeHtml(mapsUrl(data.businessAddress))}">${escapeHtml(data.businessAddress)}</a> (ver en Google Maps)</p>`
      : '';
    const remaining = data.paid ? data.paid.total - data.paid.amount : 0;
    const paid = !data.paid
      ? ''
      : remaining > 0
        ? `<p>Pagaste ${clp(data.paid.amount)} con Mercado Pago. Quedan ${clp(remaining)} para pagar en el local.</p>`
        : `<p>Pagaste ${clp(data.paid.amount)} con Mercado Pago.</p>`;

    await this.send('confirmación de reserva', {
      from: this.from,
      to: data.to,
      subject: `Reserva confirmada en ${data.businessName}`,
      html: `
          <p>Hola ${escapeHtml(data.customerName)},</p>
          <p>Tu reserva de <strong>${escapeHtml(data.serviceName)}</strong> en
          <strong>${escapeHtml(data.businessName)}</strong> quedó confirmada para
          el <strong>${when}</strong>.</p>
          ${productsParagraph('Sumaste a tu reserva', data.products)}
          ${paid}
          ${address}
          ${manageLine(link, data)}
        `,
    });
  }

  // El negocio canceló la reserva desde su agenda. Nunca lanza
  async bookingCancelledByBusiness(
    data: CancelledByBusinessEmailData,
  ): Promise<void> {
    const start = DateTime.fromJSDate(data.startsAt, {
      zone: data.timezone,
    }).setLocale('es');
    const when = start.toFormat("cccc d 'de' LLLL 'a las' HH:mm");
    const rebook = `${this.frontendUrl}/${data.businessSlug}`;

    await this.send('cancelación por el negocio', {
      from: this.from,
      to: data.to,
      subject: `Tu reserva en ${data.businessName} fue cancelada`,
      html: `
          <p>Hola ${escapeHtml(data.customerName)},</p>
          <p><strong>${escapeHtml(data.businessName)}</strong> canceló tu reserva de
          <strong>${escapeHtml(data.serviceName)}</strong> del <strong>${when}</strong>.</p>
          ${productsParagraph('La reserva incluía', data.products)}
          ${data.reason ? `<p>Motivo: ${escapeHtml(data.reason)}</p>` : ''}
          ${data.paid ? paidRefundLines(data.businessName, data.paid) : ''}
          <p><a href="${rebook}">Reservar otra hora</a></p>
          ${questionsLine(data.businessPhone)}
        `,
    });
  }

  // El negocio marcó la reserva como completada y tiene activado el aviso: el
  // servicio está listo para que el cliente lo pase a buscar. Nunca lanza
  async bookingCompleted(data: CompletedEmailData): Promise<void> {
    const address = data.businessAddress
      ? `<p>Dirección: <a href="${escapeHtml(mapsUrl(data.businessAddress))}">${escapeHtml(data.businessAddress)}</a> (ver en Google Maps)</p>`
      : '';
    const photos = (data.photos ?? []).map((p, i) => ({
      filename: `foto-${i + 1}.${p.ext}`,
      content: p.content,
      contentType: p.mime,
      contentId: `foto-${i + 1}`,
    }));
    const v = emailVocabularyFor(data.businessKind);
    const gallery = photos.length
      ? `<p>${v.completedPhotos[photos.length === 1 ? 0 : 1]}</p>${photos
          .map(
            (p, i) =>
              `<p><img src="cid:${p.contentId}" alt="Foto ${i + 1}" width="480" style="max-width:100%;height:auto;border-radius:8px"></p>`,
          )
          .join('')}`
      : '';

    await this.send('servicio listo', {
      from: this.from,
      to: data.to,
      // el asunto es texto plano: no se escapa
      subject: fill(v.completedSubject, { business: data.businessName }),
      ...(photos.length && { attachments: photos }),
      html: `
          <p>Hola ${escapeHtml(data.customerName)},</p>
          <p>${fill(v.completedBody, {
            business: `<strong>${escapeHtml(data.businessName)}</strong>`,
            service: `<strong>${escapeHtml(data.serviceName)}</strong>`,
          })}</p>
          ${productsParagraph('Incluye', data.products)}
          ${gallery}
          ${address}
          ${questionsLine(data.businessPhone)}
        `,
    });
  }

  // Aviso al dueño (o a quien tenga activada la opción en Ajustes). Nunca lanza
  async newBookingForStaff(data: NewBookingEmailData): Promise<void> {
    const start = DateTime.fromJSDate(data.startsAt, {
      zone: data.timezone,
    }).setLocale('es');
    const when = start.toFormat("cccc d 'de' LLLL 'a las' HH:mm");
    const agenda = `${this.frontendUrl}/dashboard/agenda?date=${data.agendaDate}`;
    const settings = `${this.frontendUrl}/dashboard/settings`;
    const contact = [data.customerEmail, data.customerPhone]
      .filter(Boolean)
      .map((c) => escapeHtml(c!))
      .join(' · ');

    await this.send('reserva nueva al negocio', {
      from: this.from,
      to: data.to,
      subject: `Nueva reserva: ${data.customerName}, ${start.toFormat("ccc d 'de' LLL, HH:mm")}`,
      html: `
          <p>Hola ${escapeHtml(data.recipientName)},</p>
          <p>Tienes una reserva nueva en <strong>${escapeHtml(data.businessName)}</strong>:</p>
          <ul>
            <li><strong>${escapeHtml(data.serviceName)}</strong></li>
            ${productItems(data.products)
              .map((p) => `<li>+ ${p}</li>`)
              .join('')}
            <li>${when}, con ${escapeHtml(data.memberName)}</li>
            <li>${escapeHtml(data.customerName)}${contact && ` · ${contact}`}</li>
            ${data.notes ? `<li>Nota: ${escapeHtml(data.notes)}</li>` : ''}
          </ul>
          <p><a href="${agenda}">Ver en la agenda</a></p>
          <p style="color:#6b7280;font-size:12px">Recibes este correo porque tienes activados los avisos de reservas nuevas.
          Puedes desactivarlos en <a href="${settings}">Ajustes</a>.</p>
        `,
    });
  }

  // Pedido recibido, al cliente: qué pidió, el total, dónde y cuándo
  // retirarlo y el enlace para verlo o cancelarlo. Nunca lanza
  async orderReceived(data: OrderPickupEmailData): Promise<void> {
    const link = `${this.frontendUrl}/pedido/${data.manageToken}`;
    await this.send('pedido recibido', {
      from: this.from,
      to: data.to,
      subject: `Recibimos tu pedido en ${data.businessName}`,
      html: `
          <p>Hola ${escapeHtml(data.customerName)},</p>
          <p><strong>${escapeHtml(data.businessName)}</strong> recibió tu pedido:</p>
          ${orderLines(data.products, data.total, data.paid, 'customer')}
          <p>Te avisaremos por correo cuando esté listo para retirar.</p>
          ${pickupLines(data.businessAddress, data.hours)}
          <p>Si necesitas verlo o cancelarlo: <a href="${link}">ver mi pedido</a>.</p>
          ${questionsLine(data.businessPhone)}
        `,
    });
  }

  // El negocio lo marcó listo para retirar. Nunca lanza
  async orderReady(data: OrderPickupEmailData): Promise<void> {
    const link = `${this.frontendUrl}/pedido/${data.manageToken}`;
    await this.send('pedido listo', {
      from: this.from,
      to: data.to,
      subject: `Tu pedido en ${data.businessName} está listo para retirar`,
      html: `
          <p>Hola ${escapeHtml(data.customerName)},</p>
          <p>Tu pedido en <strong>${escapeHtml(data.businessName)}</strong> está
          listo. Puedes pasar a retirarlo cuando quieras, dentro del horario.</p>
          ${orderLines(data.products, data.total, data.paid, 'customer')}
          ${pickupLines(data.businessAddress, data.hours)}
          <p><a href="${link}">Ver mi pedido</a></p>
          ${questionsLine(data.businessPhone)}
        `,
    });
  }

  // El negocio canceló el pedido desde el panel. Nunca lanza
  async orderCancelledByBusiness(data: OrderCancelledEmailData): Promise<void> {
    const page = `${this.frontendUrl}/${data.businessSlug}`;
    await this.send('pedido cancelado por el negocio', {
      from: this.from,
      to: data.to,
      subject: `Tu pedido en ${data.businessName} fue cancelado`,
      html: `
          <p>Hola ${escapeHtml(data.customerName)},</p>
          <p><strong>${escapeHtml(data.businessName)}</strong> canceló tu pedido:</p>
          <ul>${productItems(data.products)
            .map((p) => `<li>${p}</li>`)
            .join('')}</ul>
          ${data.reason ? `<p>Motivo: ${escapeHtml(data.reason)}</p>` : ''}
          ${data.paid ? paidRefundLines(data.businessName, data.paid, 'pedir') : ''}
          <p><a href="${page}">Ver la página de ${escapeHtml(data.businessName)}</a></p>
          ${questionsLine(data.businessPhone)}
        `,
    });
  }

  // Pedido nuevo, a quienes manejan los pedidos. Nunca lanza
  async newOrderForStaff(data: OrderForStaffEmailData): Promise<void> {
    await this.send('pedido nuevo al negocio', {
      from: this.from,
      to: data.to,
      subject: `Nuevo pedido: ${data.customerName}`,
      html: `
          <p>Hola ${escapeHtml(data.recipientName)},</p>
          <p>Tienes un pedido nuevo en <strong>${escapeHtml(data.businessName)}</strong>, para retirar en el local:</p>
          ${this.orderForStaffBody(data)}
          <p style="color:#6b7280;font-size:12px">Recibes este correo porque tienes activados los avisos de reservas nuevas.
          Puedes desactivarlos en <a href="${this.frontendUrl}/dashboard/settings">Ajustes</a>.</p>
        `,
    });
  }

  // El cliente canceló su pedido con su enlace: el negocio puede haber
  // encargado algo y no tiene una agenda donde verlo. Nunca lanza
  async orderCancelledByCustomer(data: OrderForStaffEmailData): Promise<void> {
    await this.send('pedido cancelado por el cliente', {
      from: this.from,
      to: data.to,
      subject: `Pedido cancelado: ${data.customerName}`,
      html: `
          <p>Hola ${escapeHtml(data.recipientName)},</p>
          <p>${escapeHtml(data.customerName)} canceló su pedido en <strong>${escapeHtml(data.businessName)}</strong>:</p>
          ${this.orderForStaffBody(data, true)}
        `,
    });
  }

  // cancelled: ya no se retira. Si estaba pagado, la devolución la hace un
  // dueño (a ellos les llega paidOrderCancelledForOwner)
  private orderForStaffBody(data: OrderForStaffEmailData, cancelled = false) {
    const contact = [data.customerEmail, data.customerPhone]
      .filter(Boolean)
      .map((c) => escapeHtml(c!))
      .join(' · ');
    const lines = cancelled
      ? `<ul>${productItems(data.products)
          .map((p) => `<li>${p}</li>`)
          .join('')}</ul>
        ${
          data.paid
            ? `<p>Había pagado ${clp(data.paid.amount)} con Mercado Pago. Si corresponde devolverlo, lo hace un dueño desde la cuenta de Mercado Pago del negocio.</p>`
            : ''
        }`
      : orderLines(data.products, data.total, data.paid, 'staff');
    return `${lines}
      <ul>
        <li>${escapeHtml(data.customerName)}${contact && ` · ${contact}`}</li>
        ${data.notes ? `<li>Nota: ${escapeHtml(data.notes)}</li>` : ''}
      </ul>
      <p><a href="${this.frontendUrl}/dashboard/orders">Ver los pedidos</a></p>`;
  }

  async emailVerification(
    to: string,
    name: string,
    token: string,
  ): Promise<void> {
    const link = `${this.frontendUrl}/verify-email?token=${token}`;
    await this.send('verificación de correo', {
      from: this.from,
      to,
      subject: 'Confirma tu correo en Reservahoy',
      html: `<p>Hola ${escapeHtml(name)},</p>
        <p>Confirma tu correo para que tu página pública empiece a recibir reservas (el enlace vale 24 horas):</p>
        <p><a href="${link}">Confirmar mi correo</a></p>
        <p>Si no creaste una cuenta en Reservahoy, ignora este mensaje.</p>`,
    });
  }

  // Invitación a un profesional del equipo para que cree su cuenta. Nunca lanza
  async memberInvitation(data: MemberInvitationEmailData): Promise<void> {
    const link = `${this.frontendUrl}/invitacion/${data.token}`;
    await this.send('invitación al equipo', {
      from: this.from,
      to: data.to,
      subject: `Te invitaron a ${data.businessName} en Reservahoy`,
      html: `<p>Hola ${escapeHtml(data.memberName)},</p>
        <p>${escapeHtml(data.inviterName)} te invitó a unirte al equipo de
        <strong>${escapeHtml(data.businessName)}</strong>${
          data.role === 'RECEPTION' ? ' como recepción' : ''
        }. Crea tu cuenta para ${
          data.role === 'RECEPTION'
            ? 'manejar la agenda de todo el equipo'
            : 'administrar la agenda y el negocio'
        } en el panel (el enlace vale 7 días):</p>
        <p><a href="${link}">Crear mi cuenta</a></p>
        <p>Si no esperabas esta invitación, ignora este mensaje.</p>`,
    });
  }

  // Mercado Pago dejó de aceptar la conexión de un negocio: a cada dueño. Nunca
  // lanza
  async paymentAccountDisconnected(
    data: PaymentAccountDisconnectedEmailData,
  ): Promise<void> {
    const settings = `${this.frontendUrl}/dashboard/settings`;
    await this.send('cuenta de Mercado Pago desconectada', {
      from: this.from,
      to: data.to,
      subject: `Vuelve a conectar Mercado Pago en ${data.businessName}`,
      html: `<p>Hola ${escapeHtml(data.recipientName)},</p>
        <p>Mercado Pago ya no acepta la conexión con
        <strong>${escapeHtml(data.businessName)}</strong>. Puede pasar si se quitó
        el permiso desde la cuenta de Mercado Pago. Mientras tanto, tus clientes
        reservan sin pagar en línea, como antes de conectarla.</p>
        ${unpaidAtDisconnection(data.unpaid ?? [])}
        ${unpaidOrdersAtDisconnection(data.unpaidOrders ?? [])}
        <p><a href="${settings}">Conectarla de nuevo en Ajustes</a></p>`,
    });
  }

  // Pagó sin reserva: al cliente, que su pago llegó pero la hora ya no estaba
  // y que el negocio sabe. Reservahoy no devuelve (no tiene el dinero): lo
  // hace el negocio. Nunca lanza
  async unmatchedPaymentForCustomer(
    data: UnmatchedPaymentCustomerEmailData,
  ): Promise<void> {
    const when = DateTime.fromJSDate(data.startsAt, { zone: data.timezone })
      .setLocale('es')
      .toFormat("cccc d 'de' LLLL 'a las' HH:mm");
    await this.send('pago sin reserva al cliente', {
      from: this.from,
      to: data.to,
      subject: `Tu pago en ${data.businessName}: la reserva no quedó confirmada`,
      html: `
          <p>Hola ${escapeHtml(data.customerName)},</p>
          <p>Recibimos tu pago de <strong>${clp(data.amount)}</strong> con Mercado Pago
          por la reserva de <strong>${escapeHtml(data.serviceName)}</strong> en
          <strong>${escapeHtml(data.businessName)}</strong> del <strong>${when}</strong>,
          pero ${UNMATCHED_REASON[data.reason]}, así que la reserva no quedó confirmada.</p>
          <p>Ya le avisamos a ${escapeHtml(data.businessName)} para que te devuelva el
          pago o te ofrezca otra hora.</p>
          ${questionsLine(data.businessPhone)}
        `,
    });
  }

  // Pagó sin reserva: a cada dueño, con los datos del cliente para devolverle
  // el pago desde Mercado Pago o darle otra hora. Nunca lanza
  async unmatchedPaymentForOwner(
    data: UnmatchedPaymentOwnerEmailData,
  ): Promise<void> {
    const start = DateTime.fromJSDate(data.startsAt, {
      zone: data.timezone,
    }).setLocale('es');
    const when = start.toFormat("cccc d 'de' LLLL 'a las' HH:mm");
    const agenda = `${this.frontendUrl}/dashboard/agenda?date=${data.agendaDate}`;
    const contact = [data.customerEmail, data.customerPhone]
      .filter(Boolean)
      .map((c) => escapeHtml(c!))
      .join(' · ');

    await this.send('pago sin reserva al negocio', {
      from: this.from,
      to: data.to,
      subject: `Pago sin reserva: ${data.customerName} pagó ${clp(data.amount)}`,
      html: `
          <p>Hola ${escapeHtml(data.recipientName)},</p>
          <p>${escapeHtml(data.customerName)} pagó <strong>${clp(data.amount)}</strong>
          con Mercado Pago en <strong>${escapeHtml(data.businessName)}</strong>, pero
          ${UNMATCHED_REASON[data.reason]}, así que la reserva no quedó confirmada:</p>
          <ul>
            <li><strong>${escapeHtml(data.serviceName)}</strong></li>
            <li>${when}, con ${escapeHtml(data.memberName)}</li>
            <li>${escapeHtml(data.customerName)}${contact && ` · ${contact}`}</li>
          </ul>
          <p>El dinero llegó a tu cuenta de Mercado Pago. Escríbele para ofrecerle
          otra hora o devuélvele el pago desde Mercado Pago. A ${escapeHtml(data.customerName)}
          también le avisamos por correo que la reserva no quedó confirmada.</p>
          <p><a href="${agenda}">Ver la agenda de ese día</a></p>
        `,
    });
  }

  // Una reserva pagada se canceló sin que lo hiciera un dueño (el cliente con
  // su enlace o un profesional): a cada dueño, con lo pagado y la política,
  // porque la devolución la hace él desde Mercado Pago. Nunca lanza
  async paidBookingCancelledForOwner(
    data: PaidCancelledOwnerEmailData,
  ): Promise<void> {
    const start = DateTime.fromJSDate(data.startsAt, {
      zone: data.timezone,
    }).setLocale('es');
    const when = start.toFormat("cccc d 'de' LLLL 'a las' HH:mm");
    const agenda = `${this.frontendUrl}/dashboard/agenda?date=${data.agendaDate}`;
    const contact = [data.customerEmail, data.customerPhone]
      .filter(Boolean)
      .map((c) => escapeHtml(c!))
      .join(' · ');
    const who = data.cancelledBy
      ? `${escapeHtml(data.cancelledBy)} canceló desde la Agenda una reserva que ${escapeHtml(data.customerName)} había pagado`
      : `${escapeHtml(data.customerName)} canceló con su enlace una reserva que había pagado`;

    await this.send('cancelación de una pagada al negocio', {
      from: this.from,
      to: data.to,
      subject: `Reserva pagada cancelada: ${data.customerName} había pagado ${clp(data.amount)}`,
      html: `
          <p>Hola ${escapeHtml(data.recipientName)},</p>
          <p>${who} con Mercado Pago en <strong>${escapeHtml(data.businessName)}</strong>:</p>
          <ul>
            <li><strong>${escapeHtml(data.serviceName)}</strong></li>
            <li>${when}, con ${escapeHtml(data.memberName)}</li>
            <li>${escapeHtml(data.customerName)}${contact && ` · ${contact}`}</li>
            <li>Pagó <strong>${clp(data.amount)}</strong></li>
          </ul>
          <p>Reservahoy no devuelve pagos: el dinero llegó a tu cuenta de Mercado Pago.
          Si corresponde devolverlo, hazlo desde ahí. La política que aceptó al reservar:</p>
          <p style="white-space: pre-line">${escapeHtml(data.policy)}</p>
          <p><a href="${agenda}">Ver la agenda de ese día</a></p>
        `,
    });
  }

  // Pagó un pedido que ya se había cancelado: al cliente, que su pago llegó y
  // que el negocio sabe. Reservahoy no devuelve: lo hace el negocio. Nunca lanza
  async unmatchedOrderPaymentForCustomer(
    data: UnmatchedOrderPaymentCustomerEmailData,
  ): Promise<void> {
    await this.send('pago sin pedido al cliente', {
      from: this.from,
      to: data.to,
      subject: `Tu pago en ${data.businessName}: el pedido no quedó confirmado`,
      html: `
          <p>Hola ${escapeHtml(data.customerName)},</p>
          <p>Recibimos tu pago de <strong>${clp(data.amount)}</strong> con Mercado Pago
          por tu pedido en <strong>${escapeHtml(data.businessName)}</strong>
          (${productItems(data.products).join(', ')}), pero el pedido se canceló antes
          de que llegara el pago, así que no quedó confirmado.</p>
          <p>Ya le avisamos a ${escapeHtml(data.businessName)} para que te devuelva el
          pago o te confirme el pedido.</p>
          ${questionsLine(data.businessPhone)}
        `,
    });
  }

  // Pagó un pedido que ya se había cancelado: a cada dueño, con los datos del
  // cliente para devolverle el pago desde Mercado Pago. Nunca lanza
  async unmatchedOrderPaymentForOwner(
    data: UnmatchedOrderPaymentOwnerEmailData,
  ): Promise<void> {
    await this.send('pago sin pedido al negocio', {
      from: this.from,
      to: data.to,
      subject: `Pago sin pedido: ${data.customerName} pagó ${clp(data.amount)}`,
      html: `
          <p>Hola ${escapeHtml(data.recipientName)},</p>
          <p>${escapeHtml(data.customerName)} pagó <strong>${clp(data.amount)}</strong>
          con Mercado Pago en <strong>${escapeHtml(data.businessName)}</strong> por un
          pedido que se canceló antes de que llegara el pago:</p>
          <ul>
            ${productItems(data.products)
              .map((p) => `<li>${p}</li>`)
              .join('')}
            <li>${customerContact(data)}</li>
          </ul>
          <p>El dinero llegó a tu cuenta de Mercado Pago. Escríbele o devuélvele el
          pago desde Mercado Pago. A ${escapeHtml(data.customerName)} también le
          avisamos por correo que el pedido no quedó confirmado.</p>
          <p><a href="${this.frontendUrl}/dashboard/agenda">Ver los pagos sin hora o sin pedido en la Agenda</a></p>
        `,
    });
  }

  // Un pedido pagado se canceló sin que lo hiciera un dueño (el cliente con
  // su enlace o recepción): a cada dueño, con lo pagado y la política, porque
  // la devolución la hace él desde Mercado Pago. Nunca lanza
  async paidOrderCancelledForOwner(
    data: PaidOrderCancelledOwnerEmailData,
  ): Promise<void> {
    const who = data.cancelledBy
      ? `${escapeHtml(data.cancelledBy)} canceló desde Pedidos un pedido que ${escapeHtml(data.customerName)} había pagado`
      : `${escapeHtml(data.customerName)} canceló con su enlace un pedido que había pagado`;
    await this.send('cancelación de un pedido pagado al negocio', {
      from: this.from,
      to: data.to,
      subject: `Pedido pagado cancelado: ${data.customerName} había pagado ${clp(data.amount)}`,
      html: `
          <p>Hola ${escapeHtml(data.recipientName)},</p>
          <p>${who} con Mercado Pago en <strong>${escapeHtml(data.businessName)}</strong>:</p>
          <ul>
            ${productItems(data.products)
              .map((p) => `<li>${p}</li>`)
              .join('')}
            <li>${customerContact(data)}</li>
            <li>Pagó <strong>${clp(data.amount)}</strong></li>
          </ul>
          <p>Reservahoy no devuelve pagos: el dinero llegó a tu cuenta de Mercado Pago.
          Si corresponde devolverlo, hazlo desde ahí. La política que aceptó al pedir:</p>
          <p style="white-space: pre-line">${escapeHtml(data.policy)}</p>
          <p><a href="${this.frontendUrl}/dashboard/orders">Ver los pedidos</a></p>
        `,
    });
  }

  // Mensaje de "Ayuda y sugerencias" del panel al equipo de Reservahoy. Responder
  // el correo le escribe directo al usuario (replyTo). Nunca lanza
  async supportRequest(data: SupportRequestEmailData): Promise<void> {
    if (!this.supportEmail) {
      this.logger.warn(
        `SUPPORT_EMAIL no configurado: mensaje de ayuda ${data.id} solo quedó en la base`,
      );
      return;
    }
    const kind = SUPPORT_KIND_LABEL[data.kind];
    const when = DateTime.fromJSDate(data.createdAt, {
      zone: 'America/Santiago',
    })
      .setLocale('es')
      .toFormat("d 'de' LLLL yyyy, HH:mm");
    const role = ROLE_LABEL[data.role] ?? 'profesional';
    const page = `${this.frontendUrl}/${data.businessSlug}`;
    const firstLine = data.message.split(/\r?\n/)[0];
    const preview =
      firstLine.length > 60 ? `${firstLine.slice(0, 60)}…` : firstLine;

    await this.send('ayuda y sugerencias', {
      from: this.from,
      to: this.supportEmail,
      replyTo: data.userEmail,
      subject: `[${kind}] ${data.businessName}: ${preview}`,
      html: `
          <p><strong>${kind}</strong> de ${escapeHtml(data.userName)}
          (${escapeHtml(data.userEmail)}), ${role} de
          <a href="${escapeHtml(page)}">${escapeHtml(data.businessName)}</a>.</p>
          <div style="white-space:pre-wrap;border-left:3px solid #4f39f6;padding:8px 12px;margin:12px 0">${escapeHtml(data.message)}</div>
          <ul style="color:#6b7280;font-size:12px">
            <li>Fecha: ${when}</li>
            <li>Nombre en la agenda: ${escapeHtml(data.memberName)}</li>
            ${data.page ? `<li>Pantalla: ${escapeHtml(data.page)}</li>` : ''}
            ${data.userAgent ? `<li>Navegador: ${escapeHtml(data.userAgent)}</li>` : ''}
            <li>Id: ${data.id}</li>
          </ul>
          <p style="color:#6b7280;font-size:12px">Responde este correo para escribirle directo.</p>
        `,
    });
  }

  // Al equipo de Reservahoy, cuando el dueño de un negocio nuevo confirma su
  // correo (desde ahí el negocio recibe reservas)
  async newBusiness(data: NewBusinessEmailData): Promise<void> {
    if (!this.supportEmail) {
      this.logger.warn(
        'SUPPORT_EMAIL no configurado: aviso de negocio nuevo omitido',
      );
      return;
    }
    const format = (d: Date) =>
      DateTime.fromJSDate(d, { zone: 'America/Santiago' })
        .setLocale('es')
        .toFormat("d 'de' LLLL yyyy, HH:mm");
    const page = `${this.frontendUrl}/${data.businessSlug}`;

    await this.send('negocio nuevo', {
      from: this.from,
      to: this.supportEmail,
      replyTo: data.ownerEmail,
      subject: `Nuevo negocio: ${data.businessName}`,
      html: `
          <p><strong>${escapeHtml(data.businessName)}</strong> confirmó su correo
          y ya puede recibir reservas.</p>
          <ul>
            <li>Página: <a href="${escapeHtml(page)}">${escapeHtml(page)}</a></li>
            <li>Dueño: ${escapeHtml(data.ownerName)} (${escapeHtml(data.ownerEmail)})</li>
            <li>Se registró: ${format(data.createdAt)}</li>
            <li>Confirmó el correo: ${format(data.verifiedAt)}</li>
          </ul>
          <p style="color:#6b7280;font-size:12px">Responde este correo para escribirle directo.</p>
        `,
    });
  }

  async passwordReset(to: string, name: string, token: string): Promise<void> {
    const link = `${this.frontendUrl}/reset-password?token=${token}`;
    await this.send('restablecer contraseña', {
      from: this.from,
      to,
      subject: 'Restablece tu contraseña',
      html: `<p>Hola ${escapeHtml(name)},</p>
        <p>Para elegir una contraseña nueva usa este enlace (vale 1 hora):</p>
        <p><a href="${link}">Restablecer contraseña</a></p>
        <p>Si no lo pediste, ignora este mensaje.</p>`,
    });
  }
}

// Al cliente de una reserva pagada que el negocio canceló: lo pagado y que la
// devolución, si corresponde, la hace el negocio según la política aceptada
function paidRefundLines(
  businessName: string,
  paid: { amount: number; policy: string },
  when: 'reservar' | 'pedir' = 'reservar',
) {
  return `<p>Habías pagado <strong>${clp(paid.amount)}</strong> con Mercado Pago. Si
          corresponde devolverlo, ${escapeHtml(businessName)} lo hace desde su cuenta de
          Mercado Pago, según la política que aceptaste al ${when}:</p>
          <p style="white-space: pre-line">${escapeHtml(paid.policy)}</p>`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
