import {
  expect,
  request,
  test,
  type APIRequestContext,
  type Locator,
  type Page,
} from "@playwright/test";
import { closeDb, createInvitation, deleteMember, deleteOrders } from "./db";
import {
  AUTH_FILE,
  DEMO,
  fakePayments,
  loginAsDemo,
  loginAsReception,
  loginAsStaff,
  openSlots,
  workdayFrom,
  slotButtons,
} from "./helpers";
import {
  bookingIn,
  chargeOrders,
  fakeBooking,
  fakeOrder,
  ORDER_PAY_TOKEN,
  ORDER_PAYMENT_STATES,
  PAY_TOKEN,
  PAYMENT_STATES,
  savePaymentReturn,
} from "./payment-states";

// Cada página se ve completa en celulares de todo tamaño, sin zoom.
// - Anchos: 280 (pantalla de afuera de un plegable), 320 (iPhone SE de primera
//   generación, o un Android con la letra o la pantalla en "grande": Chrome
//   agranda la página y la deja más angosta), 360 y 412 (Android comunes), y
//   el celular de lado (740 × 360)
// - isMobile: el navegador respeta la etiqueta viewport como un teléfono. Si
//   algo no cabe, la página queda más ancha que la pantalla y el teléfono la
//   muestra achicada o cortada
// - Campos de 16 px o más: con menos, Safari en iPhone agranda la página al
//   tocar el campo y no la vuelve a achicar. Playwright no reproduce ese zoom,
//   así que se revisa el tamaño de la letra
// - Corre en Chromium (Android) y en WebKit (el motor de Safari en iPhone):
//   proyectos `chromium` y `webkit` de playwright.config.ts
// - Los diálogos (horas, color, completar y cancelar una reserva) caben en la
//   pantalla, también de lado
// - La vuelta de Mercado Pago (/pago, en los dos estilos) y las páginas de la
//   reserva y del pedido, en cada estado del pago (simulado: payment-states.ts)
// En los teléfonos de verdad, OverflowWatch avisa a Sentry lo que esto no vio

const WIDTHS = [280, 320, 360, 412];
const LANDSCAPE = { width: 740, height: 360 };

const PUBLIC_PAGES = [
  "/",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password?token=e2e",
  "/privacidad",
  "/terminos",
  // Sin una reserva por pagar en este navegador: "revisa tu correo"
  "/pago",
  `/${DEMO.slug}`,
];
const OWNER_PAGES = [
  "/dashboard/agenda",
  "/dashboard/orders",
  "/dashboard/services",
  "/dashboard/services/products",
  "/dashboard/team",
  "/dashboard/hours",
  "/dashboard/blocks",
  "/dashboard/settings",
  "/dashboard/support",
];
const STAFF_PAGES = [
  "/dashboard/agenda",
  "/dashboard/hours",
  "/dashboard/blocks",
  "/dashboard/settings",
  "/dashboard/support",
];
// Recepción también maneja los pedidos (la demo local vende productos)
const RECEPTION_PAGES = [...STAFF_PAGES, "/dashboard/orders"];

// Lo que se sale por la derecha de la pantalla (vacío si todo cabe). Nombra
// los elementos más adentro que se salen, sin contar lo fijo (como la barra de
// abajo), que se estira con la página cuando otra cosa la ensancha. La misma
// detección que findOverflow (src/lib/overflow.ts), contra el ancho pedido
async function overflow(page: Page, width: number) {
  return page.evaluate((w) => {
    const out = document.documentElement.scrollWidth - w;
    if (out <= 0) return [];
    const sticksOut = (el: Element) => el.getBoundingClientRect().right > w + 0.5;
    const inFixed = (el: Element | null): boolean =>
      !!el && (getComputedStyle(el).position === "fixed" || inFixed(el.parentElement));
    return [...document.querySelectorAll("body *")]
      .filter((el) => sticksOut(el) && ![...el.children].some(sticksOut) && !inFixed(el))
      .slice(0, 3)
      .map((el) => `<${el.tagName.toLowerCase()} class="${el.getAttribute("class") ?? ""}">`)
      .concat(`${out}px de más`);
  }, width);
}

