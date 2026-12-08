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

    // Página pública: el botón de la categoría muestra su subcategoría, que
    // dice qué trae, y adentro la otra
    await page.goto("/demo-peluqueria");
    const top = page.getByRole("button", { name: new RegExp(`^${category}`) });
    await top.click();
    const second = page.getByRole("button", { name: /^Nivel dos/ });
    await expect(second).toContainText("Nivel tres");
    await second.click();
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
