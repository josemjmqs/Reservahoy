import type { Page } from "@playwright/test";
import type { OrderStatus, PublicOrder } from "../src/lib/orders";
import type {
  BookingPaymentStatus,
  BookingStatus,
  ManagedBooking,
  ManagedPayment,
  PublicStyle,
} from "../src/lib/types";
import { DEMO } from "./helpers";

// Una reserva con cobro en cada estado del pago, para revisar /pago y
// /reserva/[token] sin Mercado Pago: se simula la respuesta de la API en el
// navegador (el cobro de verdad, contra el simulador, en payments-charge.spec.ts)

export const PAY_TOKEN = "e2e-pago";
const KEY = "reservahoy:pago"; // lib/payment-return.ts

export interface PaymentState {
  name: string;
  booking: ManagedBooking;
  // El título del comprobante en /pago
  title: string;
  // Lo que dice la página de la reserva sobre el pago
  reserva: string | RegExp;
}

function booking(
  status: BookingStatus,
  payment: { status: BookingPaymentStatus; refundedAmount?: number } | null,
): ManagedBooking {
  const startsAt = new Date(Date.now() + 3 * 86_400_000);
  return {
    id: "e2e-pago",
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 45 * 60_000).toISOString(),
    status,
    services: [{ name: "Corte de pelo", durationMin: 45 }],
    business: {
      name: "Peluquería Demo",
      timezone: "America/Santiago",
      phone: "+56 9 1234 5678",
      address: "Av. Pajaritos 1234, Maipú",
    },
    payment: payment && {
      amount: 3600,
      total: 12000,
      policyText:
        "Si cancelas con 24 horas de anticipación, te devolvemos el abono.",
      checkoutUrl:
        payment.status === "PENDING" ? "https://mp.test/checkout/e2e" : null,
      expiresAt: new Date(Date.now() + 20 * 60_000).toISOString(),
      paidAt:
        payment.status === "PENDING" || payment.status === "EXPIRED"
          ? null
          : new Date().toISOString(),
      refundedAmount: 0,
      ...payment,
    },
  };
}

export const PAYMENT_STATES: PaymentState[] = [
  {
    name: "por pagar",
    booking: booking("PENDING", { status: "PENDING" }),
    title: "Falta pagar para confirmar",
    reserva: "Por pagar ahora",
  },
  {
    name: "abono pagado",
    booking: booking("CONFIRMED", { status: "APPROVED" }),
    title: "¡Reserva confirmada!",
    reserva: "Pagaste con Mercado Pago",
  },
  {
    name: "devuelto en parte",
    booking: booking("CONFIRMED", { status: "APPROVED", refundedAmount: 1000 }),
    title: "¡Reserva confirmada!",
    reserva: "Te devolvieron",
  },
  {
    name: "hora liberada",
    booking: booking("CANCELLED", { status: "EXPIRED" }),
    title: "La hora se liberó",
    reserva: /No se recibió el pago a tiempo/,
  },
  {
    name: "devuelto",
    booking: booking("CONFIRMED", { status: "REFUNDED" }),
    title: "Este pago se devolvió",
    reserva: "Peluquería Demo te devolvió el pago de $3.600.",
  },
  {
    name: "pagado sin hora",
    booking: booking("CANCELLED", { status: "UNMATCHED" }),
    title: "Pagaste, pero la hora ya no estaba",
    reserva: /cuando la hora ya no estaba disponible/,
  },
];

// La API responde con esta reserva (o con lo que diga `reply`, en orden)
export async function fakeBooking(
  page: Page,
  ...replies: (ManagedBooking | 404)[]
) {
  let i = 0;
  const next = () => replies[Math.min(i++, replies.length - 1)];
  await page.unroute(`**/api/public/bookings/${PAY_TOKEN}**`);
  await page.route(`**/api/public/bookings/${PAY_TOKEN}**`, (route) => {
    const reply = next();
    return reply === 404
      ? route.fulfill({
          status: 404,
          json: { message: "Reserva no encontrada" },
        })
      : route.fulfill({ json: reply });
  });
}

// La reserva que se está pagando, guardada en este navegador como al reservar
// (lib/payment-return.ts). `expires` en el pasado: ya venció. `order`: un
// pedido (ORDER_PAY_TOKEN) en vez de una reserva
export async function savePaymentReturn(
  page: Page,
  { showcase = false, expires = Date.now() + 60 * 60_000, order = false } = {},
) {
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    [
      KEY,
      JSON.stringify({
        ...(order
          ? { kind: "order", token: ORDER_PAY_TOKEN }
          : { token: PAY_TOKEN }),
        slug: DEMO.slug,
        brandColor: "#0f766e",
        showcase,
        expires,
      }),
    ],
  );
}

export const savedPaymentReturn = (page: Page) =>
  page.evaluate((key) => localStorage.getItem(key), KEY);

// Una reserva que empieza en `minutes` minutos en un negocio con ese plazo
// para cancelar con el enlace (docs/plan-cancelacion.md). `unpaid`: por pagar,
// que se cancela hasta que empieza
export function bookingIn(
  minutes: number,
  cancelNoticeMinutes: number | null,
  { unpaid = false } = {},
): ManagedBooking {
  const b = unpaid
    ? booking("PENDING", { status: "PENDING" })
    : booking("CONFIRMED", null);
  const startsAt = new Date(Date.now() + minutes * 60_000);
  return {
    ...b,
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 45 * 60_000).toISOString(),
    business: { ...b.business, cancelNoticeMinutes },
  };
}

