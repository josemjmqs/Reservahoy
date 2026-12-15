import {
  expect,
  request,
  test,
  type APIRequestContext,
  type Page,
  type Route,
} from "@playwright/test";
import { closeDb, deleteBusinessBySlug } from "./db";

// La foto de una cancha (kindFeatures.memberPhotos): se sube, se ve y se quita
// en Canchas, y en la página pública las canchas pasan a ser tarjetas con su
// foto. En CI no hay R2 (la subida real responde 503), así que se simula la
// respuesta de la API de fotos, como en service-photo.spec.ts; la subida, el
// rubro y los permisos los cubren las pruebas de integración. Un negocio de
// canchas propio, creado por la API

const run = Date.now().toString(36);
const slug = `fotos-${run}`;

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const photoUrl = (n: number) =>
  `data:image/png;base64,${PNG.toString("base64")}#${n}`;
const file = { name: "cancha.png", mimeType: "image/png", buffer: PNG };

let owner: APIRequestContext;

test.beforeAll(async () => {
  // IP propia: registrarse tiene un límite de 5 por minuto
  owner = await request.newContext({
    baseURL: process.env.E2E_API_URL ?? "http://localhost:3000",
    extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.61" },
  });
  const registered = await owner.post("/auth/register", {
    data: {
      name: "Pedro Fotos",
      email: `fotos-${run}@test.local`,
      password: "password123",
      businessName: "Canchas Fotos",
      slug,
      kind: "COURTS",
    },
  });
  expect(registered.status()).toBe(201);
  for (const displayName of ["Cancha 1", "Cancha 2"]) {
    await owner.post("/members", { data: { displayName } });
  }
  await owner.post("/members", {
    data: { displayName: "Marcela", bookable: false },
  });
});

test.afterAll(async () => {
  await owner?.dispose();
  await deleteBusinessBySlug(slug);
  await closeDb();
});

// Simula R2: guarda la foto de cada cancha y la agrega a GET /members
async function fakePhotos(page: Page) {
  const photos = new Map<string, string>();
  const uploads: { method: string; hasImage: boolean }[] = [];
  let n = 0;
  await page.route("**/api/members/*/image", async (route: Route) => {
    const req = route.request();
    const id = req.url().split("/").at(-2)!;
    uploads.push({
      method: req.method(),
      hasImage: (req.postDataBuffer()?.toString("latin1") ?? "").includes(
        'name="image"',
      ),
    });
    if (req.method() === "POST") photos.set(id, photoUrl(++n));
    else photos.delete(id);
    await route.fulfill({ json: { id, imageUrl: photos.get(id) ?? null } });
  });
  await page.route("**/api/members", async (route: Route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const list = (await res.json()) as { id: string; imageUrl: string | null }[];
    await route.fulfill({
      response: res,
      json: list.map((m) =>
        photos.has(m.id) ? { ...m, imageUrl: photos.get(m.id)! } : m,
      ),
    });
  });
  return uploads;
}

test("el dueño sube, ve y quita la foto de una cancha; una persona con acceso no tiene", async ({
  page,
}) => {
  await page.context().addCookies((await owner.storageState()).cookies);
  const uploads = await fakePhotos(page);
  await page.goto("/dashboard/team");

  const court = page.getByRole("listitem").filter({ hasText: "Cancha 1" });
  await court.getByRole("button", { name: "Editar" }).click();
  const form = page.locator("form").filter({ hasText: "Foto" });
  await expect(form.getByText("Aparece al elegir la cancha")).toBeVisible();
  await expect(form.getByText("Sin foto")).toBeVisible();
  await form.locator('input[type="file"]').setInputFiles(file);
  await expect(form.getByRole("img", { name: "Foto de la cancha" })).toBeVisible();
  expect(uploads).toEqual([{ method: "POST", hasImage: true }]);

  // Se guardó al elegirla: al cerrar el formulario, la miniatura en la lista
  await form.getByRole("button", { name: "Cancelar" }).click();
  await expect(court.locator("img")).toBeVisible();

  await court.getByRole("button", { name: "Editar" }).click();
  await form.getByRole("button", { name: "Quitar" }).click();
  await expect(form.getByText("Sin foto")).toBeVisible();
  expect(uploads.at(-1)).toEqual({ method: "DELETE", hasImage: false });
  await form.getByRole("button", { name: "Cancelar" }).click();
  await expect(court.locator("img")).toHaveCount(0);

  // Marcela tiene acceso y no se reserva: sin foto
  const person = page.getByRole("listitem").filter({ hasText: "Marcela" });
  await person.getByRole("button", { name: "Editar" }).click();
  await expect(page.getByRole("button", { name: "Subir foto" })).toHaveCount(0);
});

// La página pública de canchas del seed, con la foto de dos canchas simulada
// en GET /public/:slug (como la manda el backend en canchas)
async function publicWithPhotos(page: Page, count: number) {
  await page.route("**/api/public/ejemplo-canchas", async (route: Route) => {
    const res = await route.fetch();
    const body = await res.json();
    await route.fulfill({
      response: res,
      json: {
        ...body,
        members: body.members.map((m: object, i: number) => ({
          ...m,
          imageUrl: i < count ? photoUrl(i + 1) : null,
        })),
      },
    });
  });
  await page.goto("/ejemplo-canchas");
  await page
    .getByRole("button", { name: "Seleccionar Futbolito sintético", exact: true })
    .click();
}

test("con fotos, las canchas se eligen en tarjetas con su foto", async ({
  page,
}) => {
  await publicWithPhotos(page, 2);
  const any = page.getByRole("button", { name: "Sin preferencia" });
  await expect(any).toHaveAttribute("aria-pressed", "true");
  // "Sin preferencia" muestra el mosaico con las dos fotos; cada cancha la suya
  await expect(any.locator("img")).toHaveCount(2);
  const first = page.getByRole("button", { name: "Cancha 1 (sintético)" });
  await expect(first.locator("img")).toHaveCount(1);
  // Una sin foto, sin imagen (ni un ícono de imagen rota)
  await expect(
    page.getByRole("button", { name: "Cancha 3 (sintético)" }).locator("img"),
  ).toHaveCount(0);

  // El recuadro de la foto mide lo mismo en todas, con o sin foto (la foto
  // no lo estira)
  const cards = page.getByRole("list").filter({ has: any }).locator("button");
  const boxes = await cards
    .locator("> span:first-child")
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  expect(boxes.length).toBeGreaterThan(2);
  // menos de un píxel: el redondeo de subpíxeles de cada columna
  expect(Math.max(...boxes) - Math.min(...boxes)).toBeLessThan(1);

  await first.click();
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(any).toHaveAttribute("aria-pressed", "false");
});

test("sin fotos, las canchas se eligen con los botones de siempre", async ({
  page,
}) => {
  await publicWithPhotos(page, 0);
  const any = page.getByRole("button", { name: "Sin preferencia" });
  await expect(any).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("button[aria-pressed] img")).toHaveCount(0);
});
