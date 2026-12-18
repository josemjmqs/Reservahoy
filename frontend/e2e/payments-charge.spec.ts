import {
  expect,
  request,
  test,
  type APIRequestContext,
} from "@playwright/test";
import {
  closeDb,
  createAccountToken,
  deleteBusinessBySlug,
  markPaymentUnmatched,
} from "./db";
import { openSlots, slotButtons, workdayFrom } from "./helpers";

// Cobro al reservar de punta a punta, con el Mercado Pago simulado
// (e2e/fake-mercadopago.mjs): un negocio nuevo conecta su cuenta, elige cobrar
// un abono, un cliente reserva, paga en la página de Mercado Pago y la reserva
// se confirma. Primero por la API y después en el navegador (el formulario,
// /pago y la página de la reserva), con la misma cuenta (por eso en serie). Corre con el backend levantado con MP_API_URL y
// MP_AUTH_URL apuntando al simulador, las claves de cobros y FRONTEND_URL en
// este frontend (la vuelta a /pago; el CI las pone; ver README). En local, sin
// eso, se salta; en CI falla, para que no se salte sin aviso

const API = process.env.E2E_API_URL ?? "http://localhost:3000";
const FAKE_MP = process.env.E2E_FAKE_MP_URL ?? "http://localhost:3999";
const run = Date.now().toString(36);
const slug = `cobro-${run}`;
const email = `cobro-${run}@test.local`;
const date = workdayFrom(40);

let owner: APIRequestContext;
let anon: APIRequestContext;
// El negocio quedó cobrando (y su servicio): las pruebas del navegador lo usan
let charging = false;
let serviceId = "";

test.describe.configure({ mode: "serial" });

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
  serviceId = service.id;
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
    // Los pedidos se cobran igual (docs/plan-cobro-pedidos.md, 4e)
    orders: true,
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
  charging = true;
});

