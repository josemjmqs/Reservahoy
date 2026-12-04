import {
  expect,
  request,
  test,
  type APIRequestContext,
} from "@playwright/test";
import { closeDb, createAccountToken, deleteBusinessBySlug } from "./db";
import { workdayFrom } from "./helpers";

// Cobro al reservar de punta a punta por la API, con el Mercado Pago simulado
// (e2e/fake-mercadopago.mjs): un negocio nuevo conecta su cuenta, elige cobrar
// un abono, un cliente reserva, paga en la página de Mercado Pago y la reserva
// se confirma. Corre con el backend levantado con MP_API_URL y MP_AUTH_URL
// apuntando al simulador y las claves de cobros (el CI las pone; ver README).
// En local, sin eso, se salta; en CI falla, para que no se salte sin aviso

const API = process.env.E2E_API_URL ?? "http://localhost:3000";
const FAKE_MP = process.env.E2E_FAKE_MP_URL ?? "http://localhost:3999";
const run = Date.now().toString(36);
const slug = `cobro-${run}`;
const email = `cobro-${run}@test.local`;
const date = workdayFrom(40);

let owner: APIRequestContext;
let anon: APIRequestContext;

test.beforeAll(async () => {
  // IP propias: registrarse tiene un límite de 5 por minuto
  owner = await request.newContext({
    baseURL: API,
    extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.40" },
  });
  anon = await request.newContext({
    baseURL: API,
    extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.41" },
  });
});

test.afterAll(async () => {
  await owner?.dispose();
  await anon?.dispose();
  await deleteBusinessBySlug(slug);
  await closeDb();
});

// Si el backend tiene los cobros configurados y el simulador responde
async function ready(): Promise<string | null> {
  const fake = await fetch(`${FAKE_MP}/health`).catch(() => null);
  if (!fake?.ok) return `el Mercado Pago simulado no responde en ${FAKE_MP}`;
  const account = await owner.get("/payments/account");
  if (!(await account.json()).available) {
    return "el backend no tiene las claves de cobros (MP_CLIENT_ID, MP_CLIENT_SECRET, PAYMENTS_ENC_KEY)";
  }
  return null;
}

test("un negocio que cobra: el cliente paga en Mercado Pago y la reserva se confirma", async () => {
  // Un negocio nuevo, con el correo confirmado (si no, no recibe reservas)
  expect(
    (
      await owner.post("/auth/register", {
        data: {
          name: "Dueña Cobro",
          email,
          password: "password123",
          businessName: "Peluquería Cobro",
          slug,
        },
      })
    ).status(),
  ).toBe(201);
  const missing = await ready();
  if (missing) {
    expect(process.env.CI ? missing : null, missing ?? "").toBeNull();
    test.skip(true, missing);
  }
  const token = await createAccountToken("verify-email", email);
  expect(
    (await owner.post("/auth/verify-email", { data: { token } })).ok(),
  ).toBe(true);

  const service = await (
    await owner.post("/services", {
      data: { name: "Corte", durationMin: 30, price: 20000 },
    })
  ).json();
  expect(
    (
      await owner.put("/working-hours", {
        data: {
          days: [1, 2, 3, 4, 5, 6].map((weekday) => ({
            weekday,
            opensAt: "09:00",
            closesAt: "18:00",
          })),
        },
      })
    ).ok(),
  ).toBe(true);

  // Sin cobro, la página pública no pide pagar
  expect((await (await anon.get(`/public/${slug}`)).json()).deposit).toBeNull();

  // Conectar Mercado Pago: la página de autorización vuelve al panel con un
  // código, que el panel manda al backend
  const { url } = await (await owner.post("/payments/connect/start")).json();
  const authorize = await fetch(url, { redirect: "manual" });
  const back = new URL(authorize.headers.get("location")!);
  expect(back.pathname).toBe("/dashboard/settings/mercadopago");
  expect(
    (
      await owner.post("/payments/connect", {
        data: {
          code: back.searchParams.get("code"),
          state: back.searchParams.get("state"),
        },
      })
    ).ok(),
  ).toBe(true);
  expect(
    (
      await owner.patch("/business", {
        data: {
          depositPercent: 30,
          paymentPolicy: "Se devuelve avisando 24 h antes.",
        },
      })
    ).ok(),
  ).toBe(true);

  // La página pública dice cuánto se paga y la política
  expect((await (await anon.get(`/public/${slug}`)).json()).deposit).toEqual({
    percent: 30,
    policy: "Se devuelve avisando 24 h antes.",
  });

  // El cliente reserva: queda por pagar, con la página de pago del simulador
  const { slots } = await (
    await anon.get(`/public/${slug}/availability`, {
      params: { serviceId: service.id, date },
    })
  ).json();
  expect(slots.length).toBeGreaterThan(0);
  const booked = await anon.post(`/public/${slug}/bookings`, {
    data: {
      serviceIds: [service.id],
      startsAt: slots[0],
      name: "Clienta Cobro",
      email: `clienta-${run}@test.local`,
    },
  });
  expect(booked.status()).toBe(201);
  const booking = await booked.json();
  expect(booking.status).toBe("PENDING");
  expect(booking.payment).toMatchObject({ amount: 6000, total: 20000 });
  expect(booking.payment.checkoutUrl).toMatch(`${FAKE_MP}/checkout/`);

  // La hora queda tomada mientras está por pagar
  const after = await (
    await anon.get(`/public/${slug}/availability`, {
      params: { serviceId: service.id, date },
    })
  ).json();
  expect(after.slots).not.toContain(slots[0]);

  // La Agenda la muestra por pagar
  const agenda = async () =>
    (
      await (
        await owner.get("/agenda", { params: { from: date, to: date } })
      ).json()
    ).find((b: { id: string }) => b.id === booking.id);
  expect((await agenda()).payment).toMatchObject({
    status: "PENDING",
    amount: 6000,
    total: 20000,
  });

  // Paga en Mercado Pago, que lo devuelve a /pago
  const paid = await fetch(`${booking.payment.checkoutUrl}/pay`, {
    method: "POST",
    redirect: "manual",
  });
  expect(paid.status).toBe(303);
  expect(new URL(paid.headers.get("location")!).pathname).toBe("/pago");

  // Al volver, el backend consulta la order y confirma
  const synced = await (
    await anon.post(`/public/bookings/${booking.manageToken}/payment`)
  ).json();
  expect(synced.status).toBe("CONFIRMED");
  expect(synced.payment).toMatchObject({
    status: "APPROVED",
    amount: 6000,
    checkoutUrl: null,
  });
  expect((await agenda()).payment).toMatchObject({ status: "APPROVED" });
});
