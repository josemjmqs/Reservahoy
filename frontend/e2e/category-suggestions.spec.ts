import { expect, test } from "@playwright/test";
import { loginAsDemo } from "./helpers";

// Las sugerencias de categoría del formulario de servicios (CategoryInput) se
// usan también con el teclado: las flechas recorren la lista y dan la vuelta,
// Enter elige sin enviar el formulario y Escape la cierra sin borrar lo escrito
test("las sugerencias de categoría se recorren y eligen con el teclado y el mouse", async ({
  page,
}) => {
  await loginAsDemo(page);
  await page.goto("/dashboard/services");
  await page.getByRole("button", { name: "Nuevo servicio" }).click();
  const form = page.locator("form");
  // Con nombre y duración, un Enter que enviara el formulario crearía el
  // servicio y lo cerraría
  await form
    .getByLabel("Nombre")
    .fill(`Teclado E2E ${Date.now().toString(36)}`);
  await form.getByLabel("Tiempo de atención (min)").fill("30");

  const category = form.getByLabel(/^Categoría/);
  const listbox = page.getByRole("listbox");
  const options = listbox.getByRole("option");
  const selected = listbox.locator('[role="option"][aria-selected="true"]');

  // "e" sugiere las del demo que la tienen (otras pruebas pueden sumar más)
  await category.fill("e");
  await expect(listbox).toBeVisible();
  await expect(category).toHaveAttribute("aria-expanded", "true");
  const names = await options.allTextContents();
  expect(names).toEqual(expect.arrayContaining(["Cortes", "Pelo"]));
  expect(names).not.toContain("Barba");
  // Escribir no marca ninguna
  await expect(selected).toHaveCount(0);
  await expect(category).not.toHaveAttribute("aria-activedescendant", /.+/);

  // Abajo marca la primera, y el campo apunta a ella
  await category.press("ArrowDown");
  await expect(selected).toHaveText(names[0]);
  const firstId = await options.first().getAttribute("id");
  await expect(category).toHaveAttribute("aria-activedescendant", firstId!);
  // Arriba desde la primera da la vuelta a la última, y abajo vuelve a la primera
  await category.press("ArrowUp");
  await expect(selected).toHaveText(names[names.length - 1]);
  await category.press("ArrowDown");
  await expect(selected).toHaveText(names[0]);
  await expect(selected).toHaveCount(1);

  // Enter elige la marcada, cierra la lista y no envía el formulario
  const pelo = names.indexOf("Pelo");
  for (let i = 0; i < pelo; i++) await category.press("ArrowDown");
  await expect(selected).toHaveText("Pelo");
  await category.press("Enter");
  await expect(category).toHaveValue("Pelo");
  await expect(listbox).toBeHidden();
  await expect(category).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: "Agregar" })).toBeVisible();
  // Ya escrita exacta no se sugiere a sí misma, aunque cambien mayúsculas
  await category.fill("pelo");
  await expect(listbox).toBeHidden();
  // Sin mayúsculas ni tildes: "PÉ" encuentra "Pelo"
  await category.fill("PÉ");
  await expect(options.filter({ hasText: /^Pelo$/ })).toBeVisible();

  // Escape cierra la lista sin borrar lo escrito, y abajo la vuelve a abrir
  await category.fill("co");
  await expect(options.filter({ hasText: /^Cortes$/ })).toBeVisible();
  await category.press("Escape");
  await expect(listbox).toBeHidden();
  await expect(category).toHaveValue("co");
  await expect(page.getByRole("button", { name: "Agregar" })).toBeVisible();
  await category.press("ArrowDown");
  await expect(listbox).toBeVisible();
  await expect(selected).toHaveCount(1);

  // Con el mouse: pasar encima marca y hacer clic elige
  const cortes = options.filter({ hasText: /^Cortes$/ });
  await cortes.hover();
  await expect(cortes).toHaveAttribute("aria-selected", "true");
  await cortes.click();
  await expect(category).toHaveValue("Cortes");
  await expect(listbox).toBeHidden();

  // Al salir del campo la lista se cierra
  await category.fill("e");
  await expect(listbox).toBeVisible();
  await form.getByLabel("Nombre").click();
  await expect(listbox).toBeHidden();

  // No se guarda nada
  await form.getByRole("button", { name: "Cancelar" }).click();
  await expect(form).toBeHidden();
});