// Campos donde se escribe o se elige con letra menor a 16 px
async function smallFields(page: Page) {
  return page.evaluate(() =>
    [
      ...document.querySelectorAll(
        'input:not([type="checkbox"],[type="radio"],[type="range"],[type="file"],[type="hidden"]), select, textarea',
      ),
    ]
      .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
      .map((el) => `${el.outerHTML.slice(0, 80)} (${getComputedStyle(el).fontSize})`),
  );
}

async function check(page: Page, name: string) {
  const { width } = page.viewportSize()!;
  // Las páginas del panel cargan sus datos después: se espera a que llegue todo
  await page.waitForLoadState("networkidle");
  expect.soft(await overflow(page, width), `${name} se sale de lado a ${width} px`).toEqual([]);
  expect.soft(await smallFields(page), `${name}: campos con letra menor a 16 px`).toEqual([]);
  // El aviso de navegador antiguo (app/layout.tsx) no aparece en uno actual
  await expect.soft(page.locator(".old-browser"), "aviso de navegador antiguo").toBeHidden();
}

// Elegir una imagen para el logo abre el diálogo para encuadrarla (no se sube
// nada: checkDialog lo cierra con Esc). PNG de 1x1
const pickLogo = (page: Page) =>
  page.locator('input[type="file"]').setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
      "base64",
    ),
  });

// Abre un diálogo, revisa que quepa entero en la pantalla y que su contenido no
// se salga de lado (si es más alto que la pantalla, se desplaza por dentro), y
// lo cierra con Esc
async function checkDialog(
  page: Page,
  open: Locator | (() => Promise<unknown>),
  name: string,
) {
  const { width, height } = page.viewportSize()!;
  await (typeof open === "function" ? open() : open.click());
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toBeVisible();
  // Algunos entran deslizándose desde abajo
  await page.waitForTimeout(400);
  const box = (await dialog.boundingBox())!;
  const where = `${name} a ${width}×${height}`;
  expect.soft(box.x, `${where}: se sale por la izquierda`).toBeGreaterThanOrEqual(-0.5);
  expect.soft(box.x + box.width, `${where}: se sale por la derecha`).toBeLessThanOrEqual(width + 0.5);
  expect.soft(box.y, `${where}: se sale por arriba`).toBeGreaterThanOrEqual(-0.5);
  expect.soft(box.y + box.height, `${where}: se sale por abajo`).toBeLessThanOrEqual(height + 0.5);
  expect
    .soft(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth), `${where}: contenido más ancho`)
    .toBeLessThanOrEqual(0);
  expect.soft(await smallFields(page), `${where}: campos con letra menor a 16 px`).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

// Datos que comparten las pruebas: una reserva (para su enlace y para abrir
// sus diálogos en la Agenda sin cambiarla) y un profesional con una invitación
// vigente. Se crean una vez por navegador
const run = Date.now().toString(36);
const customer = `Celulares E2E ${run}`;
let booking = { date: "", manageToken: "" };
let invitee = { id: "", token: "" };
// Un pedido abierto, para ver su tarjeta y abrir "Cancelar" sin cancelarlo, y
// su enlace (/pedido/[token]) con la dirección y el horario
const orderCustomer = `Pedido Celulares ${run}`;
let orderId = "";
let orderToken = "";
// Los pedidos que se hacen desde la página pública, para borrarlos al final
const publicOrders: string[] = [];
let owner: APIRequestContext;

