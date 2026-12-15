import { expect, test } from "@playwright/test";

// El precio es un compromiso público: $3.000 al mes con IVA con hasta 3
// agendas y $1.000 por cada agenda más, con 2 semanas de prueba al crear el
// negocio (a los creados hasta el 15 de diciembre de 2026 se les avisa con 30
// días). La portada y los términos deben decir lo mismo, y ninguno dice que
// Reservahoy es gratis ni que recién empieza, ni habla de los negocios creados
// antes del 9 de diciembre de 2026 (el dueño conversa el precio con ellos).
test("la portada dice el precio sin decir que es gratis", async ({ page }) => {
  await page.goto("/#precio");
  const price = page.locator("#precio");
  await expect(price).toContainText(/\$3\.000\s*al mes/);
  await expect(price).toContainText("Con IVA incluido, con hasta 3 agendas");
  await expect(price).toContainText("Cada agenda más suma $1.000 al mes.");
  await expect(price).toContainText("quien solo administra o atiende la recepción no cuenta");
  await expect(price).toContainText("Al crear tu negocio tienes 2 semanas de prueba sin cobro.");
  // El aviso de 30 días es solo para los negocios que ya existían
  await expect(price).not.toContainText("30 días");
  await expect(page.locator("body")).not.toContainText(/gratis/i);
  await expect(page.locator("body")).not.toContainText(/empezando|primeros negocios/i);
  await expect(page.locator("body")).not.toContainText(/9 de diciembre|fundador/i);
  // La presentación ofrece ayuda para dejar la página lista
  await expect(
    page.getByText("Si quieres, te ayudo a configurar tu página."),
  ).toBeVisible();
});

test("los términos dicen el precio sin hablar de fundadores", async ({ page }) => {
  await page.goto("/terminos#precio");
  await expect(page.locator("body")).not.toContainText(/gratis/i);
  await expect(page.locator("body")).not.toContainText(/etapa temprana/i);
  await expect(page.locator("body")).not.toContainText(/9 de diciembre|fundador/i);
  const section = page.locator("#precio ~ p").first();
  await expect(section).toContainText(
    "El precio de Reservahoy es de $3.000 al mes por negocio, con IVA incluido, con hasta 3 agendas, y $1.000 al mes más, con IVA incluido, por cada agenda adicional",
  );
  await expect(section).toContainText(
    "las personas que solo administran el negocio o atienden la recepción no cuentan",
  );
  await expect(section).toContainText(
    "Al crear un negocio tienes 2 semanas de prueba sin cobro; después se cobra el precio mensual.",
  );
  await expect(section).toContainText(
    "A los negocios creados hasta el 15 de diciembre de 2026 no se les cobrará nada hasta que se lo anunciemos por correo con al menos 30 días de anticipación.",
  );
});
