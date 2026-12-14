import {
  expect,
  request,
  test,
  type APIRequestContext,
} from "@playwright/test";
import { closeDb, createAccountToken, deleteBusinessBySlug } from "./db";
import { workdayFrom, zonedTime } from "./helpers";

// La Agenda en grilla (docs/plan-agenda-grilla.md): una columna por
// cancha, cada reserva a su hora, lo cerrado (almuerzo) y los bloqueos en gris
// y sin las canceladas. Un negocio de canchas propio, creado por la API, para
// conocer exacto su horario y sus reservas

const run = Date.now().toString(36);
const slug = `grilla-${run}`;
const email = `grilla-${run}@test.local`;
const date = workdayFrom(20);
// Alto de media hora en la grilla (ROW_PX de AgendaGrid.tsx)
const ROW_PX = 48;

let owner: APIRequestContext;
const courts: Record<string, string> = {};

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  // IP propia: registrarse tiene un límite de 5 por minuto
  owner = await request.newContext({
    baseURL: process.env.E2E_API_URL ?? "http://localhost:3000",
    extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.61" },
  });
  expect(
    (
      await owner.post("/auth/register", {
        data: {
          name: "Dueña Grilla",
          email,
          password: "password123",
          businessName: "Club Grilla",
          slug,
          kind: "COURTS",
        },
      })
    ).status(),
  ).toBe(201);
  const token = await createAccountToken("verify-email", email);
  expect(
    (await owner.post("/auth/verify-email", { data: { token } })).ok(),
  ).toBe(true);

  const service = await (
    await owner.post("/services", {
      data: { name: "Pádel 1 hora", durationMin: 60, price: 20000 },
    })
  ).json();
  // De 09:00 a 23:00; la Cancha 1 cierra a almorzar de 13:00 a 14:00
  for (const name of ["Cancha 1", "Cancha 2", "Cancha 3"]) {
    const court = await (
      await owner.post("/members", {
        data: { displayName: name, serviceIds: [service.id] },
      })
    ).json();
    courts[name] = court.id;
    const lunch = name === "Cancha 1";
    expect(
      (
        await owner.put("/working-hours", {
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
        })
      ).ok(),
    ).toBe(true);
  }
  expect(
    (
      await owner.post("/time-blocks", {
        data: {
          startDate: date,
          endDate: date,
          allDay: false,
          startTime: "15:00",
          endTime: "17:00",
          memberId: courts["Cancha 2"],
          reason: "Mantención",
        },
      })
    ).ok(),
  ).toBe(true);

  const book = async (court: string, hhmm: string, name: string) => {
    const res = await owner.post(`/public/${slug}/bookings`, {
      data: {
        serviceIds: [service.id],
        memberId: courts[court],
        startsAt: zonedTime(date, hhmm).toISOString(),
        name,
        email: `${name.split(" ")[0].toLowerCase()}-${run}@test.local`,
      },
    });
    expect(res.status()).toBe(201);
  };
  await book("Cancha 1", "10:00", "Ana Grilla");
  await book("Cancha 3", "20:00", "Carla Grilla");
  // Una cancelada no ocupa la hora: no va en la grilla
  await book("Cancha 3", "18:00", "Beto Cancelado");
  const agenda = await (
    await owner.get(`/agenda?from=${date}&to=${date}`)
  ).json();
  const { id } = agenda.find(
    (b: { customer: { name: string } }) => b.customer.name === "Beto Cancelado",
  );
  expect(
    (
      await owner.patch(`/agenda/${id}/status`, {
        data: { status: "CANCELLED" },
      })
    ).ok(),
  ).toBe(true);
});

test.afterAll(async () => {
  await owner?.dispose();
  await deleteBusinessBySlug(slug);
  await closeDb();
});