// Un pedido de productos con cobro en cada estado del pago, para revisar
// /pedido/[token] sin Mercado Pago (docs/plan-cobro-pedidos.md, 4c-1)
export const ORDER_PAY_TOKEN = "e2e-pedido-pago";

export interface OrderPaymentState {
  name: string;
  order: PublicOrder;
  // El título del comprobante en /pago
  title: string;
  // Lo que dice la página del pedido sobre el pago
  pedido: string | RegExp;
}

// 2 × $9.000 + $7.000 con abono del 30%. `minutesToPay`: cuánto falta para que
// se acabe el plazo para pagar (negativo: ya se acabó)
export function payableOrder(
  status: OrderStatus,
  payment: Partial<ManagedPayment> & Pick<ManagedPayment, "status">,
  { minutesToPay = 15 } = {},
): PublicOrder {
  const createdAt = new Date(Date.now() - 5 * 60_000).toISOString();
  const closed = status === "CANCELLED" || status === "PICKED_UP";
  return {
    status,
    createdAt,
    readyAt: status === "READY" || status === "PICKED_UP" ? createdAt : null,
    closedAt: closed ? createdAt : null,
    cancelReason: null,
    pickupAt: null,
    products: [
      { name: "Shampoo sin sulfatos", quantity: 2, unitPrice: 9000 },
      { name: "Cera mate", quantity: 1, unitPrice: 7000 },
    ],
    total: 25000,
    business: {
      name: "Peluquería Demo",
      slug: DEMO.slug,
      timezone: "America/Santiago",
      phone: "+56 9 1234 5678",
      address: "Av. Pajaritos 1234, Maipú",
      hours: [{ days: "Lunes a viernes", from: "10:00", to: "19:00" }],
    },
    payment: {
      amount: 7500,
      total: 25000,
      policyText:
        "Si cancelas antes de que esté listo, te devolvemos el abono.",
      checkoutUrl:
        payment.status === "PENDING" ? "https://mp.test/checkout/e2e" : null,
      // El plazo para pagar termina 5 minutos antes de que venza (payBy)
      expiresAt: new Date(
        Date.now() + (minutesToPay + 5) * 60_000,
      ).toISOString(),
      paidAt:
        payment.status === "PENDING" || payment.status === "EXPIRED"
          ? null
          : createdAt,
      refundedAmount: 0,
      ...payment,
    },
  };
}

export const ORDER_PAYMENT_STATES: OrderPaymentState[] = [
  {
    name: "por pagar",
    order: payableOrder("PENDING", { status: "PENDING" }),
    title: "Falta pagar tu pedido",
    pedido: "Pagar $7.500",
  },
  {
    name: "abono pagado",
    order: payableOrder("NEW", { status: "APPROVED" }),
    title: "Pedido recibido",
    pedido: "Pagaste con Mercado Pago",
  },
  {
    name: "devuelto en parte",
    order: payableOrder("READY", { status: "APPROVED", refundedAmount: 2000 }),
    title: "Pedido recibido",
    pedido: "Te devolvieron",
  },
  {
    name: "cancelado pagado",
    order: payableOrder("CANCELLED", { status: "APPROVED" }),
    title: "El pedido se canceló",
    pedido: /lo hace desde su cuenta de Mercado Pago/,
  },
  {
    name: "vencido",
    order: payableOrder("CANCELLED", { status: "EXPIRED" }),
    title: "El pedido se canceló",
    pedido: /No se recibió el pago a tiempo/,
  },
  {
    name: "devuelto",
    order: payableOrder("CANCELLED", { status: "REFUNDED" }),
    title: "Este pago se devolvió",
    pedido: "Peluquería Demo te devolvió el pago de $7.500.",
  },
  {
    name: "pagado sin pedido",
    order: payableOrder("CANCELLED", { status: "UNMATCHED" }),
    title: "Pagaste, pero el pedido ya estaba cancelado",
    pedido: /cuando el pedido ya estaba cancelado/,
  },
];

// La API responde con este pedido (o con lo que diga `reply`, en orden): al
// verlo, al revisar su pago y al cancelarlo
export async function fakeOrder(page: Page, ...replies: PublicOrder[]) {
  let i = 0;
  const next = () => replies[Math.min(i++, replies.length - 1)];
  await page.unroute(`**/api/public/orders/${ORDER_PAY_TOKEN}**`);
  await page.route(`**/api/public/orders/${ORDER_PAY_TOKEN}**`, (route) =>
    route.fulfill({ json: next() }),
  );
}

// La página pública de la demo como la de un negocio que cobra: el abono
// (`percent`) y, con `orders`, también los pedidos (docs/plan-cobro-pedidos.md,
// 4d). Hasta la 4e el backend manda `orders: false`. `publicStyle`: para
// revisar el formulario en cada estilo
export async function chargeOrders(
  page: Page,
  {
    percent = 30,
    orders = true,
    publicStyle,
  }: { percent?: number; orders?: boolean; publicStyle?: PublicStyle } = {},
) {
  const url = `**/api/public/${DEMO.slug}`;
  await page.unroute(url);
  await page.route(url, async (route) => {
    const response = await route.fetch();
    const business = (await response.json()) as Record<string, unknown>;
    await route.fulfill({
      response,
      json: {
        ...business,
        deposit: { percent, policy: ORDER_POLICY, orders },
        ...(publicStyle && { publicStyle }),
      },
    });
  });
}

export const ORDER_POLICY =
  "Si cancelas antes de que esté listo, te devolvemos el abono.";
