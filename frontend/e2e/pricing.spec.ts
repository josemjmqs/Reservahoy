import { expect, test } from "@playwright/test";

// El precio es un compromiso público: hoy es gratis, después $3.000 al mes con
// IVA, y los negocios creados hasta FOUNDERS_UNTIL son fundadores (nunca pagan
// por lo que exista al empezar el cobro). La portada y los términos deben decir
// lo mismo.
test("la portada dice que hoy es gratis y lo que costará", async ({ page }) => {
  await page.goto("/#precio");
  const price = page.locator("#precio");
  await expect(price.getByText("Gratis por ahora")).toBeVisible();
  await expect(price).toContainText("Más adelante costará $3.000 al mes con IVA incluido");
  await expect(price).toContainText("Los negocios creados hasta el 9 de diciembre de 2026");
  await expect(price).not.toContainText("Gratis para siempre");
  // La etiqueta de arriba también ofrece ayuda para dejar la página lista
  await expect(page.getByText("Hoy es gratis", { exact: true })).toBeVisible();
  await expect(page.getByText("Te ayudo a configurarla", { exact: true })).toBeVisible();
});

test("los términos dicen el precio futuro y quiénes son fundadores", async ({ page }) => {
  await page.goto("/terminos#precio");
  const section = page.locator("#precio ~ p").first();
  await expect(section).toContainText("$3.000 al mes por negocio, con IVA incluido");
  await expect(section).toContainText("30 días de anticipación");
  await expect(page.locator("#precio ~ p").nth(1)).toContainText(
    "hasta el 9 de diciembre de 2026, inclusive, son negocios fundadores",
  );
});