test("en la página pública: ve el abono, vuelve sin pagar, paga y ve su reserva en /pago", async ({
  page,
}) => {
  test.skip(!charging, "el negocio no quedó cobrando (prueba anterior)");
  await openSlots(page, { slug, category: [], service: "Corte", date });
  await slotButtons(page).first().click();

  // Antes de pagar: cuánto ahora, cuánto en el local y la política
  const summary = page.locator("form dl");
  await expect(summary).toContainText("Ahora, con Mercado Pago$6.000");
  await expect(summary).toContainText("En el local$14.000");
  await expect(
    page.getByText("Se devuelve avisando 24 h antes."),
  ).toBeVisible();
  await page.getByLabel("Nombre").fill("Clienta Navegador");
  await page.getByLabel("Correo").fill(`navegador-${run}@test.local`);
  await page.getByRole("button", { name: "Pagar $6.000 y reservar" }).click();

  // En Mercado Pago vuelve sin pagar: la hora sigue guardada, por pagar
  await page.waitForURL(`${FAKE_MP}/checkout/**`);
  await page.getByRole("link", { name: "Volver sin pagar" }).click();
  await expect(
    page.getByRole("heading", { name: "Falta pagar para confirmar" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/pago$/);
  await expect(page.getByText("Tienes hasta las")).toBeVisible();
  await page.getByRole("button", { name: "Ya pagué, revisar" }).click();
  await expect(page.getByText("Todavía no vemos el pago")).toBeVisible();

  // Vuelve a pagar desde /pago y paga
  await page.getByRole("link", { name: "Pagar $6.000" }).click();
  await page.getByRole("button", { name: "Pagar", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "¡Reserva confirmada!" }),
  ).toBeVisible();
  await expect(page.getByText("Pagaste")).toBeVisible();

  // Su reserva muestra lo pagado, lo que queda para el local y la política
  await page.getByRole("link", { name: "Abrir mi reserva" }).click();
  await expect(page.getByRole("heading", { name: "Tu reserva" })).toBeVisible();
  await expect(page.getByText("Confirmada", { exact: true })).toBeVisible();
  const paidRows = page.locator("dl");
  await expect(paidRows).toContainText("Pagaste con Mercado Pago$6.000");
  await expect(paidRows).toContainText("En el local$14.000");
  await expect(
    page.getByText("Se devuelve avisando 24 h antes."),
  ).toBeVisible();
  // Al cancelar avisa que la devolución depende de la política (no cancela)
  const question = new Promise<string>((resolve) =>
    page.once("dialog", (dialog) => {
      resolve(dialog.message());
      void dialog.dismiss();
    }),
  );
  await page.getByRole("button", { name: "Cancelar reserva" }).click();
  expect(await question).toContain(
    "La devolución de los $6.000 que pagaste depende de la política de Peluquería Cobro",
  );
  await expect(page.getByText("Confirmada", { exact: true })).toBeVisible();

  // Ya pagada, este navegador no la guarda más
  await page.goto("/pago");
  await expect(
    page.getByRole("heading", {
      name: "No encontramos tu pago en este navegador",
    }),
  ).toBeVisible();
});

// Una reserva por pagar, hecha por la API para abrir su enlace directo
async function bookUnpaid(customer: string) {
  const { slots } = await (
    await anon.get(`/public/${slug}/availability`, {
      params: { serviceId, date },
    })
  ).json();
  const booked = await anon.post(`/public/${slug}/bookings`, {
    data: {
      serviceIds: [serviceId],
      startsAt: slots[0],
      name: customer,
      email: `${customer.toLowerCase().replace(/\W+/g, "-")}-${run}@test.local`,
    },
  });
  expect(booked.status()).toBe(201);
  return (await booked.json()) as {
    id: string;
    manageToken: string;
    payment: { checkoutUrl: string };
  };
}

test("la página de la reserva por pagar: se paga desde ahí o se cancela", async ({
  page,
}) => {
  test.skip(!charging, "el negocio no quedó cobrando (primera prueba)");
  const booking = await bookUnpaid("Por Pagar");
  await page.goto(`/reserva/${booking.manageToken}`);
  await expect(page.getByText("Por pagar", { exact: true })).toBeVisible();
  await expect(page.locator("dl")).toContainText("Por pagar ahora$6.000");
  await expect(page.getByText("Tienes hasta las")).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Pagar $6.000" }),
  ).toHaveAttribute("href", booking.payment.checkoutUrl);
  await page.getByRole("button", { name: "Ya pagué, revisar" }).click();
  await expect(page.getByText("Todavía no vemos el pago")).toBeVisible();

  // Paga en otra pestaña y vuelve a revisar: queda confirmada y pagada
  const paid = await fetch(`${booking.payment.checkoutUrl}/pay`, {
    method: "POST",
    redirect: "manual",
  });
  expect(paid.status).toBe(303);
  await page.getByRole("button", { name: "Ya pagué, revisar" }).click();
  await expect(page.getByText("Confirmada", { exact: true })).toBeVisible();
  await expect(page.locator("dl")).toContainText(
    "Pagaste con Mercado Pago$6.000",
  );
  await expect(page.getByRole("link", { name: "Pagar $6.000" })).toHaveCount(0);

  // Otra por pagar se cancela antes de pagarla: ya no se puede pagar
  const other = await bookUnpaid("Cancela Sin Pagar");
  await page.goto(`/reserva/${other.manageToken}`);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Cancelar reserva" }).click();
  await expect(page.getByText("Cancelada", { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      "La reserva se canceló antes del pago. No se te cobró nada.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: /^Pagar/ })).toHaveCount(0);
  const view = await (
    await anon.get(`/public/bookings/${other.manageToken}`)
  ).json();
  expect(view.payment).toMatchObject({
    status: "CANCELLED",
    checkoutUrl: null,
  });
});

test("la Agenda muestra el pago y confirma sin pago una reserva por pagar", async ({
  page,
}) => {
  test.skip(!charging, "el negocio no quedó cobrando (primera prueba)");
  const booking = await bookUnpaid("Agenda Sin Pago");

  // Por pagar no se completa ni se marca "No se presentó"
  for (const status of ["COMPLETED", "NO_SHOW"])
    expect(
      (
        await owner.patch(`/agenda/${booking.id}/status`, { data: { status } })
      ).status(),
    ).toBe(409);
  expect((await owner.post(`/agenda/${booking.id}/complete`)).status()).toBe(
    409,
  );

  // La dueña entra al panel con la sesión de la API
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto(`/dashboard/agenda?date=${date}`);
  const card = page
    .getByRole("listitem")
    .filter({ hasText: "Agenda Sin Pago" });
  await expect(card.getByText("Por pagar", { exact: true })).toBeVisible();
  await expect(card).toContainText(
    "Por pagar $6.000 · si no paga, la hora se libera a las",
  );
  await expect(card.getByRole("button", { name: "Completada" })).toHaveCount(0);
  await expect(
    card.getByRole("button", { name: "No se presentó" }),
  ).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Cancelar" })).toBeVisible();

  // La de la primera prueba, pagada con abono
  await expect(
    page.getByRole("listitem").filter({ hasText: "Clienta Cobro" }),
  ).toContainText("Abono pagado $6.000 · $14.000 en el local");

  // Confirmar sin pago: pregunta, cancela el cobro y queda confirmada
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toContain("sin el pago en línea");
    void dialog.accept();
  });
  await card.getByRole("button", { name: "Confirmar sin pago" }).click();
  await expect(card.getByText("Confirmada", { exact: true })).toBeVisible();
  await expect(card).toContainText("Confirmada sin el pago en línea");
  await expect(card.getByRole("button", { name: "Completada" })).toBeVisible();

  // Ya no se puede pagar en Mercado Pago, y el cliente ve que se confirmó
  const pay = await fetch(`${booking.payment.checkoutUrl}/pay`, {
    method: "POST",
    redirect: "manual",
  });
  expect(pay.status).toBe(409);
  const view = await (
    await anon.get(`/public/bookings/${booking.manageToken}`)
  ).json();
  expect(view.status).toBe("CONFIRMED");
  expect(view.payment).toMatchObject({ status: "WAIVED", checkoutUrl: null });
  await page.goto(`/reserva/${booking.manageToken}`);
  await expect(page.getByText("Confirmada", { exact: true })).toBeVisible();
  await expect(
    page.getByText("confirmó tu reserva sin el pago en línea"),
  ).toBeVisible();
});

test("cancelar una reserva pagada: con el enlace y desde la Agenda", async ({
  page,
}) => {
  test.skip(!charging, "el negocio no quedó cobrando (primera prueba)");
  const pay = async (booking: Awaited<ReturnType<typeof bookUnpaid>>) => {
    await fetch(`${booking.payment.checkoutUrl}/pay`, {
      method: "POST",
      redirect: "manual",
    });
    const synced = await (
      await anon.post(`/public/bookings/${booking.manageToken}/payment`)
    ).json();
    expect(synced.payment.status).toBe("APPROVED");
  };

  // El cliente la cancela con su enlace: ya no corre lo del local y la
  // devolución depende del negocio
  const byLink = await bookUnpaid("Pagada Enlace");
  await pay(byLink);
  await page.goto(`/reserva/${byLink.manageToken}`);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Cancelar reserva" }).click();
  await expect(page.getByText("Cancelada", { exact: true })).toBeVisible();
  await expect(page.locator("dl")).toContainText(
    "Pagaste con Mercado Pago$6.000",
  );
  await expect(page.locator("dl")).not.toContainText("En el local");
  await expect(
    page.getByText("La reserva se canceló. Si corresponde devolverte el pago"),
  ).toBeVisible();
  await expect(page.getByText("Política de devolución")).toBeVisible();

  // La dueña cancela otra desde la Agenda: el diálogo dice lo pagado y que
  // la devuelve ella desde Mercado Pago
  const byOwner = await bookUnpaid("Pagada Agenda");
  await pay(byOwner);
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto(`/dashboard/agenda?date=${date}`);
  const card = page.getByRole("listitem").filter({ hasText: "Pagada Agenda" });
  await card.getByRole("button", { name: "Cancelar" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(
    "Pagada Agenda pagó $6.000 con Mercado Pago y cancelar no se lo devuelve",
  );
  await expect(dialog).toContainText("devuélveselo desde tu cuenta");
  await dialog.getByRole("button", { name: "Sí, cancelar" }).click();
  await expect(dialog).toBeHidden();
  await expect(card.getByText("Cancelada", { exact: true })).toBeVisible();
  await expect(card).toContainText(
    "Pagó $6.000 · la devolución, si corresponde, se hace desde Mercado Pago",
  );
  // La del enlace también se ve así en la Agenda
  await expect(
    page.getByRole("listitem").filter({ hasText: "Pagada Enlace" }),
  ).toContainText("Pagó $6.000 · la devolución");
});

test("devoluciones, contracargos y pagos sin hora", async ({ page }) => {
  test.skip(!charging, "el negocio no quedó cobrando (primera prueba)");
  // Paga y el backend se entera; después se revisa de nuevo (como al llegar
  // el aviso de Mercado Pago, que cubre también devoluciones y contracargos)
  const sync = async (token: string) =>
    (await anon.post(`/public/bookings/${token}/payment`)).json();
  const paid = async (customer: string) => {
    const booking = await bookUnpaid(customer);
    await fetch(`${booking.payment.checkoutUrl}/pay`, {
      method: "POST",
      redirect: "manual",
    });
    expect((await sync(booking.manageToken)).payment.status).toBe("APPROVED");
    return booking;
  };

  // El negocio devuelve una parte desde Mercado Pago: sigue pagada
  const partial = await paid("Devuelta Parcial");
  expect(
    (
      await fetch(`${partial.payment.checkoutUrl}/refund?amount=2000`, {
        method: "POST",
      })
    ).status,
  ).toBe(201);
  expect((await sync(partial.manageToken)).payment).toMatchObject({
    status: "APPROVED",
    refundedAmount: 2000,
  });

  // El resto, entera: queda devuelta
  const full = await paid("Devuelta Entera");
  await fetch(`${full.payment.checkoutUrl}/refund`, { method: "POST" });
  expect((await sync(full.manageToken)).payment).toMatchObject({
    status: "REFUNDED",
    refundedAmount: 6000,
  });

  // El cliente la desconoce con su banco
  const disputed = await paid("Con Contracargo");
  await fetch(`${disputed.payment.checkoutUrl}/chargeback`, {
    method: "POST",
  });
  expect((await sync(disputed.manageToken)).payment.status).toBe(
    "CHARGED_BACK",
  );

  // Un pago que llegó sin hora
  const orphan = await bookUnpaid("Sin Hora");
  await markPaymentUnmatched(orphan.id);

  // La página de la reserva dice lo devuelto
  await page.goto(`/reserva/${partial.manageToken}`);
  await expect(page.locator("dl")).toContainText("Te devolvieron$2.000");

  // La Agenda de la dueña: lo devuelto, devuelto y revertido, y el aviso fijo
  // del pago sin hora hasta marcarlo como resuelto
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto(`/dashboard/agenda?date=${date}`);
  const card = (name: string) =>
    page.getByRole("listitem").filter({ hasText: name });
  await expect(card("Devuelta Parcial")).toContainText(
    "Pagó $6.000 · se le devolvieron $2.000",
  );
  await expect(card("Devuelta Entera")).toContainText(
    "Pago de $6.000 devuelto",
  );
  await expect(card("Con Contracargo")).toContainText(
    "Pago de $6.000 revertido en Mercado Pago",
  );
  const notice = page.getByRole("region", { name: "Un pago sin hora" });
  await expect(notice).toContainText("Sin Hora pagó $6.000");
  page.once("dialog", (dialog) => void dialog.accept());
  await notice.getByRole("button", { name: "Marcar como resuelto" }).click();
  await expect(notice).toBeHidden();
  expect(await (await owner.get("/agenda/unmatched")).json()).toEqual([]);

  // La dueña gana el contracargo: el dinero vuelve a ella y queda pagada
  await fetch(`${disputed.payment.checkoutUrl}/chargeback?result=reimbursed`, {
    method: "POST",
  });
  expect((await sync(disputed.manageToken)).payment.status).toBe("APPROVED");
  await page.reload();
  await expect(card("Con Contracargo")).toContainText(
    "Abono pagado $6.000 · $14.000 en el local",
  );
});

test("el pago mínimo de Mercado Pago: sube el abono, o se paga en el local si cuesta menos", async ({
  page,
}) => {
  test.skip(!charging, "el negocio no quedó cobrando (prueba anterior)");
  // Con el abono del 30 %: $3.000 darían $900 y $800 darían $240, bajo los
  // $1.000 que acepta Mercado Pago
  for (const data of [
    { name: "Peinado", durationMin: 30, price: 3000 },
    { name: "Flequillo", durationMin: 15, price: 800 },
  ]) {
    expect((await owner.post("/services", { data })).ok()).toBe(true);
  }

  await openSlots(page, { slug, category: [], service: "Peinado", date });
  await slotButtons(page).first().click();
  const summary = page.locator("form dl");
  await expect(summary).toContainText("Ahora, con Mercado Pago$1.000");
  await expect(summary).toContainText("En el local$2.000");
  await expect(summary).toContainText("Es el pago mínimo de Mercado Pago.");
  await expect(
    page.getByRole("button", { name: "Pagar $1.000 y reservar" }),
  ).toBeVisible();

  // Cuesta menos que el mínimo: se reserva sin pagar en línea
  await openSlots(page, { slug, category: [], service: "Flequillo", date });
  await slotButtons(page).first().click();
  await expect(
    page.getByRole("button", { name: "Confirmar reserva" }),
  ).toBeVisible();
  await expect(page.locator("form dl")).toHaveCount(0);
});

// docs/plan-productos.md, PR 2b: los productos de una reserva suman al total y
// al abono (por la API; en la página pública, la prueba que sigue)
test("con productos: el total y el abono los suman por su cantidad", async () => {
  test.skip(!charging, "el negocio no quedó cobrando (primera prueba)");
  const product = await owner.post("/products", {
    data: { name: "Filtro", price: 8990 },
  });
  expect(product.ok()).toBe(true);
  const { slots } = await (
    await anon.get(`/public/${slug}/availability`, {
      params: { serviceId, date },
    })
  ).json();
  const booked = await anon.post(`/public/${slug}/bookings`, {
    data: {
      serviceIds: [serviceId],
      startsAt: slots[0],
      products: [{ productId: (await product.json()).id, quantity: 2 }],
      name: "Cliente Productos",
      email: `productos-${run}@test.local`,
    },
  });
  expect(booked.status()).toBe(201);
  const { payment } = await booked.json();
  // Corte $20.000 + 2 × $8.990 = $37.980; el 30 % = $11.394
  expect(payment).toMatchObject({ total: 37980, amount: 11394 });
  // Y eso es lo que pide Mercado Pago
  const checkout = await (await fetch(payment.checkoutUrl)).text();
  expect(checkout).toContain("Total: <strong>$11.394</strong>");
  expect(checkout).not.toContain("Filtro");
});

// docs/plan-productos.md, 2e-3: en la página pública el cliente suma el
// producto de la prueba anterior, ve el abono con él, paga y /pago lo muestra
test("en la página pública con productos: el abono los suma y /pago los muestra", async ({
  page,
}) => {
  test.skip(!charging, "el negocio no quedó cobrando (primera prueba)");
  await openSlots(page, { slug, category: [], service: "Corte", date });
  // El filtro (sin categoría) va en "Productos", después de los servicios
  await page.getByRole("button", { name: /^Productos/ }).click();
  await page.getByRole("button", { name: "Seleccionar Filtro" }).click();
  await page.getByRole("button", { name: "Uno más de Filtro" }).click();
  await slotButtons(page).first().click();

  // Corte $20.000 + 2 × $8.990 = $37.980; el 30 % = $11.394
  const summary = page.locator("form dl");
  await expect(summary).toContainText("Ahora, con Mercado Pago$11.394");
  await expect(summary).toContainText("En el local$26.586");
  await page.getByLabel("Nombre").fill("Clienta Productos");
  await page.getByLabel("Correo").fill(`productos-web-${run}@test.local`);
  await page.getByRole("button", { name: "Pagar $11.394 y reservar" }).click();

  await page.waitForURL(`${FAKE_MP}/checkout/**`);
  await page.getByRole("button", { name: "Pagar", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "¡Reserva confirmada!" }),
  ).toBeVisible();
  const receipt = page.locator("main dl");
  await expect(receipt).toContainText("Filtro × 2$17.980");
  await expect(receipt).toContainText("Total$37.980");
  await expect(receipt).toContainText("Pagaste$11.394");
});

// docs/plan-cobro-pedidos.md, 4e: un pedido de solo productos en un negocio
// que cobra. Se paga el mismo abono que una reserva, el negocio no lo ve hasta
// que se paga, y después Pedidos muestra lo pagado. Usa el filtro de las
// pruebas anteriores
test("un pedido en la página pública: paga el abono en Mercado Pago, lo ve en /pago y el negocio en Pedidos", async ({
  page,
}) => {
  test.skip(!charging, "el negocio no quedó cobrando (primera prueba)");
  const customer = `Clienta Pedido ${run}`;
  await page.goto(`/${slug}`);
  const main = page.locator("main");
  await main.getByRole("button", { name: /^Productos/ }).click();
  await main.getByRole("button", { name: "Seleccionar Filtro" }).click();
  await page
    .locator("[data-fixed-bottom]")
    .getByRole("button", { name: "Hacer pedido" })
    .click();

  // Filtro $8.990; el 30 % = $2.697 ahora y $6.293 al retirar
  const form = page.locator("form");
  await expect(form).toContainText("Ahora, con Mercado Pago$2.697");
  await expect(form).toContainText("Al retirar$6.293");
  await expect(form.getByText("Se devuelve avisando 24 h antes.")).toBeVisible();
  await form.getByLabel("Nombre").fill(customer);
  await form.getByLabel("Correo").fill(`pedido-web-${run}@test.local`);
  await form.getByRole("button", { name: "Pagar $2.697 y pedir" }).click();

  // Vuelve sin pagar: el pedido sigue por pagar y el negocio no lo ve
  await page.waitForURL(`${FAKE_MP}/checkout/**`);
  await page.getByRole("link", { name: "Volver sin pagar" }).click();
  await expect(
    page.getByRole("heading", { name: "Falta pagar tu pedido" }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/pago$/);
  const open = await (await owner.get("/orders")).json();
  expect(JSON.stringify(open)).not.toContain(customer);

  // Paga desde /pago: el pedido queda recibido, con lo pagado
  await page.getByRole("link", { name: "Pagar $2.697" }).click();
  await page.getByRole("button", { name: "Pagar", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Pedido recibido" }),
  ).toBeVisible();
  const receipt = page.locator("main dl");
  await expect(receipt).toContainText("Filtro × 1$8.990");
  await expect(receipt).toContainText("Pagaste$2.697");
  await expect(receipt).toContainText("Al retirar$6.293");

  // Su página muestra lo pagado y lo que queda al retirar
  await page.getByRole("link", { name: "Abrir mi pedido" }).click();
  await expect(page).toHaveURL(/\/pedido\/[\w-]+$/);
  await expect(page.getByRole("status")).toContainText("Recibido");
  await expect(
    page.locator("main dl").filter({ hasText: "Pagaste con Mercado Pago" }),
  ).toContainText("Pagaste con Mercado Pago$2.697Al retirar$6.293");

  // Y el negocio lo ve en Pedidos, con el abono pagado
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto("/dashboard/orders");
  const card = page
    .getByRole("listitem")
    .filter({ has: page.getByText(customer, { exact: true }) });
  await expect(card).toContainText(
    "Abono pagado $2.697 · quedan $6.293 al retirar",
  );
});
