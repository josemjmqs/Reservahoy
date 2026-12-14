import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import {
  AUTH_FILE,
  DEMO,
  loginAsDemo,
  loginAsReception,
  loginAsStaff,
  slotButtons,
  STAFF,
  workdayFrom,
} from "./helpers";

// "Nueva reserva" en la Agenda (docs/plan-reservas-panel.md, PR 3b-2): anotar
// una reserva que llegó por teléfono o WhatsApp, con las mismas horas libres
// que la página pública. El dueño y recepción eligen a quién; el profesional
// reserva para sí. El correo del cliente es opcional. Las reglas de la ruta
// (POST /agenda/bookings) las prueban panel-bookings.int-spec.ts y los specs
// de permisos; aquí, la hoja. Las reservas que se crean se cancelan al final
const run = Date.now().toString(36);
const SERVICE = "Perfilado de barba";
const created: string[] = [];
let owner: APIRequestContext;
let serviceId: string;
let members: Record<string, string>; // nombre → id

test.beforeAll(async ({ playwright }, testInfo) => {
  owner = await playwright.request.newContext({
    baseURL: testInfo.project.use.baseURL,
    storageState: AUTH_FILE,
  });
  const business = await (await owner.get(`/api/public/${DEMO.slug}`)).json();
  serviceId = business.services.find(
    (s: { name: string }) => s.name === SERVICE,
  ).id;
  members = Object.fromEntries(
    business.members.map((m: { id: string; displayName: string }) => [
      m.displayName,
      m.id,
    ]),
  );
});

test.afterAll(async () => {
  // Libera las horas: la base local no se reinicia entre corridas
  for (const id of created)
    await owner.patch(`/api/agenda/${id}/status`, {
      data: { status: "CANCELLED" },
    });
  await owner?.dispose();
});

const slotsOf = async (date: string, member: string): Promise<string[]> =>
  (
    await (
      await owner.get(`/api/public/${DEMO.slug}/availability`, {
        params: { serviceIds: serviceId, date, memberId: members[member] },
      })
    ).json()
  ).slots;

// Un día lejos (cada corrida en otro, al azar: en local quedan las de antes)
// en que `member` tiene al menos dos horas libres
async function freeDay(member: string): Promise<string> {
  const from = 60 + Math.floor(Math.random() * 150);
  for (let days = from; days < from + 30; days++) {
    const date = workdayFrom(days);
    if ((await slotsOf(date, member)).length >= 2) return date;
  }
  throw new Error("debería haber horas libres");
}

const sheetOf = (page: Page, name = "Nueva reserva") =>
  page.getByRole("dialog", { name });

// Abre la hoja y elige el servicio y el día (fuera de las dos semanas de
// botones, con "Otra fecha"); `member`, si hay que elegirlo
async function openSheet(page: Page, date: string, member?: string) {
  await page.getByRole("button", { name: "Nueva reserva" }).click();
  const sheet = sheetOf(page);
  await sheet.getByRole("button", { name: new RegExp(`^${SERVICE}`) }).click();
  if (member)
    await sheet.getByRole("button", { name: member, exact: true }).click();
  const loaded = page.waitForResponse(
    (r) => r.url().includes("/availability") && r.url().includes(date),
  );
  await sheet.locator('input[type="date"]').fill(date);
  await loaded;
  await expect(slotButtons(page).first()).toBeVisible();
  return sheet;
}

// Guarda y devuelve la reserva creada (para cancelarla al final)
async function save(page: Page) {
  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/agenda/bookings") &&
      r.request().method() === "POST",
  );
  await sheetOf(page).getByRole("button", { name: "Guardar" }).click();
  const res = await response;
  expect(res.status()).toBe(201);
  const booking = await res.json();
  created.push(booking.id);
  return booking as { id: string; startsAt: string; memberId: string };
}

const card = (page: Page, customer: string) =>
  page.getByRole("listitem").filter({ hasText: customer });

test("el dueño anota una reserva con correo para un profesional", async ({
  page,
}) => {
  const date = await freeDay("Diego");
  const customer = `Panel Correo ${run}`;
  await loginAsDemo(page);
  const sheet = await openSheet(page, date, "Diego");
  await expect(sheet).toContainText("Elige el día y la hora.");
  await expect(sheet.getByRole("button", { name: "Guardar" })).toBeDisabled();

  const [time] = await slotButtons(page).allTextContents();
  await slotButtons(page).first().click();
  await sheet.getByLabel("Nombre").fill(customer);
  await sheet.getByLabel("Teléfono (opcional)").fill("+56 9 4444 1111");
  await sheet
    .getByLabel(/^Correo \(opcional\)/)
    .fill(`panel-correo-${run}@ejemplo.cl`);
  await sheet.getByLabel("Notas (opcional)").fill("Llamó por teléfono");
  const booking = await save(page);
  expect(booking.memberId).toBe(members.Diego);

  // Se cierra, la Agenda va a ese día y dice cuándo quedó
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("status")).toContainText(
    `Reserva anotada: ${await dayName(page, date)} a las ${time.trim()}, con Diego.`,
  );
  await expect(page.getByLabel("Día", { exact: true })).toHaveValue(date);
  const row = card(page, customer);
  await expect(row).toContainText("Con Diego");
  await expect(row).toContainText(`panel-correo-${run}@ejemplo.cl`);
  await expect(row).toContainText("Nota: Llamó por teléfono");
  await expect(row).toContainText("Confirmada");
});

