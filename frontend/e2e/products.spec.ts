import { expect, test, type Page, type Route } from "@playwright/test";
import { closeDb, deleteProduct } from "./db";
import { loginAsDemo } from "./helpers";

// Productos en el panel (docs/plan-productos.md, PR 1b): van dentro de la
// pestaña Servicios, con su propia dirección. La foto se simula como en
// service-photo.spec.ts (en CI no hay R2); las reglas y los permisos los
// cubren las pruebas de integración del backend y api-isolation.spec.ts

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const photoUrl = `data:image/png;base64,${PNG.toString("base64")}#producto`;

// Simula R2 para las fotos de productos y anota lo que se envía al editar
async function fakeProductApi(page: Page) {
  const photos = new Map<string, string>();
  const uploads: string[] = []; // ids de los productos con foto subida
  const patches: Record<string, unknown>[] = [];
  const created: string[] = []; // ids creados, para borrarlos al final
  await page.route("**/api/products/*/image", async (route: Route) => {
    const id = route.request().url().split("/").at(-2)!;
    uploads.push(id);
    photos.set(id, photoUrl);
    await route.fulfill({ json: { id, imageUrl: photoUrl } });
  });
  await page.route("**/api/products", async (route: Route) => {
    const res = await route.fetch();
    const body = await res.json();
    if (route.request().method() === "POST") {
      created.push(body.id);
      return route.fulfill({ response: res, json: body });
    }
    await route.fulfill({
      response: res,
      json: (body as { id: string; imageUrl: string | null }[]).map((p) =>
        photos.has(p.id) ? { ...p, imageUrl: photos.get(p.id)! } : p,
      ),
    });
  });
  await page.route("**/api/products/*", async (route: Route) => {
    if (route.request().method() === "PATCH") {
      patches.push(route.request().postDataJSON());
    }
    await route.fallback();
  });
  return { uploads, patches, created };
}

const validation = (page: Page, label: RegExp) =>
  page
    .getByRole("textbox", { name: label })
    .evaluate((el: HTMLInputElement) => el.validationMessage);

test.afterAll(async () => {
  await closeDb();
});