test.beforeAll(async ({ playwright }, testInfo) => {
  owner = await playwright.request.newContext({
    baseURL: testInfo.project.use.baseURL,
    storageState: AUTH_FILE,
  });

  // Reserva por la API en el primer día con horas libres (se acumulan hasta el
  // próximo seed, como las de las otras pruebas)
  const business = await (await owner.get(`/api/public/${DEMO.slug}`)).json();
  const service = business.services.find((s: { name: string }) => s.name === "Corte de pelo");
  for (let days = 40; !booking.manageToken && days < 70; days++) {
    const date = workdayFrom(days);
    const { slots } = await (
      await owner.get(`/api/public/${DEMO.slug}/availability?serviceId=${service.id}&date=${date}`)
    ).json();
    if (!slots.length) continue;
    const res = await owner.post(`/api/public/${DEMO.slug}/bookings`, {
      data: {
        serviceId: service.id,
        startsAt: slots[0],
        name: customer,
        email: `e2e-celulares-${run}@ejemplo.cl`,
      },
    });
    expect(res.status()).toBe(201);
    booking = { date, manageToken: (await res.json()).manageToken };
  }
  expect(booking.manageToken, "debería haber horas libres").toBeTruthy();

  const member = await owner.post("/api/members", {
    data: { displayName: `E2E Celular ${run}` },
  });
  expect(member.status()).toBe(201);
  invitee.id = (await member.json()).id;
  invitee.token = await createInvitation(invitee.id, `e2e-celular-${run}@test.local`);

  const product = business.products.find((p: { name: string }) => p.name === "Shampoo sin sulfatos");
  const order = await owner.post(`/api/public/${DEMO.slug}/orders`, {
    data: {
      products: [{ productId: product.id, quantity: 2 }],
      name: orderCustomer,
      email: `e2e-celulares-pedido-${run}@ejemplo.cl`,
      phone: "+56 9 1234 5678",
      notes: "Pasa a buscarlo después del trabajo",
    },
  });
  expect(order.status()).toBe(201);
  ({ id: orderId, manageToken: orderToken } = await order.json());
});

// Deja el negocio demo sin el profesional de prueba
test.afterAll(async () => {
  if (invitee.id) await deleteMember(invitee.id);
  if (orderId) await deleteOrders([orderId]);
  await deleteOrders(publicOrders.splice(0));
  await closeDb();
  await owner?.dispose();
  booking = { date: "", manageToken: "" };
  orderId = "";
  orderToken = "";
  invitee = { id: "", token: "" };
});

// "Cancelar" de un pedido (docs/plan-productos.md, 3c): el diálogo con el
// motivo cabe en la pantalla (Esc lo cierra sin cancelar)
async function orderDialog(page: Page) {
  await page.goto("/dashboard/orders");
  const order = page.getByRole("listitem").filter({ has: page.getByText(orderCustomer, { exact: true }) });
  await expect(order).toContainText("Recibido");
  await checkDialog(page, order.getByRole("button", { name: "Cancelar" }), "Cancelar un pedido");
}

async function bookingForm(page: Page) {
  // El formulario con nombre, teléfono y correo aparece al elegir una hora
  await openSlots(page, {
    category: ["Cortes", "Otros"],
    service: "Corte de pelo",
    date: workdayFrom(35),
  });
  await page.getByRole("button", { name: /^\d{1,2}:\d{2}/ }).first().click();
  await expect(page.getByLabel("Nombre")).toBeVisible();
  await check(page, "formulario de reserva");
}

