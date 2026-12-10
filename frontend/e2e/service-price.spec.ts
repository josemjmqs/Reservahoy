import { expect, test } from "@playwright/test";
import { loginAsDemo } from "./helpers";

// El precio de un servicio se escribe con formato de pesos ("$15.000")
// mientras se teclea (PriceInput), pero se guarda solo el número
test("el precio se escribe con formato de pesos, se guarda y se puede quitar", async ({
  page,
}) => {
  const name = `Precio E2E ${Date.now().toString(36)}`;
  await loginAsDemo(page);
  await page.goto("/dashboard/services");
  await page.getByRole("button", { name: "Nuevo servicio" }).click();

  const form = page.locator("form").filter({ hasText: "Nuevo servicio" });
  await form.getByRole("textbox", { name: /^Nombre/ }).fill(name);
  await form.getByRole("spinbutton", { name: /Tiempo de atención/ }).fill("30");
  const price = form.getByRole("textbox", { name: /^Precio/ });

  // Formato de miles mientras se escribe; los ceros a la izquierda y lo que
  // no es un dígito no quedan
  await price.pressSequentially("0015abc000");
  await expect(price).toHaveValue("$15.000");

  // Con el cursor justo después del punto, borrar quita el dígito anterior (no
  // solo el punto) y el cursor queda donde estaba ese dígito
  await price.evaluate((el: HTMLInputElement) => el.setSelectionRange(4, 4));
  await price.press("Backspace");
  await expect(price).toHaveValue("$1.000");
  expect(
    await price.evaluate((el: HTMLInputElement) => el.selectionStart),
  ).toBe(2);
  await price.press("5");
  await expect(price).toHaveValue("$15.000");

  // Hasta 9 dígitos: lo que sobra se ignora
  await price.fill("");
  await price.pressSequentially("1234567890");
  await expect(price).toHaveValue("$123.456.789");

  await price.fill("");
  await price.pressSequentially("15000");
  await form.getByRole("button", { name: "Agregar" }).click();

  const row = page.getByRole("listitem").filter({ hasText: name });
  await expect(row).toContainText("30 min de atención · $15.000");

  try {
    // Al editar abre con el formato; vaciarlo guarda el servicio sin precio
    await row.getByRole("button", { name: "Editar" }).click();
    const editing = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: "Guardar" }) });
    const editPrice = editing.getByRole("textbox", { name: /^Precio/ });
    await expect(editPrice).toHaveValue("$15.000");
    await editPrice.fill("");
    await editing.getByRole("button", { name: "Guardar" }).click();
    await expect(row).toContainText("30 min de atención");
    await expect(row).not.toContainText("$");
  } finally {
    // El negocio demo queda como estaba: el servicio de prueba se desactiva
    // (recargar cierra la edición si la prueba falló a medias)
    await page.reload();
    await row.getByRole("button", { name: "Desactivar" }).click();
    await expect(row).toContainText("Desactivado");
  }
});
