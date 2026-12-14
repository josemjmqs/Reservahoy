import { expect, test } from "@playwright/test";

// El precio es un compromiso público: $3.000 al mes con IVA con hasta 3
// agendas y $1.000 por cada agenda más (no se cobra hasta avisar por correo con
// 30 días), y los negocios creados hasta FOUNDERS_UNTIL son fundadores (nunca
// pagan por lo que exista al empezar el cobro). La portada y los términos deben
// decir lo mismo, y ninguno dice que Reservahoy es gratis ni que recién empieza.
test("la portada dice el precio sin decir que es gratis", async ({ page }) => {
  await page.goto("/#precio");
  const price = page.locator("#precio");
  await expect(price).toContainText(/\$3\.000\s*al mes/);
  await expect(price).toContainText("Con IVA incluido, con hasta 3 agendas");
  await expect(price).toContainText("Cada agenda más suma $1.000 al mes.");
  await expect(price).toContainText("quien solo administra o atiende la recepción no cuenta");
  await expect(price).toContainText("Los negocios creados hasta el 9 de diciembre de 2026");
  await expect(price).toContainText("nunca pagarán por lo que Reservahoy tenga");
  await expect(price).toContainText("30 días de anticipación");
  await expect(page.locator("body")).not.toContainText(/gratis/i);
  await expect(page.locator("body")).not.toContainText(/empezando|primeros negocios/i);
  // La presentación ofrece ayuda para dejar la página lista
  await expect(
    page.getByText("Si quieres, te ayudo a configurar tu página."),
  ).toBeVisible();
});

test("los términos dicen el precio futuro y quiénes son fundadores", async ({ page }) => {
  await page.goto("/terminos#precio");
  await expect(page.locator("body")).not.toContainText(/gratis/i);
  await expect(page.locator("body")).not.toContainText(/etapa temprana/i);
  const section = page.locator("#precio ~ p").first();
  await expect(section).toContainText(
    "El precio de Reservahoy es de $3.000 al mes por negocio, con IVA incluido, con hasta 3 agendas, y $1.000 al mes más, con IVA incluido, por cada agenda adicional",
  );
  await expect(section).toContainText(
    "las personas que solo administran el negocio o atienden la recepción no cuentan",
  );
  await expect(section).toContainText("30 días de anticipación");
  await expect(page.locator("#precio ~ p").nth(1)).toContainText(
    "hasta el 9 de diciembre de 2026, inclusive, son negocios fundadores",
  );
  await expect(page.locator("#precio ~ p").nth(1)).toContainText(
    "tengan las agendas que tengan",
  );
});