test("Productos va dentro de Servicios y muestra el catálogo del seed por categoría", async ({
  page,
}) => {
  await loginAsDemo(page);
  await page.goto("/dashboard/services");
  const sw = page.getByRole("navigation", { name: "Servicios o productos" });
  await expect(sw.getByRole("link", { name: "Servicios" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await sw.getByRole("link", { name: "Productos" }).click();
  await expect(page).toHaveURL(/\/dashboard\/services\/products$/);
  await expect(page.getByRole("heading", { name: "Productos", level: 1 })).toBeVisible();
  await expect(sw.getByRole("link", { name: "Productos" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  // La pestaña de arriba sigue en Servicios
  await expect(
    page.getByRole("link", { name: "Servicios", exact: true }).first(),
  ).toHaveAttribute("aria-current", "page");
  // Avisa que todavía no se ven en la página pública
  await expect(page.getByText("Por ahora no aparecen en tu página")).toBeVisible();

  // Del seed: agrupados con su camino y cuántos trae cada grupo
  const pelo = page.locator("section").filter({
    has: page.getByRole("heading", { name: /Cuidado ›\s*Pelo/ }),
  });
  await expect(pelo.getByRole("heading")).toContainText("2 productos");
  await expect(pelo.getByRole("listitem").first()).toContainText(
    "Shampoo sin sulfatos",
  );
  await expect(pelo.getByRole("listitem").first()).toContainText("$12.990");

  // Y se vuelve a Servicios
  await sw.getByRole("link", { name: "Servicios" }).click();
  await expect(page).toHaveURL(/\/dashboard\/services$/);
  await expect(page.getByRole("heading", { name: "Servicios", level: 1 })).toBeVisible();
});

test("crear, editar, desactivar y activar un producto", async ({ page }) => {
  const run = Date.now().toString(36);
  const name = `Filtro E2E ${run}`;
  const category = `Repuestos ${run}`;
  const api = await fakeProductApi(page);
  await loginAsDemo(page);
  await page.goto("/dashboard/services/products");

  try {
    await page.getByRole("button", { name: "Nuevo producto" }).click();
    const form = page.locator("form").filter({ hasText: "Nuevo producto" });
    await form.getByRole("textbox", { name: /^Nombre/ }).fill(name);

    // El precio es obligatorio y mayor que $0: sin él no se envía
    await form.getByRole("button", { name: "Agregar" }).click();
    expect(await validation(page, /Precio/)).not.toBe("");
    const price = form.getByRole("textbox", { name: /Precio/ });
    await price.fill("0");
    expect(await validation(page, /Precio/)).toBe(
      "El precio debe ser mayor que $0",
    );
    // Hasta $99.999.999 (8 dígitos): lo que pasa de ahí no se escribe
    await price.fill("123456789");
    await expect(price).toHaveValue("$0");
    await price.fill("15990");
    await expect(price).toHaveValue("$15.990");

    await form.getByRole("combobox", { name: /^Categoría/ }).fill(category);
    await form.getByRole("combobox", { name: /^Subcategoría/ }).fill("Filtros");
    await form.locator('input[type="file"]').setInputFiles({
      name: "foto.png",
      mimeType: "image/png",
      buffer: PNG,
    });
    await expect(form.getByRole("img", { name: "Foto del producto" })).toBeVisible();
    await form.getByRole("button", { name: "Agregar" }).click();

    const group = page.locator("section").filter({
      has: page.getByRole("heading", { name: new RegExp(`${category} ›\\s*Filtros`) }),
    });
    const row = group.getByRole("listitem").filter({ hasText: name });
    await expect(row).toContainText("$15.990");
    await expect(row.locator("img")).toHaveAttribute("src", photoUrl);
    expect(api.uploads).toEqual(api.created);

    // Editar: se manda solo lo que cambió
    await row.getByRole("button", { name: "Editar" }).click();
    const editing = page.getByRole("form", { name: `Editar ${name}` });
    await editing.getByRole("textbox", { name: /Precio/ }).fill("16990");
    await editing.getByRole("button", { name: "Guardar" }).click();
    await expect(editing).toHaveCount(0);
    const edited = page.getByRole("listitem").filter({ hasText: name });
    await expect(edited).toContainText("$16.990");
    expect(api.patches).toEqual([{ price: 16990 }]);

    // Guardar sin cambios no llama a la API
    await edited.getByRole("button", { name: "Editar" }).click();
    await page
      .getByRole("form", { name: `Editar ${name}` })
      .getByRole("button", { name: "Guardar" })
      .click();
    await expect(page.getByRole("form", { name: `Editar ${name}` })).toHaveCount(0);
    expect(api.patches).toHaveLength(1);

    // Cancelar no guarda
    await edited.getByRole("button", { name: "Editar" }).click();
    const cancelled = page.getByRole("form", { name: `Editar ${name}` });
    await cancelled.getByRole("textbox", { name: /^Nombre/ }).fill("No se guarda");
    await cancelled.getByRole("button", { name: "Cancelar" }).click();
    await expect(edited).toContainText(name);
    expect(api.patches).toHaveLength(1);

    // Desactivar y activar (no se borra)
    await edited.getByRole("button", { name: "Desactivar" }).click();
    await expect(edited).toContainText("Desactivado");
    await page.reload();
    const reloaded = page.getByRole("listitem").filter({ hasText: name });
    await expect(reloaded).toContainText("Desactivado");
    await reloaded.getByRole("button", { name: "Activar" }).click();
    await expect(reloaded).not.toContainText("Desactivado");
    expect(api.patches.slice(1)).toEqual([{ active: false }, { active: true }]);
  } finally {
    // El negocio demo queda como estaba
    for (const id of api.created) await deleteProduct(id);
  }
});
