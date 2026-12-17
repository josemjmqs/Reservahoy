import { expect, test, type Page } from "@playwright/test";
import {
  AUTH_FILE,
  loginAsDemo,
  loginAsStaff,
  newBookingsRadios,
  pickTime,
  STAFF,
} from "./helpers";

// El panel según el rol: el profesional demo (Diego, STAFF) ve solo lo que
// puede hacer; el dueño sigue viendo todo

const tabNames = async (page: Page) =>
  (await page.getByRole("navigation", { name: "Secciones del panel" }).getByRole("link").allTextContents()).map(
    (t) => t.trim(),
  );

test("el profesional ve solo sus pestañas y las del dueño lo llevan a la Agenda", async ({
  page,
}) => {
  await loginAsStaff(page);
  expect(await tabNames(page)).toEqual([
    "Agenda",
    "Horario",
    "Bloqueos",
    "Ajustes",
  ]);
  await expect(
    page.getByRole("link", { name: "Ver la página del negocio ↗" }),
  ).toBeVisible();

  for (const path of [
    "/dashboard/team",
    "/dashboard/services",
    "/dashboard/services/products",
    // Los pedidos son de dueños y recepción (permiso `orders`)
    "/dashboard/orders",
  ]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/dashboard\/agenda$/);
    await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible();
  }
});

test("el dueño ve todas las pestañas", async ({ page }) => {
  await loginAsDemo(page);
  expect(await tabNames(page)).toEqual([
    "Agenda",
    "Pedidos", // la demo local vende productos
    "Servicios",
    "Equipo",
    "Horario",
    "Bloqueos",
    "Ajustes",
  ]);
  await expect(
    page.getByRole("link", { name: "Ver mi página pública ↗" }),
  ).toBeVisible();
});

test("el profesional ve solo su agenda y su horario, sin poder cambiarlo", async ({
  page,
}) => {
  await loginAsStaff(page);
  // Sin el filtro de profesionales (con el dueño sí aparece: prueba siguiente)
  await expect(page.getByRole("combobox")).toHaveCount(0);

  await page.getByRole("link", { name: "Horario" }).click();
  await expect(
    page.getByRole("heading", { name: `Mi horario · ${STAFF.name}` }),
  ).toBeVisible();
  await expect(page.getByText("Tu horario lo define el dueño")).toBeVisible();
  // Sin casillas para marcar días: las horas se ven pero no se cambian
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  const opens = page.getByLabel("Lunes: apertura");
  await expect(opens).toBeVisible();
  await expect(opens).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Guardar horario" }),
  ).toHaveCount(0);
});

test("el dueño filtra la agenda por profesional y su horario lleva su nombre", async ({
  page,
}) => {
  await loginAsDemo(page);
  await expect(
    page.getByRole("combobox").getByRole("option", {
      name: "Todos los profesionales",
    }),
  ).toBeAttached();

  await page.getByRole("link", { name: "Horario" }).click();
  await expect(
    page.getByRole("heading", { name: "Horario de atención · Camila" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Guardar horario" }),
  ).toBeVisible();
});

test("el profesional bloquea y borra solo lo suyo, y ve los bloqueos del negocio", async ({
  page,
  playwright,
}, testInfo) => {
  const run = Date.now().toString(36);
  // Un bloqueo de todo el negocio, creado por el dueño
  const owner = await playwright.request.newContext({
    baseURL: testInfo.project.use.baseURL,
    storageState: AUTH_FILE,
  });
  const res = await owner.post("/api/time-blocks", {
    data: {
      startDate: "2032-03-10",
      endDate: "2032-03-10",
      allDay: true,
      reason: `E2E negocio ${run}`,
    },
  });
  expect(res.status()).toBe(201);
  const businessBlock = (await res.json()).id;

  try {
    await loginAsStaff(page);
    await page.getByRole("link", { name: "Bloqueos" }).click();
    await expect(page.getByText("no se ofrecen horas contigo")).toBeVisible();
    await expect(page.getByText("Aplica a")).toHaveCount(0);

    const rows = page.getByRole("listitem");
    const shared = rows.filter({ hasText: `Todo el negocio · E2E negocio ${run}` });
    await expect(shared).toBeVisible();
    await expect(shared.getByRole("button", { name: "Eliminar" })).toHaveCount(0);

    // Bloquea unas horas suyas (elegidas en el panel, minutos de 5 en 5):
    // queda con su nombre y lo puede eliminar
    await page.getByPlaceholder("Vacaciones, feriado, trámite...").fill(`E2E propio ${run}`);
    await page.locator('input[type="date"]').first().fill("2032-03-11");
    await page.getByLabel("Día completo").uncheck();
    await pickTime(page, page.getByLabel("Hora de inicio"), "14:15");
    await pickTime(page, page.getByLabel("Hora de término"), "16:35");
    await page.getByRole("button", { name: "Bloquear" }).click();
    const own = rows.filter({ hasText: `${STAFF.name} · E2E propio ${run}` });
    await expect(own).toBeVisible();
    await expect(own).toContainText("14:15 a 16:35");
    await own.getByRole("button", { name: "Eliminar" }).click();
    await own.getByRole("button", { name: "Sí, eliminar" }).click();
    await expect(own).toHaveCount(0);
  } finally {
    await owner.delete(`/api/time-blocks/${businessBlock}`);
    await owner.dispose();
  }
});

test("en Ajustes el profesional ve solo su aviso, sin los datos del negocio", async ({
  page,
}) => {
  await loginAsStaff(page);
  await page.getByRole("link", { name: "Ajustes" }).click();
  // Sus reservas o ninguna: las de todo el negocio son solo para un dueño
  const own = page.getByRole("radio", { name: "Solo las que atiendo yo" });
  const none = page.getByRole("radio", { name: "Ninguna" });
  await expect(own).toBeChecked();
  await expect(newBookingsRadios(page)).toHaveCount(2);
  await expect(page.getByText("Todas las reservas del negocio")).toHaveCount(0);
  await expect(page.getByText("Datos del negocio")).toHaveCount(0);
  await expect(page.getByLabel("Nombre del negocio")).toHaveCount(0);
  // El aviso de servicio listo es un ajuste del negocio: solo el dueño
  await expect(page.getByRole("checkbox")).toHaveCount(0);

  try {
    await none.check();
    await expect(page.getByRole("status")).toHaveCount(0); // terminó de guardar
    await page.reload();
    await expect(none).toBeChecked();
  } finally {
    await own.check();
    await expect(page.getByRole("status")).toHaveCount(0);
  }
});

test("en Ajustes el dueño elige entre todas las reservas, las suyas o ninguna", async ({
  page,
}) => {
  await loginAsDemo(page);
  await page.getByRole("link", { name: "Ajustes" }).click();
  const all = page.getByRole("radio", { name: "Todas las reservas del negocio" });
  const own = page.getByRole("radio", { name: "Solo las que atiendo yo" });
  await expect(newBookingsRadios(page)).toHaveCount(3);
  await expect(all).toBeChecked();

  try {
    await own.check();
    await expect(page.getByRole("status")).toHaveCount(0);
    await page.reload();
    await expect(own).toBeChecked();
  } finally {
    await all.check();
    await expect(page.getByRole("status")).toHaveCount(0);
  }
});
