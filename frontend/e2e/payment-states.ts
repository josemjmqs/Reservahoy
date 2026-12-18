import type { Page } from "@playwright/test";
import type {
  BookingPaymentStatus,
  BookingStatus,
  ManagedBooking,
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
// (lib/payment-return.ts). `expires` en el pasado: ya venció
export async function savePaymentReturn(
  page: Page,
  { showcase = false, expires = Date.now() + 60 * 60_000 } = {},
) {
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    [
      KEY,
      JSON.stringify({
        token: PAY_TOKEN,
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
