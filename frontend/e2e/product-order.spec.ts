import { expect, test } from "@playwright/test";
import { DEMO, slotButtons, workdayFrom } from "./helpers";

// Productos sumados a una reserva en un negocio real (docs/plan-productos.md,
// 2e-3): la peluquería local del seed, que no es demo, trae productos en
// Cuidado › Pelo, Cuidado › Barba y Peinado. La reserva se guarda de verdad
// y al final se cancela, así la hora vuelve a quedar libre

const date = workdayFrom(33);

test("reservar con productos: el comprobante y la página de la reserva los muestran", async ({
  page,
}) => {
  await page.goto(`/${DEMO.slug}`);
  const main = page.locator("main");

  // Un producto de una subcategoría y dos de otro
  await main.getByRole("button", { name: /^Cuidado/ }).click();
  const care = main.locator("#category--Cuidado");
  await care.getByRole("button", { name: /^Pelo/ }).click();
  await care
    .getByRole("button", { name: "Seleccionar Shampoo sin sulfatos" })
    .click();
  await main.getByRole("button", { name: /^Peinado/ }).click();
  await main.getByRole("button", { name: "Seleccionar Cera mate" }).click();
  await main.getByRole("button", { name: "Uno más de Cera mate" }).click();

  // Sin un servicio no se sigue: los productos quedan elegidos
  const bar = page.locator("[data-fixed-bottom]");
  await expect(bar).toContainText("Elige al menos un servicio para reservar.");
  await expect(bar.getByRole("link", { name: "Ver horas" })).toHaveCount(0);

  // Con un servicio se elige la hora
  await main.getByRole("button", { name: /^Pelo/ }).first().click();
  await main
    .getByRole("button", { name: "Seleccionar Color completo", exact: true })
    .click();
  await expect(bar).toContainText(
    "Color completo + Shampoo sin sulfatos × 1 + Cera mate × 2",
  );
  const loaded = page.waitForResponse(
    (r) => r.url().includes("/availability") && r.url().includes(date),
  );
  await page.getByLabel("Otra fecha").fill(date);
  await loaded;
  await slotButtons(page).first().click();

  const form = page.locator("form");
  await expect(form).toContainText(
    "Color completo + Shampoo sin sulfatos × 1 + Cera mate × 2",
  );
  await page.getByLabel("Nombre").fill("Cliente Productos");
  await page.getByLabel("Correo").fill("productos@ejemplo.cl");
  const sent = page.waitForRequest(
    (r) => r.url().endsWith("/bookings") && r.method() === "POST",
  );
  await page.getByRole("button", { name: "Confirmar reserva" }).click();
  expect((await sent).postDataJSON().products).toHaveLength(2);

  // El comprobante: una fila por producto, con su precio por la cantidad
  await expect(page.getByText("¡Reserva confirmada!")).toBeVisible();
  const receipt = page.locator("main dl");
  await expect(receipt).toContainText("Shampoo sin sulfatos × 1$12.990");
  await expect(receipt).toContainText("Cera mate × 2$17.980");
  await expect(receipt).toContainText("Total");

  // La página de la reserva, con lo que se sumó
  await page.getByRole("link", { name: "Abrir mi reserva" }).click();
  await expect(page.getByText("Sumaste a tu reserva")).toBeVisible();
  await expect(page.getByText("Cera mate × 2")).toBeVisible();

  // Se cancela para dejar la hora libre
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Cancelar reserva" }).click();
  await expect(page.getByText("Cancelada")).toBeVisible();
});