test("sin correo: queda con su teléfono y se encuentra en Datos de un cliente", async ({
  page,
}) => {
  const date = await freeDay("Camila");
  const customer = `Panel Sin Correo ${run}`;
  const phone = `+56 9 ${String(Date.now()).slice(-8, -4)} ${String(Date.now()).slice(-4)}`;
  await loginAsDemo(page);
  const sheet = await openSheet(page, date, "Camila");
  await slotButtons(page).first().click();
  await sheet.getByLabel("Nombre").fill(customer);
  await sheet.getByLabel("Teléfono (opcional)").fill(phone);
  await save(page);
  await expect(sheet).toBeHidden();

  const row = card(page, customer);
  await expect(row).toContainText(phone);
  await expect(row).not.toContainText("@");

  // El dueño lo encuentra por su teléfono para borrar sus datos (PR 3a)
  await page.goto("/dashboard/settings");
  const section = page.getByRole("region", { name: "Datos de un cliente" });
  await section
    .getByLabel("Correo o teléfono del cliente")
    .fill(phone.replace(/\D/g, ""));
  await section.getByRole("button", { name: "Buscar" }).click();
  await expect(section.getByRole("listitem")).toHaveCount(1);
  await expect(section).toContainText(customer);
  await expect(section).toContainText(`Sin correo · ${phone}`);
  await expect(section).toContainText("1 reserva, 1 por venir");
});

test("el profesional anota para sí, sin elegir a quién", async ({ page }) => {
  const date = await freeDay(STAFF.name);
  const customer = `Panel Profesional ${run}`;
  await loginAsStaff(page);
  const sheet = await openSheet(page, date);
  // Solo él atiende: no se elige profesional
  await expect(sheet.getByText("Profesional", { exact: true })).toHaveCount(0);
  await slotButtons(page).first().click();
  await sheet.getByLabel("Nombre").fill(customer);
  const booking = await save(page);
  expect(booking.memberId).toBe(members[STAFF.name]);
  await expect(card(page, customer)).toBeVisible();
});

test("recepción anota para otro profesional", async ({ page }) => {
  const date = await freeDay("Camila");
  const customer = `Panel Recepción ${run}`;
  await loginAsReception(page);
  const sheet = await openSheet(page, date, "Camila");
  await slotButtons(page).first().click();
  await sheet.getByLabel("Nombre").fill(customer);
  const booking = await save(page);
  expect(booking.memberId).toBe(members.Camila);
  await expect(card(page, customer)).toContainText("Con Camila");
});

test("si la hora se toma mientras se anota, lo dice y la quita de las horas", async ({
  page,
}) => {
  const date = await freeDay("Diego");
  await loginAsDemo(page);
  const sheet = await openSheet(page, date, "Diego");
  const [first] = await slotsOf(date, "Diego");
  const time = (await slotButtons(page).first().textContent())!.trim();
  await slotButtons(page).first().click();
  await sheet.getByLabel("Nombre").fill(`Panel Choque ${run}`);

  // Un cliente la toma en la página pública
  const taken = await owner.post(`/api/public/${DEMO.slug}/bookings`, {
    data: {
      serviceIds: [serviceId],
      memberId: members.Diego,
      startsAt: first,
      name: `Choque Público ${run}`,
      email: `panel-choque-${run}@ejemplo.cl`,
    },
  });
  expect(taken.status()).toBe(201);
  created.push((await taken.json()).id);

  const response = page.waitForResponse(
    (r) =>
      r.url().endsWith("/api/agenda/bookings") &&
      r.request().method() === "POST",
  );
  await sheet.getByRole("button", { name: "Guardar" }).click();
  expect((await response).status()).toBe(409);
  // Sigue abierta, con lo escrito, sin esa hora y sin hora elegida
  await expect(sheet.getByRole("alert")).toHaveText(
    "Esa hora no está disponible",
  );
  await expect(sheet.getByLabel("Nombre")).toHaveValue(`Panel Choque ${run}`);
  await expect(
    sheet.getByRole("button", { name: time, exact: true }),
  ).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Guardar" })).toBeDisabled();

  // Cancelar cierra sin anotar nada
  await sheet.getByRole("button", { name: "Cancelar" }).click();
  await expect(sheet).toBeHidden();
});

// "sábado, 9 de enero", como lo escribe la Agenda (agendaDay)
const dayName = (page: Page, date: string) =>
  page.evaluate(
    (d) =>
      new Date(`${d}T12:00:00`).toLocaleDateString("es-CL", {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "America/Santiago",
      }),
    date,
  );
