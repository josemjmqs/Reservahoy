import { expect, test } from "@playwright/test";
import { loginAsDemo, openSlots, workdayFrom } from "./helpers";

// El dueño pone un servicio en una subcategoría de una subcategoría: el panel
// lo lista con su camino completo y la página pública lo muestra dentro de
// las dos, que se abren una dentro de la otra
test("un servicio en subcategorías del panel aparece anidado en la página pública", async ({
  page,
}) => {
  const id = Date.now().toString(36);
  const category = `Sub E2E ${id}`;
  const service = `Servicio E2E ${id}`;
  await loginAsDemo(page);

  await page.goto("/dashboard/services");
  await page.getByRole("button", { name: "Nuevo servicio" }).click();
  const form = page.locator("form");
  await form.getByLabel("Nombre").fill(service);
  await form.getByLabel(/^Categoría/).fill(category);
  // cada subcategoría aparece al escribir la anterior
  const subcategory = form.getByLabel(/^Subcategoría/);
  await expect(subcategory).toHaveCount(1);
  await subcategory.first().fill("Nivel dos");
  await expect(subcategory).toHaveCount(2);
  await expect(
    form.getByText(`dentro de ${category} › Nivel dos`),
  ).toBeVisible();
  await subcategory.nth(1).fill("Nivel tres");
  await form.getByLabel("Tiempo de atención (min)").fill("30");
  await page.getByRole("button", { name: "Agregar" }).click();

  try {
    await expect(
      page.getByRole("heading", {
        name: `${category} › Nivel dos › Nivel tres`,
      }),
    ).toBeVisible();

    // Página pública: la categoría muestra su subcategoría y adentro la otra
    await page.goto("/demo-peluqueria");
    const top = page.getByRole("button", { name: new RegExp(`^${category}`) });
    await expect(top).toContainText("Nivel dos");
    await top.click();
    await page.getByRole("button", { name: /^Nivel dos/ }).click();
    await expect(
      page.getByRole("button", { name: /^Nivel tres/ }),
    ).toContainText(service);

    // y se puede reservar desde ahí
    const slots = await openSlots(page, {
      category: [category, "Nivel dos", "Nivel tres"],
      service,
      date: workdayFrom(12),
    });
    expect(slots.length).toBeGreaterThan(0);
  } finally {
    // Deja el negocio demo sin el servicio de prueba (desactivado no se ve)
    const services: { id: string; name: string }[] = await (
      await page.request.get("/api/services")
    ).json();
    const created = services.find((s) => s.name === service);
    if (created) await page.request.delete(`/api/services/${created.id}`);
  }
});

// El dueño renombra una subcategoría desde su encabezado: cambia en sus
// servicios y en los de adentro, y la categoría de arriba no se toca
test("renombrar una subcategoría cambia el camino de sus servicios", async ({
  page,
}) => {
  const id = Date.now().toString(36);
  const category = `Renombrar E2E ${id}`;
  await loginAsDemo(page);
  const created: string[] = [];
  for (const [name, subcategories] of [
    [`Directo ${id}`, ["Antes"]],
    [`Adentro ${id}`, ["Antes", "Interior"]],
  ] as const) {
    const res = await page.request.post("/api/services", {
      data: { name, durationMin: 30, category, subcategories },
    });
    expect(res.ok()).toBeTruthy();
    created.push((await res.json()).id);
  }

  try {
    await page.goto("/dashboard/services");
    await page
      .getByRole("button", {
        name: `Renombrar ${category} › Antes`,
        exact: true,
      })
      .click();
    const form = page
      .locator("form")
      .filter({ hasText: "Renombrar subcategoría" });
    // cada nivel del camino tiene su campo; la categoría queda igual
    await expect(form.getByLabel("Categoría", { exact: true })).toHaveValue(category);
    await form.getByLabel("Subcategoría").fill("Después");
    await form.getByRole("button", { name: "Guardar" }).click();

    await expect(
      page.getByRole("heading", {
        name: `${category} › Después`,
        exact: false,
      }),
    ).toHaveCount(2); // la subcategoría y la de adentro
    await expect(
      page.getByRole("heading", { name: `${category} › Después › Interior` }),
    ).toBeVisible();
    await expect(page.getByText(`${category} › Antes`)).toHaveCount(0);
  } finally {
    for (const serviceId of created) {
      await page.request.delete(`/api/services/${serviceId}`);
    }
  }
});
