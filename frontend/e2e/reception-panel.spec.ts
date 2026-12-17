import { expect, test, type Page } from "@playwright/test";
import {
  AUTH_FILE,
  loginAsReception,
  newBookingsRadios,
  RECEPTION_AUTH_FILE,
  STAFF,
} from "./helpers";

// El panel de recepción (Rita, RECEPTION, no atiende; docs/plan-recepcion.md):
// la agenda y los bloqueos de todo el negocio, los horarios en solo lectura y
// sin lo que es del dueño (servicios, equipo, datos del negocio)

const tabNames = async (page: Page) =>
  (
    await page
      .getByRole("navigation", { name: "Secciones del panel" })
      .getByRole("link")
      .allTextContents()
  ).map((t) => t.trim());

test("recepción ve Agenda, Pedidos, Horario, Bloqueos y Ajustes; lo del dueño la lleva a la Agenda", async ({
  page,
}) => {
  await loginAsReception(page);
  // Pedidos: maneja los pedidos (permiso `orders`) y la demo local vende
  // productos
  expect(await tabNames(page)).toEqual([
    "Agenda",
    "Pedidos",
    "Horario",
    "Bloqueos",
    "Ajustes",
  ]);
  for (const path of ["/dashboard/team", "/dashboard/services"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/dashboard\/agenda$/);
    await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible();
  }
});

test("recepción ve la agenda de todos y la filtra por profesional", async ({
  page,
  playwright,
}, testInfo) => {
  // Un día con una reserva de Diego, buscado con su propia sesión
  const reception = await playwright.request.newContext({
    baseURL: testInfo.project.use.baseURL,
    storageState: RECEPTION_AUTH_FILE,
  });
  const today = new Date();
  const day = (offset: number) =>
    new Date(today.getTime() + offset * 86_400_000).toLocaleDateString(
      "en-CA",
      { timeZone: "America/Santiago" },
    );
  const all = await (
    await reception.get(`/api/agenda?from=${day(-7)}&to=${day(14)}`)
  ).json();
  await reception.dispose();
  const names = new Set(
    all.map((b: { member: { displayName: string } }) => b.member.displayName),
  );
  // Las de todo el negocio, no solo de uno
  expect(names.has(STAFF.name)).toBe(true);
  expect(names.has("Camila")).toBe(true);
  const diegos = all.find(
    (b: { member: { displayName: string } }) =>
      b.member.displayName === STAFF.name,
  );
  const date = new Date(diegos.startsAt).toLocaleDateString("en-CA", {
    timeZone: "America/Santiago",
  });

  await loginAsReception(page);
  await page.goto(`/dashboard/agenda?date=${date}`);
  const filter = page.getByRole("combobox", { name: "Profesional" });
  await expect(
    filter.getByRole("option", { name: "Todos los profesionales" }),
  ).toBeAttached();
  // Solo quienes atienden: ella no aparece
  await expect(filter.getByRole("option")).toHaveText([
    "Todos los profesionales",
    "Camila",
    "Diego",
  ]);
  await expect(page.getByText(`Con ${STAFF.name}`).first()).toBeVisible();

  await filter.selectOption({ label: "Camila" });
  await expect(page.getByText(`Con ${STAFF.name}`)).toHaveCount(0);
  // Los pagos sin hora son solo de los dueños: ni siquiera los pide
});

test("recepción ve el horario de cada uno, sin poder cambiarlo", async ({
  page,
}) => {
  await loginAsReception(page);
  await page.getByRole("link", { name: "Horario" }).click();
  await expect(
    page.getByRole("heading", { name: "Horario de atención" }),
  ).toBeVisible();
  await expect(page.getByText("Los horarios los define el dueño")).toBeVisible();
  await expect(page.getByText("No atiendes clientes")).toHaveCount(0);

  const who = page.getByRole("combobox", { name: "Profesional" });
  await expect(who.getByRole("option")).toHaveText(["Camila", "Diego"]);
  await who.selectOption({ label: STAFF.name });
  const opens = page.getByLabel("Lunes: apertura");
  await expect(opens).toBeVisible();
  await expect(opens).toBeDisabled();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Guardar horario" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Copiar a/ })).toHaveCount(0);
});

test("recepción bloquea a un profesional y borra bloqueos de otros", async ({
  page,
  playwright,
}, testInfo) => {
  const run = Date.now().toString(36);
  // Un bloqueo de la dueña: recepción también lo puede eliminar
  const owner = await playwright.request.newContext({
    baseURL: testInfo.project.use.baseURL,
    storageState: AUTH_FILE,
  });
  const members = await (await owner.get("/api/members")).json();
  const camila = members.find(
    (m: { displayName: string }) => m.displayName === "Camila",
  );
  const res = await owner.post("/api/time-blocks", {
    data: {
      startDate: "2032-04-10",
      endDate: "2032-04-10",
      allDay: true,
      memberId: camila.id,
      reason: `E2E dueña ${run}`,
    },
  });
  expect(res.status()).toBe(201);
  const ownerBlock = (await res.json()).id;

  try {
    await loginAsReception(page);
    await page.getByRole("link", { name: "Bloqueos" }).click();
    await expect(
      page.getByText("no se ofrecen esas horas en la página del negocio"),
    ).toBeVisible();

    const rows = page.getByRole("listitem");
    const camilas = rows.filter({ hasText: `Camila · E2E dueña ${run}` });
    await expect(camilas).toBeVisible();

    // Bloquea el día de Diego (enfermo): queda con su nombre
    await page.getByLabel("Aplica a").selectOption({ label: STAFF.name });
    await page
      .getByPlaceholder("Vacaciones, feriado, trámite...")
      .fill(`E2E recepción ${run}`);
    await page.locator('input[type="date"]').first().fill("2032-04-11");
    await page.getByRole("button", { name: "Bloquear" }).click();
    const diegos = rows.filter({
      hasText: `${STAFF.name} · E2E recepción ${run}`,
    });
    await expect(diegos).toBeVisible();

    for (const row of [diegos, camilas]) {
      await row.getByRole("button", { name: "Eliminar" }).click();
      await row.getByRole("button", { name: "Sí, eliminar" }).click();
      await expect(row).toHaveCount(0);
    }
  } finally {
    // Si la prueba falló antes de eliminarlo
    await owner.delete(`/api/time-blocks/${ownerBlock}`);
    await owner.dispose();
  }
});

test("en Ajustes recepción elige recibir o no las reservas, sin los datos del negocio", async ({
  page,
}) => {
  await loginAsReception(page);
  await page.getByRole("link", { name: "Ajustes" }).click();
  // No atiende: no tiene reservas propias, así que recibe todas o ninguna
  const receive = page.getByRole("radio", { name: /^Recibir/ });
  const none = page.getByRole("radio", { name: /^No recibir/ });
  await expect(newBookingsRadios(page)).toHaveCount(2);
  await expect(receive).toBeChecked();
  await expect(page.getByLabel("Nombre del negocio")).toHaveCount(0);
  await expect(page.getByText("Cobros")).toHaveCount(0);

  try {
    await none.check();
    await expect(page.getByRole("status")).toHaveCount(0);
    await page.reload();
    await expect(none).toBeChecked();
  } finally {
    await receive.check();
    await expect(page.getByRole("status")).toHaveCount(0);
  }
  await page.reload();
  await expect(receive).toBeChecked();
});