// Un pedido de solo productos (docs/plan-productos.md, 3e): la barra con
// "Hacer pedido", el formulario y el comprobante "Pedido recibido"
async function orderForm(page: Page, label: string) {
  await page.goto(`/${DEMO.slug}`);
  const main = page.locator("main");
  await main.getByRole("button", { name: /^Peinado/ }).click();
  await main.getByRole("button", { name: "Seleccionar Cera mate" }).click();
  const bar = page.locator("[data-fixed-bottom]");
  await expect(bar.getByRole("button", { name: "Hacer pedido" })).toBeVisible();
  await check(page, "barra de un pedido");
  await bar.getByRole("button", { name: "Hacer pedido" }).click();
  const form = page.locator("form");
  await expect(form.getByLabel("Notas (opcional)")).toBeVisible();
  await check(page, "formulario del pedido");
  await form.getByLabel("Nombre").fill(`Pedido Celular ${run}`);
  await form.getByLabel("Correo").fill(`e2e-celular-pedido-${label}-${run}@ejemplo.cl`);
  const created = page.waitForResponse((r) => r.url().endsWith("/orders") && r.request().method() === "POST");
  await form.getByRole("button", { name: "Hacer pedido" }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  publicOrders.push((await response.json()).id);
  await expect(page.getByRole("heading", { name: "Pedido recibido" })).toBeVisible();
  await check(page, "comprobante del pedido");
}

// El formulario de un pedido en un negocio que cobra (docs/plan-cobro-pedidos.md,
// 4d), en los tres estilos de la página pública, sin enviarlo
async function chargedOrderForm(page: Page) {
  for (const publicStyle of ["CLASSIC", "SHOWCASE", "COVER"] as const) {
    await chargeOrders(page, { publicStyle });
    await page.goto(`/${DEMO.slug}`);
    const main = page.locator("main");
    await main.getByRole("button", { name: /^Peinado/ }).click();
    await main.getByRole("button", { name: "Seleccionar Cera mate" }).click();
    await page.locator("[data-fixed-bottom]").getByRole("button", { name: "Hacer pedido" }).click();
    await expect(page.getByRole("button", { name: /^Pagar \$[\d.]+ y pedir$/ })).toBeVisible();
    await check(page, `formulario del pedido con abono (${publicStyle})`);
  }
  await page.unroute(`**/api/public/${DEMO.slug}`);
}

// La Agenda en grilla (docs/plan-agenda-grilla.md): se desliza dentro de su
// caja, sin ensanchar la página, y la tarjeta de una reserva (la de prueba) y
// "Nueva reserva" desde una media hora libre caben en la pantalla
async function agendaGrid(page: Page) {
  await page.goto(`/dashboard/agenda?date=${booking.date}`);
  await page.getByRole("button", { name: "Grilla", exact: true }).click();
  const grid = page.getByRole("region", { name: /^Grilla del día/ });
  await expect(grid).toBeVisible();
  await check(page, "Agenda en grilla");
  await checkDialog(
    page,
    grid.getByRole("button", { name: new RegExp(customer) }),
    "Reserva desde la grilla",
  );
  // Tocar una media hora libre abre "Nueva reserva" con esa agenda y esa hora
  await checkDialog(
    page,
    async () => {
      await grid.locator("[data-free]").first().tap();
      const sheet = page.getByRole("dialog", { name: "Nueva reserva" });
      await sheet.getByRole("button", { name: /^Perfilado de barba/ }).click();
      await expect(
        sheet.getByRole("button", { name: /^\d{1,2}:\d{2}/ }).first().or(sheet.getByText("No hay horas disponibles")),
      ).toBeVisible();
    },
    "Nueva reserva desde la grilla",
  );
  // La vista elegida queda en el equipo: de vuelta a la lista
  await page.getByRole("button", { name: "Lista", exact: true }).click();
  await expect(grid).toHaveCount(0);
}

async function agendaDialogs(page: Page) {
  await page.goto(`/dashboard/agenda?date=${booking.date}`);
  const card = page.getByRole("listitem").filter({ hasText: customer });
  await expect(card).toBeVisible();
  await check(page, "Agenda con reservas");
  await checkDialog(page, card.getByRole("button", { name: "Completada" }), "Completar reserva");
  await checkDialog(page, card.getByRole("button", { name: "Cancelar" }), "Cancelar reserva");
}

// "Nueva reserva" (NewBookingSheet) con todo a la vista: un servicio, a quién
// (si hay que elegirlo), las horas y los datos del cliente. Esc la cierra sin
// anotar nada
async function newBookingSheet(page: Page, member?: string) {
  await page.goto(`/dashboard/agenda?date=${booking.date}`);
  await expect(page.getByText(/^Actualizada a las/)).toBeVisible();
  await checkDialog(
    page,
    async () => {
      await page.getByRole("button", { name: "Nueva reserva" }).click();
      const sheet = page.getByRole("dialog", { name: "Nueva reserva" });
      await sheet.getByRole("button", { name: /^Perfilado de barba/ }).click();
      if (member) await sheet.getByRole("button", { name: member, exact: true }).click();
      await expect(slotButtons(page).first().or(sheet.getByText("No hay horas disponibles"))).toBeVisible();
      if (await slotButtons(page).count()) await slotButtons(page).first().click();
    },
    `Nueva reserva${member ? ` (con ${member})` : ""}`,
  );
}

async function hoursDialog(page: Page) {
  await page.goto("/dashboard/hours");
  await checkDialog(page, page.getByLabel("Lunes: apertura"), "Elegir hora");
  // El cierre, con las horas "Del día siguiente" debajo de las 24
  await checkDialog(page, page.getByLabel("Lunes: cierre"), "Elegir cierre");
}

// Entra al panel de una demo (POST /auth/demo) directo en el backend, con su
// propia IP: la demo tiene un límite de 10 entradas por minuto, que ya gasta
// demo.spec.ts desde el navegador. La cookie es de localhost y sirve también
// para el frontend
async function enterDemo(page: Page, kind: string, role: "owner" | "staff", ip: string) {
  const api = await request.newContext({
    baseURL: process.env.E2E_API_URL ?? "http://localhost:3000",
    extraHTTPHeaders: { "X-Forwarded-For": ip },
  });
  const res = await api.post("/auth/demo", { data: { role, kind } });
  expect(res.ok(), `POST /auth/demo ${kind}`).toBe(true);
  await page.context().addCookies((await api.storageState()).cookies);
  await api.dispose();
}

for (const width of WIDTHS) {
  test.describe(`${width} px`, () => {
    test.use({ viewport: { width, height: 740 }, isMobile: true, hasTouch: true });
    // Recorre varias páginas en cada prueba
    test.setTimeout(120_000);

    test("páginas públicas, formulario de reserva y de pedido, enlaces e invitación", async ({ page }, testInfo) => {
      for (const path of PUBLIC_PAGES) {
        await page.goto(path);
        await check(page, path);
      }
      // La portada con la lista de páginas de ejemplo abierta
      await page.goto("/");
      await page.getByRole("button", { name: "Ver una página de ejemplo" }).click();
      await expect(page.getByRole("link", { name: "Canchas", exact: true })).toBeVisible();
      await check(page, "/ con las páginas de ejemplo");
      await bookingForm(page);
      await orderForm(page, `${testInfo.project.name}-${width}`);
      await chargedOrderForm(page);

      await page.goto(`/reserva/${booking.manageToken}`);
      await expect(page.getByRole("heading", { name: "Tu reserva" })).toBeVisible();
      await check(page, "enlace de la reserva");

      await page.goto(`/pedido/${orderToken}`);
      await expect(page.getByRole("heading", { name: "Tu pedido" })).toBeVisible();
      await expect(page.getByRole("list", { name: "Seguimiento del pedido" })).toBeVisible();
      await check(page, "enlace del pedido");

      await page.goto(`/invitacion/${invitee.token}`);
      await expect(page.getByRole("heading", { name: "Únete a Peluquería Demo" })).toBeVisible();
      await check(page, "invitación");
    });

    test("panel del dueño y sus diálogos", async ({ page }) => {
      await loginAsDemo(page);
      for (const path of OWNER_PAGES) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await check(page, path);
      }
      await agendaGrid(page);
      // Ordenar servicios y categorías (flechas con sangría por nivel)
      await page.goto("/dashboard/services");
      await page.getByRole("button", { name: "Ordenar" }).click();
      await expect(page.getByRole("heading", { name: "Ordenar servicios" })).toBeVisible();
      await check(page, "Ordenar servicios");
      // Ordenar productos (la misma pantalla) y el formulario de producto
      // nuevo, con una subcategoría a la vista
      await page.goto("/dashboard/services/products");
      await page.getByRole("button", { name: "Ordenar" }).click();
      await expect(page.getByRole("heading", { name: "Ordenar productos" })).toBeVisible();
      await check(page, "Ordenar productos");
      await page.getByRole("button", { name: "Cancelar" }).click();
      await page.getByRole("button", { name: "Nuevo producto" }).click();
      await page.getByRole("combobox", { name: /^Categoría/ }).fill("Repuestos");
      await expect(page.getByRole("combobox", { name: /^Subcategoría/ })).toBeVisible();
      await check(page, "Nuevo producto");
      await agendaDialogs(page);
      await orderDialog(page);
      await newBookingSheet(page, "Diego");
      await hoursDialog(page);
      await page.goto("/dashboard/settings");
      await checkDialog(page, page.getByRole("button", { name: "Otro color" }), "Otro color");
      await checkDialog(page, () => pickLogo(page), "Ajustar logo");
      // Datos de un cliente: el de la reserva de prueba tiene una por venir,
      // así que el diálogo de borrar solo pide cancelarla antes (no borra nada)
      const customerData = page.getByRole("region", { name: "Datos de un cliente" });
      await customerData.getByLabel("Correo o teléfono del cliente").fill(`e2e-celulares-${run}@ejemplo.cl`);
      await customerData.getByRole("button", { name: "Buscar" }).click();
      await expect(customerData).toContainText(customer);
      await check(page, "Datos de un cliente");
      await checkDialog(
        page,
        customerData.getByRole("button", { name: "Borrar sus datos" }),
        "Borrar los datos de un cliente",
      );

      // Cobros con la cuenta conectada (simulada) y todos sus campos a la vista
      await fakePayments(page, { connected: true });
      await page.goto("/dashboard/settings");
      await page.getByRole("radio", { name: /Abono/ }).check();
      await check(page, "Cobros");
      await page.goto("/dashboard/settings/mercadopago");
      await expect(page.getByText(/No se autorizó/)).toBeVisible();
      await check(page, "vuelta de Mercado Pago");
    });

    test("vuelta de Mercado Pago y reserva, en cada estado del pago", async ({ page }) => {
      await page.goto("/terminos");
      for (const state of PAYMENT_STATES) {
        await fakeBooking(page, state.booking);
        for (const showcase of [false, true]) {
          // /pago la olvida al saber cómo terminó: se guarda cada vez
          await savePaymentReturn(page, { showcase });
          await page.goto("/pago");
          await expect(page.getByRole("heading", { name: state.title })).toBeVisible();
          await check(page, `/pago ${state.name}${showcase ? " (Vitrina)" : ""}`);
        }
        await page.goto(`/reserva/${PAY_TOKEN}`);
        await expect(page.getByText(state.reserva).first()).toBeVisible();
        await check(page, `reserva ${state.name}`);
      }
      // Fuera del plazo para cancelar: el aviso con el teléfono del negocio
      await fakeBooking(page, bookingIn(60, 120));
      await page.goto(`/reserva/${PAY_TOKEN}`);
      await expect(page.getByText(/^Ya no se puede cancelar por el enlace/)).toBeVisible();
      await check(page, "reserva fuera del plazo para cancelar");
    });

    test("vuelta de Mercado Pago y pedido, en cada estado del pago", async ({ page }) => {
      await page.goto("/terminos");
      for (const state of ORDER_PAYMENT_STATES) {
        await fakeOrder(page, state.order);
        await savePaymentReturn(page, { order: true });
        await page.goto("/pago");
        await expect(page.getByRole("heading", { name: state.title })).toBeVisible();
        await check(page, `/pago pedido ${state.name}`);
        await page.goto(`/pedido/${ORDER_PAY_TOKEN}`);
        await expect(page.getByText(state.pedido).first()).toBeVisible();
        await check(page, `pedido ${state.name}`);
      }
    });

    test("panel del profesional", async ({ page }) => {
      await loginAsStaff(page);
      for (const path of STAFF_PAGES) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await check(page, `${path} (profesional)`);
      }
      // Para sí: sin elegir a quién
      await newBookingSheet(page);
    });

    // La franja del panel demo, con el rubro para elegir y "Ver como
    // recepción", en la demo de canchas (la de nombres más largos). Una IP por
    // ancho y navegador
    test("panel de demostración con su franja", async ({ page }, testInfo) => {
      const n = WIDTHS.indexOf(width) * 2 + (testInfo.project.name === "webkit" ? 2 : 1);
      await enterDemo(page, "COURTS", "staff", `198.51.100.${n}`);
      await page.goto("/dashboard/agenda");
      await expect(page.getByLabel("Rubro de la demostración")).toHaveValue("COURTS");
      await expect(page.getByRole("button", { name: "Ver como dueño" })).toBeVisible();
      await check(page, "panel de demostración");
    });

    // Las mismas pestañas que el profesional, con el filtro de la Agenda, el
    // selector de Horario y "Aplica a" en Bloqueos
    test("panel de recepción", async ({ page }) => {
      await loginAsReception(page);
      for (const path of RECEPTION_PAGES) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await check(page, `${path} (recepción)`);
      }
      await newBookingSheet(page, "Camila");
    });
  });
}

test.describe("celular de lado", () => {
  test.use({ viewport: LANDSCAPE, isMobile: true, hasTouch: true });
  test.setTimeout(120_000);

  test("página pública, reserva, pedido y panel", async ({ page }, testInfo) => {
    await page.goto(`/${DEMO.slug}`);
    await check(page, "página pública");
    await bookingForm(page);
    await orderForm(page, `${testInfo.project.name}-landscape`);

    await loginAsDemo(page);
    await agendaGrid(page);
    await agendaDialogs(page);
    await newBookingSheet(page, "Diego");
    await hoursDialog(page);
    await page.goto("/dashboard/settings");
    await checkDialog(page, () => pickLogo(page), "Ajustar logo");
  });
});