test("la grilla muestra una columna por cancha, las reservas a su hora y lo cerrado en gris", async ({
  page,
}) => {
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto(`/dashboard/agenda?date=${date}`);

  // Con tres canchas o más parte en la grilla, sin haberla elegido
  await expect(
    page.getByRole("button", { name: "Grilla", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const grid = page.getByRole("region", { name: "Grilla del día por cancha" });
  await expect(grid).toBeVisible();
  // En la grilla las columnas reemplazan el filtro
  await expect(page.getByRole("combobox", { name: "Cancha" })).toHaveCount(0);

  // Las canchas, en el orden de Canchas; la dueña no atiende y no es columna
  await expect(grid.getByRole("heading", { level: 3 })).toHaveText([
    "Cancha 1",
    "Cancha 2",
    "Cancha 3",
  ]);

  const column = (name: string) =>
    grid.locator(`[data-member="${courts[name]}"]`);
  const offset = async (name: string, selector: string) => {
    const col = (await column(name).boundingBox())!;
    const box = (await column(name).locator(selector).first().boundingBox())!;
    return { top: box.y - col.y, height: box.height };
  };

  // La grilla parte a las 09:00: la reserva de las 10:00 queda dos medias
  // horas más abajo (1 px de aire arriba y abajo) y dura dos filas
  const ana = column("Cancha 1").locator("[data-booking]");
  await expect(ana).toHaveCount(1);
  await expect(ana).toContainText("10:00");
  await expect(ana).toContainText("Pádel 1 hora");
  await expect(ana).toContainText("Ana Grilla");
  expect(await offset("Cancha 1", "[data-booking]")).toEqual({
    top: 2 * ROW_PX + 1,
    height: 2 * ROW_PX - 2,
  });
  // Las 20:00 son la fila 22
  expect((await offset("Cancha 3", "[data-booking]")).top).toBe(
    22 * ROW_PX + 1,
  );

  // El almuerzo de la Cancha 1 (13:00 a 14:00) en gris
  expect(await offset("Cancha 1", "[data-closed]")).toEqual({
    top: 8 * ROW_PX,
    height: 2 * ROW_PX,
  });
  // Las otras dos atienden todo el día: nada cerrado
  await expect(column("Cancha 2").locator("[data-closed]")).toHaveCount(0);

  // El bloqueo de la Cancha 2 con su motivo, de 15:00 a 17:00
  await expect(column("Cancha 2").locator("[data-block]")).toHaveText(
    "Mantención",
  );
  expect(await offset("Cancha 2", "[data-block]")).toEqual({
    top: 12 * ROW_PX,
    height: 4 * ROW_PX,
  });

  // La cancelada no está; la otra de la Cancha 3 sí
  await expect(column("Cancha 3").locator("[data-booking]")).toHaveCount(1);
  await expect(grid).not.toContainText("Beto Cancelado");
  await expect(grid).toContainText("Carla Grilla");

  // Volver a la lista, con la cancelada; la elección queda en este equipo
  await page.getByRole("button", { name: "Lista", exact: true }).click();
  await expect(grid).toHaveCount(0);
  await expect(page.getByText("Beto Cancelado").first()).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Lista", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Beto Cancelado").first()).toBeVisible();
  await expect(grid).toHaveCount(0);
});

test("hoy, una línea marca la hora y la grilla parte mostrándola", async ({
  page,
}) => {
  // El navegador cree que es ese día a las 15:10 (la Agenda abre en hoy)
  await page.clock.install({ time: zonedTime(date, "15:10") });
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto("/dashboard/agenda");
  const grid = page.getByRole("region", { name: "Grilla del día por cancha" });
  await expect(grid).toBeVisible();

  // Una línea por cancha, a 6 h 10 min de las 09:00, y la hora en la columna
  // de las horas
  const lines = grid.locator("[data-now]");
  await expect(lines).toHaveCount(3);
  const col = (await grid.locator("[data-member]").first().boundingBox())!;
  const line = (await lines.first().boundingBox())!;
  const expected = (370 / 30) * ROW_PX;
  expect(Math.abs(line.y + line.height / 2 - col.y - expected)).toBeLessThan(1);
  await expect(grid.locator("[data-now-label]")).toHaveText("15:10");

  // Bajó sola hasta la hora: la línea se ve sin desplazar
  expect(await grid.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(lines.first()).toBeInViewport();

  // Otro día no hay línea. No workdayFrom(21): salta los domingos, así que
  // cuando el día 20 es domingo los dos caen en el mismo lunes
  const otherDay = workdayFrom(22);
  expect(otherDay).not.toBe(date);
  await page.goto(`/dashboard/agenda?date=${otherDay}`);
  await expect(grid).toBeVisible();
  await expect(grid.locator("[data-now]")).toHaveCount(0);
});

test("con menos de tres agendas la Agenda parte en la lista", async ({
  page,
}) => {
  // La Cancha 3 desactivada por un rato: quedan dos agendas
  const patch = (active: boolean) =>
    owner.patch(`/members/${courts["Cancha 3"]}`, { data: { active } });
  expect((await patch(false)).ok()).toBe(true);
  try {
    await page.context().addCookies((await owner.storageState()).cookies);
    await page.goto(`/dashboard/agenda?date=${date}`);
    await expect(
      page.getByRole("button", { name: "Lista", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Ana Grilla").first()).toBeVisible();
    await expect(
      page.getByRole("region", { name: /^Grilla del día/ }),
    ).toHaveCount(0);
  } finally {
    expect((await patch(true)).ok()).toBe(true);
  }
});

test("desde la grilla se abre la tarjeta de una reserva y se marca Jugada o se cancela", async ({
  page,
}) => {
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto(`/dashboard/agenda?date=${date}`);
  await page.getByRole("button", { name: "Grilla", exact: true }).click();
  const grid = page.getByRole("region", { name: "Grilla del día por cancha" });
  const block = (name: string) =>
    grid.getByRole("button", { name: new RegExp(name) });

  // Tocar la reserva abre su tarjeta, la misma de la lista, con sus botones
  await block("Ana Grilla").click();
  let sheet = page.getByRole("dialog", { name: "Reserva de Ana Grilla" });
  await expect(sheet).toContainText("10:00");
  await expect(sheet).toContainText("Pádel 1 hora");
  await expect(sheet).toContainText("Con Cancha 1");
  // En canchas "Jugada" la marca directo (sin el diálogo de las fotos): la
  // tarjeta se queda abierta y muestra cómo quedó
  await sheet.getByRole("button", { name: "Jugada" }).click();
  await expect(sheet.getByRole("button", { name: "Jugada" })).toHaveCount(0);
  await expect(sheet).toContainText("Jugada");
  await sheet.getByRole("button", { name: "Cerrar" }).click();
  await expect(sheet).toHaveCount(0);
  // En la grilla, atenuada
  await expect(block("Ana Grilla")).toHaveAttribute("data-status", "COMPLETED");

  // Cancelar pide confirmación encima de la tarjeta; al cancelarla sale de la
  // grilla y la tarjeta se cierra sola
  await block("Carla Grilla").click();
  sheet = page.getByRole("dialog", { name: "Reserva de Carla Grilla" });
  await sheet.getByRole("button", { name: "Cancelar" }).click();
  const confirm = page.getByRole("dialog", { name: "¿Cancelar esta reserva?" });
  await confirm.getByRole("button", { name: "Sí, cancelar" }).click();
  await expect(confirm).toHaveCount(0);
  await expect(sheet).toHaveCount(0);
  await expect(block("Carla Grilla")).toHaveCount(0);

  // Esc también la cierra
  await block("Ana Grilla").click();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("en un computador la grilla usa el ancho de la pantalla para ver todas las canchas", async ({
  page,
}) => {
  // Seis canchas no caben en la columna del panel (48rem): la grilla se
  // ensancha hasta lo que necesitan, sin pasar de la pantalla
  for (const name of ["Cancha 4", "Cancha 5", "Cancha 6"]) {
    expect(
      (await owner.post("/members", { data: { displayName: name } })).ok(),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto(`/dashboard/agenda?date=${date}`);
  await page.getByRole("button", { name: "Grilla", exact: true }).click();
  const grid = page.getByRole("region", { name: "Grilla del día por cancha" });
  await expect(grid.getByRole("heading", { level: 3 })).toHaveCount(6);
  const main = (await page.getByRole("main").boundingBox())!;
  const box = (await grid.boundingBox())!;
  expect(box.width).toBeGreaterThan(main.width);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(1440);
  // Sin deslizar de lado
  expect(
    await grid.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(0);
});

test.describe("en un teléfono", () => {
  test.use({
    viewport: { width: 360, height: 740 },
    isMobile: true,
    hasTouch: true,
  });

  test("la columna de horas y los nombres quedan fijos y cada cancha encaja junto a las horas", async ({
    page,
  }) => {
    await page.context().addCookies((await owner.storageState()).cookies);
    await page.goto(`/dashboard/agenda?date=${date}`);
    await page.getByRole("button", { name: "Grilla", exact: true }).click();
    const grid = page.getByRole("region", {
      name: "Grilla del día por cancha",
    });
    await expect(grid.locator("[data-booking]").first()).toBeVisible();
    const box = (await grid.boundingBox())!;
    const hours = grid.getByText("10:00", { exact: true }).first();

    // Se desliza de lado y hacia abajo dentro de su caja
    await grid.evaluate((el) => el.scrollTo({ left: 150, top: 300 }));
    // Al soltar, una cancha encaja justo después de la columna de horas
    // (con las 6 canchas de la prueba anterior hay de sobra para deslizar)
    // (3,5rem = 56 px; 1 px de borde)
    await expect
      .poll(async () => {
        const xs = await grid
          .locator("[data-member]")
          .evaluateAll((cols) => cols.map((c) => c.getBoundingClientRect().x));
        return xs.some((x) => Math.abs(x - (box.x + 1 + 56)) < 1);
      })
      .toBe(true);
    // Las horas siguen a la izquierda y los nombres arriba
    expect(Math.round((await hours.boundingBox())!.x)).toBeLessThan(box.x + 56);
    const names = grid.getByRole("heading", { level: 3 });
    for (const y of await names.evaluateAll((hs) =>
      hs.map((h) => h.getBoundingClientRect().y),
    )) {
      expect(Math.abs(y - (box.y + 1))).toBeLessThan(1);
    }
    // La página no se ensancha
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(360);
  });
});

test("un día sin horario ni reservas lo dice", async ({ page }) => {
  // Sin horario en ninguna cancha (corre después de la anterior: es serial)
  // y un día sin reservas. Todas las del negocio, no solo las de `courts`:
  // las que agregó la prueba anterior copiaron el horario de la Cancha 1
  // (kindFeatures.copyHoursToNew)
  const members: { id: string; bookable: boolean }[] = await (
    await owner.get("/members")
  ).json();
  for (const { id } of members.filter((m) => m.bookable)) {
    expect(
      (
        await owner.put("/working-hours", { data: { memberId: id, days: [] } })
      ).ok(),
    ).toBe(true);
  }
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto(`/dashboard/agenda?date=${workdayFrom(30)}`);
  await page.getByRole("button", { name: "Grilla", exact: true }).click();
  await expect(
    page.getByText("Este día no hay horario ni reservas."),
  ).toBeVisible();
});
