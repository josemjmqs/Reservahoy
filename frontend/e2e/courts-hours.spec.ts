import {
  expect,
  request,
  test,
  type APIRequestContext,
} from "@playwright/test";
import { closeDb, deleteBusinessBySlug } from "./db";
import { newBookingsRadios } from "./helpers";

// Quien no atiende (el dueño de unas canchas) no tiene horario propio: en
// Horario elige de qué cancha es, y "Copiar a todas las canchas" lo pone en
// todas. En la Agenda, el filtro ofrece solo las canchas, y en Ajustes los
// avisos son solo recibir o no. Un negocio de canchas propio, creado por la API

const run = Date.now().toString(36);
const slug = `horario-${run}`;
const email = `horario-${run}@test.local`;

let owner: APIRequestContext;
const courts: Record<string, string> = {};

test.beforeAll(async () => {
  // IP propia: registrarse tiene un límite de 5 por minuto
  owner = await request.newContext({
    baseURL: process.env.E2E_API_URL ?? "http://localhost:3000",
    extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.52" },
  });
  const registered = await owner.post("/auth/register", {
    data: {
      name: "Pedro Horario",
      email,
      password: "password123",
      businessName: "Canchas Horario",
      slug,
      kind: "COURTS",
    },
  });
  expect(registered.status()).toBe(201);
  for (const displayName of ["Cancha 1", "Cancha 2"]) {
    const res = await owner.post("/members", { data: { displayName } });
    courts[displayName] = (await res.json()).id;
  }
});

test.afterAll(async () => {
  await owner?.dispose();
  await deleteBusinessBySlug(slug);
  await closeDb();
});

const weekdaysOf = async (name: string) =>
  (await (await owner.get(`/working-hours?memberId=${courts[name]}`)).json())
    .map((d: { weekday: number }) => d.weekday)
    .sort();

test("el dueño que no atiende elige la cancha en Horario y copia a todas", async ({
  page,
}) => {
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto("/dashboard/hours");
  await expect(
    page.getByRole("heading", { name: "Horario de la cancha" }),
  ).toBeVisible();
  const court = page.getByLabel("Cancha", { exact: true });
  await expect(court.locator("option")).toHaveText(["Cancha 1", "Cancha 2"]);
  await expect(court).toHaveValue(courts["Cancha 1"]);

  // El lunes en la primera cancha
  await page.getByRole("checkbox", { name: "Lunes" }).check();
  await page.getByRole("button", { name: "Guardar horario" }).click();
  await expect(page.getByText("Horario guardado.")).toBeVisible();
  expect(await weekdaysOf("Cancha 1")).toEqual([1]);
  expect(await weekdaysOf("Cancha 2")).toEqual([]);

  // La segunda sigue sin horario; al volver a la primera, aparece el lunes
  await court.selectOption({ label: "Cancha 2" });
  await expect(page.getByRole("checkbox", { name: "Lunes" })).not.toBeChecked();
  await court.selectOption({ label: "Cancha 1" });
  await expect(page.getByRole("checkbox", { name: "Lunes" })).toBeChecked();

  // A todas, con el martes también; pregunta antes
  await page.getByRole("checkbox", { name: "Martes" }).check();
  page.once("dialog", (d) => {
    expect(d.message()).toContain("todas las canchas");
    void d.accept();
  });
  await page
    .getByRole("button", { name: "Copiar a todas las canchas" })
    .click();
  await expect(page.getByText("Horario guardado.")).toBeVisible();
  expect(await weekdaysOf("Cancha 1")).toEqual([1, 2]);
  expect(await weekdaysOf("Cancha 2")).toEqual([1, 2]);
});

test("en la Agenda, el filtro ofrece solo las canchas", async ({ page }) => {
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto("/dashboard/agenda");
  const filter = page.getByLabel("Cancha", { exact: true });
  await expect(filter.locator("option")).toHaveText([
    "Todas las canchas",
    "Cancha 1",
    "Cancha 2",
  ]);
});

test("a 280 px, los dos botones fijos no tapan el domingo", async ({
  page,
}) => {
  await page.setViewportSize({ width: 280, height: 640 });
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto("/dashboard/hours");
  const save = page.getByRole("button", { name: "Guardar horario" });
  await expect(
    page.getByRole("button", { name: "Copiar a todas las canchas" }),
  ).toBeVisible();
  // Espera el horario de la cancha (la lista aparece cuando llega)
  await expect(page.getByRole("checkbox", { name: "Domingo" })).toBeVisible();
  await page.evaluate(() =>
    window.scrollTo(0, document.documentElement.scrollHeight),
  );
  const sunday = await page
    .getByRole("listitem")
    .filter({ hasText: "Domingo" })
    .boundingBox();
  // La barra fija con los botones empieza arriba del "Guardar horario"
  const bar = await save.locator("xpath=../..").boundingBox();
  expect(sunday!.y + sunday!.height).toBeLessThanOrEqual(bar!.y + 1);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

// Ajustes: quien no atiende no tiene reservas propias, así que aunque haya
// varias canchas solo elige recibir los avisos o no
test("en Ajustes, el dueño que no atiende elige solo Recibir o No recibir", async ({
  page,
}) => {
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto("/dashboard/settings");
  const radios = newBookingsRadios(page);
  await expect(radios).toHaveCount(2);
  await expect(page.getByRole("radio", { name: /^Recibir/ })).toBeChecked();
  await expect(
    page.getByRole("radio", { name: /No recibir/ }),
  ).not.toBeChecked();
});
