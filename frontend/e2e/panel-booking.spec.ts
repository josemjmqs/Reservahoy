import {
  expect,
  request,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { closeDb, createAccountToken, deleteBusinessBySlug } from "./db";
import {
  AUTH_FILE,
  DEMO,
  loginAsDemo,
  loginAsReception,
  loginAsStaff,
  slotButtons,
  STAFF,
  workdayFrom,
  zonedTime,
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

test("recepción anota desde una media hora libre de la grilla", async ({
  page,
}) => {
  const date = await freeDay("Camila");
  const [first] = await slotsOf(date, "Camila");
  const time = new Date(first).toLocaleTimeString("es-CL", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "America/Santiago",
  });
  const customer = `Panel Grilla Recepción ${run}`;
  await loginAsReception(page);
  await page.goto(`/dashboard/agenda?date=${date}`);
  await page.getByRole("button", { name: "Grilla", exact: true }).click();
  await page
    .getByRole("button", {
      name: `Nueva reserva, ${time}, Camila`,
      exact: true,
    })
    .click();
  const sheet = sheetOf(page);
  await expect(sheet).toContainText("Profesional: Camila");
  await sheet.getByRole("button", { name: new RegExp(`^${SERVICE}`) }).click();
  await expect(
    sheet.getByRole("button", { name: time, exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await sheet.getByLabel("Nombre").fill(customer);
  const booking = await save(page);
  expect(booking.memberId).toBe(members.Camila);
  expect(new Date(booking.startsAt).getTime()).toBe(new Date(first).getTime());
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

// Desde la grilla (PR 3c): tocar una media hora libre abre la hoja con esa
// cancha, que queda fija, y esa hora, que se elige sola si alcanza para lo
// elegido. Un club propio, creado por la API, para conocer exacto su horario:
// tres canchas de 09:00 a 23:00 (la 1 cierra a almorzar de 13:00 a 14:00),
// "Pádel 1 hora" en todas, "Pádel media hora" solo en la 2, y la 2 arrendada
// a las 20:00
test.describe("desde la grilla", () => {
  test.describe.configure({ mode: "serial" });
  const slug = `grilla-nueva-${run}`;
  const email = `grilla-nueva-${run}@test.local`;
  const date = workdayFrom(18);
  let club: APIRequestContext;
  const courts: Record<string, string> = {};

  test.beforeAll(async () => {
    // IP propia: registrarse tiene un límite de 5 por minuto
    club = await request.newContext({
      baseURL: process.env.E2E_API_URL ?? "http://localhost:3000",
      extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.62" },
    });
    const registered = await club.post("/auth/register", {
      data: {
        name: "Dueña Grilla Nueva",
        email,
        password: "password123",
        businessName: "Club Grilla Nueva",
        slug,
        kind: "COURTS",
      },
    });
    expect(registered.status()).toBe(201);
    const token = await createAccountToken("verify-email", email);
    expect(
      (await club.post("/auth/verify-email", { data: { token } })).ok(),
    ).toBe(true);

    const service = async (name: string, durationMin: number) =>
      (
        await (
          await club.post("/services", {
            data: { name, durationMin, price: 20000 },
          })
        ).json()
      ).id as string;
    const hour = await service("Pádel 1 hora", 60);
    const half = await service("Pádel media hora", 30);
    for (const name of ["Cancha 1", "Cancha 2", "Cancha 3"]) {
      const court = await (
        await club.post("/members", {
          data: {
            displayName: name,
            serviceIds: name === "Cancha 2" ? [hour, half] : [hour],
          },
        })
      ).json();
      courts[name] = court.id;
      const lunch = name === "Cancha 1";
      const hours = await club.put("/working-hours", {
        data: {
          memberId: court.id,
          days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
            weekday,
            opensAt: "09:00",
            closesAt: "23:00",
            breakStartsAt: lunch ? "13:00" : null,
            breakEndsAt: lunch ? "14:00" : null,
          })),
        },
      });
      expect(hours.ok()).toBe(true);
    }
    const booked = await club.post(`/public/${slug}/bookings`, {
      data: {
        serviceIds: [hour],
        memberId: courts["Cancha 2"],
        startsAt: zonedTime(date, "20:00").toISOString(),
        name: "Ana Arriendo",
        email: `ana-${run}@test.local`,
      },
    });
    expect(booked.status()).toBe(201);
  });

  test.afterAll(async () => {
    await club?.dispose();
    await deleteBusinessBySlug(slug);
    await closeDb();
  });

  const openGrid = async (page: Page, query = `?date=${date}`) => {
    await page.context().addCookies((await club.storageState()).cookies);
    await page.goto(`/dashboard/agenda${query}`);
    const grid = page.getByRole("region", {
      name: "Grilla del día por cancha",
    });
    await expect(grid).toBeVisible();
    return grid;
  };
  const free = (page: Page, time: string, court: string) =>
    page.getByRole("button", {
      name: `Nuevo arriendo, ${time}, ${court}`,
      exact: true,
    });
  const sheetSlot = (page: Page, time: string) =>
    sheetOf(page, "Nuevo arriendo").getByRole("button", {
      name: time,
      exact: true,
    });

  test("tocar una hora libre anota ahí, en esa cancha y a esa hora", async ({
    page,
  }) => {
    const grid = await openGrid(page);
    await free(page, "19:00", "Cancha 3").click();
    const sheet = sheetOf(page, "Nuevo arriendo");
    await expect(sheet).toContainText("Cancha: Cancha 3");
    await expect(sheet).toContainText("Elige el arriendo.");
    // La cancha queda fija: solo sus arriendos y sin elegir otra
    await expect(
      sheet.getByRole("button", { name: /^Pádel media hora/ }),
    ).toHaveCount(0);
    await sheet.getByRole("button", { name: /^Pádel 1 hora/ }).click();
    await expect(
      sheet.getByRole("button", { name: "Cancha 1", exact: true }),
    ).toHaveCount(0);
    await expect(sheetSlot(page, "19:00")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await sheet.getByLabel("Nombre").fill("Beto Grilla");
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith("/api/agenda/bookings") &&
        r.request().method() === "POST",
    );
    await sheet.getByRole("button", { name: "Guardar" }).click();
    const booking = await (await response).json();
    expect(booking.memberId).toBe(courts["Cancha 3"]);
    expect(new Date(booking.startsAt).getTime()).toBe(
      zonedTime(date, "19:00").getTime(),
    );

    await expect(sheet).toBeHidden();
    await expect(page.getByRole("status")).toContainText(
      "a las 19:00, en Cancha 3.",
    );
    // Queda en su columna y esa media hora ya no se ofrece
    await expect(
      grid
        .locator(`[data-member="${courts["Cancha 3"]}"]`)
        .getByRole("button", { name: /^19:00 a 20:00, Beto Grilla/ }),
    ).toBeVisible();
    await expect(free(page, "19:00", "Cancha 3")).toHaveCount(0);
    await expect(free(page, "19:30", "Cancha 3")).toHaveCount(0);
  });

  test("si la hora tocada no alcanza para lo elegido, queda sin hora", async ({
    page,
  }) => {
    await openGrid(page);
    // 19:30 en la Cancha 2: una hora choca con el arriendo de las 20:00
    await free(page, "19:30", "Cancha 2").click();
    const sheet = sheetOf(page, "Nuevo arriendo");
    await sheet.getByRole("button", { name: /^Pádel 1 hora/ }).click();
    // Las horas de una hora van 09:00, 10:00…: las más cercanas libres son
    // las 19:00 y, pasado el arriendo de las 20:00, las 21:00
    await expect(sheet).toContainText(
      "No hay hora a las 19:30 para lo elegido. Las más cercanas: 19:00 y 21:00.",
    );
    await expect(sheetSlot(page, "19:30")).toHaveCount(0);
    await expect(sheet.getByRole("button", { name: "Guardar" })).toBeDisabled();

    // Media hora sí alcanza: se elige sola
    await sheet.getByRole("button", { name: /^Pádel 1 hora/ }).click();
    await sheet.getByRole("button", { name: /^Pádel media hora/ }).click();
    await expect(sheetSlot(page, "19:30")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(sheet).not.toContainText("No hay hora a las");

    // Cancelar cierra sin anotar nada
    await sheet.getByRole("button", { name: "Cancelar" }).click();
    await expect(sheet).toBeHidden();
    await expect(free(page, "19:30", "Cancha 2")).toBeVisible();
  });

  test("una media hora que no calza con el arriendo muestra las más cercanas, y cambiar de día la olvida", async ({
    page,
  }) => {
    await openGrid(page);
    // 10:30 en la Cancha 1, libre, pero las horas de una hora van 10:00, 11:00
    await free(page, "10:30", "Cancha 1").click();
    const sheet = sheetOf(page, "Nuevo arriendo");
    await sheet.getByRole("button", { name: /^Pádel 1 hora/ }).click();
    await expect(sheet).toContainText(
      "No hay hora a las 10:30 para lo elegido. Las más cercanas: 10:00 y 11:00.",
    );
    await sheetSlot(page, "11:00").click();
    await expect(sheetSlot(page, "11:00")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(sheet).not.toContainText("No hay hora a las");
    await sheet.getByRole("button", { name: "Cancelar" }).click();

    // En la Cancha 2 las 10:30 sí están con media hora; en otro día ya no se
    // elige sola, aunque esté libre
    await free(page, "10:30", "Cancha 2").click();
    await sheet.getByRole("button", { name: /^Pádel media hora/ }).click();
    await expect(sheetSlot(page, "10:30")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    const other = workdayFrom(25);
    const loaded = page.waitForResponse(
      (r) => r.url().includes("/availability") && r.url().includes(other),
    );
    await sheet.locator('input[type="date"]').fill(other);
    await loaded;
    await expect(sheetSlot(page, "10:30")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(sheet).not.toContainText("No hay hora a las");
    await expect(sheet.getByRole("button", { name: "Guardar" })).toBeDisabled();
    await sheet.getByRole("button", { name: "Cancelar" }).click();
  });

  test("no ofrece lo ocupado, lo cerrado ni lo que ya pasó", async ({
    page,
  }) => {
    const grid = await openGrid(page);
    await expect(free(page, "12:30", "Cancha 1")).toBeVisible();
    // El almuerzo de la Cancha 1 y el arriendo de las 20:00 de la Cancha 2
    for (const [time, court] of [
      ["13:00", "Cancha 1"],
      ["13:30", "Cancha 1"],
      ["20:00", "Cancha 2"],
      ["20:30", "Cancha 2"],
    ])
      await expect(free(page, time, court)).toHaveCount(0);
    await expect(free(page, "14:00", "Cancha 1")).toBeVisible();

    // Un día que ya pasó: nada
    await page.goto(`/dashboard/agenda?date=${workdayFrom(-7)}`);
    await expect(grid).toBeVisible();
    await expect(grid.locator("[data-free]")).toHaveCount(0);
  });

  test("hoy, solo desde la hora actual", async ({ page }) => {
    // El navegador cree que es ese día a las 12:10 (la Agenda abre en hoy)
    await page.clock.install({ time: zonedTime(date, "12:10") });
    await openGrid(page, "");
    await expect(free(page, "12:30", "Cancha 2")).toBeVisible();
    await expect(free(page, "12:00", "Cancha 2")).toHaveCount(0);
    await expect(free(page, "09:00", "Cancha 2")).toHaveCount(0);
  });
});
