import { expect, test, type Page, type Route } from "@playwright/test";
import { loginAsDemo } from "./helpers";

// La foto de un servicio se sube, se cambia y se quita desde Servicios. En CI
// no hay R2 (la subida real responde 503), así que se simula la respuesta de
// la API de fotos y que la lista de servicios la traiga; la subida, el tipo
// por los bytes y los permisos los cubren las pruebas de integración

// PNG de 1x1 válido: el navegador lo reduce antes de subirlo
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const photoUrl = (n: number) =>
  `data:image/png;base64,${PNG.toString("base64")}#${n}`;
const file = { name: "foto.png", mimeType: "image/png", buffer: PNG };

type Upload = { method: string; serviceId: string; hasImage: boolean };

// Simula R2: guarda la foto de cada servicio y la agrega a GET /services.
// `fail` hace que la próxima subida responda 503 como sin R2
async function fakePhotos(page: Page) {
  const photos = new Map<string, string>();
  const uploads: Upload[] = [];
  const state = { fail: false, n: 0 };
  await page.route("**/api/services/*/image", async (route: Route) => {
    const req = route.request();
    const serviceId = req.url().split("/").at(-2)!;
    uploads.push({
      method: req.method(),
      serviceId,
      hasImage: (req.postDataBuffer()?.toString("latin1") ?? "").includes(
        'name="image"',
      ),
    });
    if (state.fail) {
      state.fail = false;
      return route.fulfill({
        status: 503,
        json: { message: "No se pudo guardar la foto" },
      });
    }
    if (req.method() === "POST") photos.set(serviceId, photoUrl(++state.n));
    else photos.delete(serviceId);
    await route.fulfill({
      json: { id: serviceId, imageUrl: photos.get(serviceId) ?? null },
    });
  });
  await page.route("**/api/services", async (route: Route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const res = await route.fetch();
    const list = (await res.json()) as { id: string; imageUrl: string | null }[];
    await route.fulfill({
      response: res,
      json: list.map((s) =>
        photos.has(s.id) ? { ...s, imageUrl: photos.get(s.id)! } : s,
      ),
    });
  });
  return { uploads, state, photos };
}

// Crea un servicio de prueba desde el formulario (con foto si se pasa)
async function addService(page: Page, name: string, withPhoto = false) {
  await page.getByRole("button", { name: "Nuevo servicio" }).click();
  const form = page.locator("form").filter({ hasText: "Nuevo servicio" });
  await form.getByRole("textbox", { name: /^Nombre/ }).fill(name);
  await form.getByRole("spinbutton", { name: /Tiempo de atención/ }).fill("30");
  if (withPhoto) {
    await form.locator('input[type="file"]').setInputFiles(file);
    // La vista previa aparece antes de crear el servicio
    await expect(form.getByRole("img", { name: "Foto del servicio" })).toBeVisible();
    await expect(form.getByRole("button", { name: "Cambiar foto" })).toBeVisible();
  }
  await form.getByRole("button", { name: "Agregar" }).click();
  return page.getByRole("listitem").filter({ hasText: name });
}

// El negocio demo queda como estaba: el servicio de prueba se desactiva
async function deactivate(page: Page, name: string) {
  await page.reload();
  const row = page.getByRole("listitem").filter({ hasText: name });
  await row.getByRole("button", { name: "Desactivar" }).click();
  await expect(row).toContainText("Desactivado");
}

test("la foto de un servicio se sube, se cambia y se quita al editarlo", async ({
  page,
}) => {
  const name = `Foto E2E ${Date.now().toString(36)}`;
  const { uploads, state } = await fakePhotos(page);
  await loginAsDemo(page);
  await page.goto("/dashboard/services");
  const row = await addService(page, name);
  await expect(row.locator("img")).toHaveCount(0);

  try {
    await row.getByRole("button", { name: "Editar" }).click();
    const editing = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: "Guardar" }) });
    const preview = editing.getByRole("img", { name: "Foto del servicio" });
    const input = editing.locator('input[type="file"]');
    await expect(editing.getByText("Sin foto")).toBeVisible();

    // Subir: se envía al elegirla, sin esperar a "Guardar"
    await input.setInputFiles(file);
    await expect(preview).toHaveAttribute("src", photoUrl(1));
    // Cambiar
    await editing.getByRole("button", { name: "Cambiar foto" }).click();
    await input.setInputFiles(file);
    await expect(preview).toHaveAttribute("src", photoUrl(2));

    // Si falla, lo dice y deja la foto que había
    state.fail = true;
    await input.setInputFiles(file);
    await expect(page.getByText("No se pudo guardar la foto")).toBeVisible();
    await expect(preview).toHaveAttribute("src", photoUrl(2));

    // Quitar
    await editing.getByRole("button", { name: "Quitar" }).click();
    await expect(editing.getByText("Sin foto")).toBeVisible();

    const serviceId = uploads[0].serviceId;
    expect(uploads.map((u) => u.method)).toEqual(["POST", "POST", "POST", "DELETE"]);
    expect(uploads.every((u) => u.serviceId === serviceId)).toBe(true);
    expect(uploads.slice(0, 3).every((u) => u.hasImage)).toBe(true);
  } finally {
    await deactivate(page, name);
  }
});

test("un servicio nuevo se crea con su foto, y si la foto falla se crea igual y lo avisa", async ({
  page,
}) => {
  const run = Date.now().toString(36);
  const withPhoto = `Con foto E2E ${run}`;
  const failed = `Foto fallida E2E ${run}`;
  const { uploads, state } = await fakePhotos(page);
  await loginAsDemo(page);
  await page.goto("/dashboard/services");

  try {
    // La foto se sube después de crear el servicio, con su id
    const row = await addService(page, withPhoto, true);
    await expect(row.locator("img")).toHaveAttribute("src", photoUrl(1));
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatchObject({ method: "POST", hasImage: true });

    state.fail = true;
    const failedRow = await addService(page, failed, true);
    await expect(
      page.getByText(
        "El servicio se creó, pero la foto no se pudo subir: No se pudo guardar la foto",
      ),
    ).toBeVisible();
    await expect(failedRow).toBeVisible();
    await expect(failedRow.locator("img")).toHaveCount(0);
    expect(uploads).toHaveLength(2);
    expect(uploads[1].serviceId).not.toBe(uploads[0].serviceId);
  } finally {
    for (const name of [withPhoto, failed]) {
      const exists = await page
        .getByRole("listitem")
        .filter({ hasText: name })
        .count();
      if (exists) await deactivate(page, name);
    }
  }
});
