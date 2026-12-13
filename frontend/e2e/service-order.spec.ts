import { expect, test } from "@playwright/test";
import { DEMO, loginAsDemo } from "./helpers";

// El dueño elige el orden de las categorías, las subcategorías y los servicios
// (Servicios › Ordenar) y la página pública lo respeta
test("ordenar categorías y servicios cambia el orden de la página pública", async ({
  page,
}) => {
  await loginAsDemo(page);
  const original = (
    (await (await page.request.get("/api/services")).json()) as { id: string }[]
  ).map((s) => s.id);

  try {
    await page.goto("/dashboard/services");
    await page.getByRole("button", { name: "Ordenar" }).click();
    await expect(
      page.getByRole("heading", { name: "Ordenar servicios" }),
    ).toBeVisible();
    // Mientras se ordena no se crean ni editan servicios
    await expect(
      page.getByRole("button", { name: "Nuevo servicio" }),
    ).toHaveCount(0);

    // Barba sube sobre Pelo; el foco sigue en la flecha para seguir moviendo
    const upBarba = page.getByRole("button", {
      name: "Subir la categoría Barba",
    });
    await upBarba.click();
    await expect(upBarba).toBeFocused();
    // Cortes es la primera: no se puede subir más
    await expect(
      page.getByRole("button", { name: "Subir la categoría Cortes" }),
    ).toBeDisabled();
    // Una subcategoría y un servicio dentro de su categoría
    await page
      .getByRole("button", { name: "Subir la categoría Medio y largo" })
      .click();
    await page.getByRole("button", { name: "Subir Lavado y peinado" }).click();
    await page.getByRole("button", { name: "Guardar orden" }).click();

    // De vuelta en la lista, con el orden nuevo
    await expect(
      page.getByRole("heading", { name: "Servicios" }),
    ).toBeVisible();
    const headers = page.locator("section > h2");
    await expect(headers.nth(0)).toContainText("Cortes");
    await expect(headers.nth(1)).toContainText("Cortes › Medio y largo");
    await expect(headers.nth(2)).toContainText("Cortes › Corto");
    await expect(headers.nth(3)).toContainText("Barba");
    await expect(headers.nth(4)).toContainText("Pelo");

    // La página pública: Cortes, Barba y Pelo, y en Pelo, Lavado antes que Color
    await page.goto(`/${DEMO.slug}`);
    const categories = page.getByRole("button", {
      name: /^(Cortes|Pelo|Barba)/,
    });
    await expect(categories).toHaveText([/^Cortes/, /^Barba/, /^Pelo/]);
    await page.getByRole("button", { name: /^Pelo/ }).click();
    const pelo = page.getByText(/^(Lavado y peinado|Color completo)$/);
    await expect(pelo).toHaveText(["Lavado y peinado", "Color completo"]);
  } finally {
    // El negocio demo queda como estaba
    const res = await page.request.put("/api/services/order", {
      data: { ids: original },
    });
    expect(res.ok()).toBeTruthy();
  }
});

test("cancelar no cambia el orden", async ({ page }) => {
  await loginAsDemo(page);
  const before = await (await page.request.get("/api/services")).json();
  await page.goto("/dashboard/services");
  await page.getByRole("button", { name: "Ordenar" }).click();
  await page.getByRole("button", { name: "Subir la categoría Barba" }).click();
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByRole("button", { name: "Ordenar" })).toBeVisible();
  const after = await (await page.request.get("/api/services")).json();
  expect(after.map((s: { id: string }) => s.id)).toEqual(
    before.map((s: { id: string }) => s.id),
  );
});
