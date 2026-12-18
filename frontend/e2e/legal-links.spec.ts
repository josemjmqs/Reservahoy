import { expect, test } from "@playwright/test";
import { DEMO, openSlots, workdayFrom } from "./helpers";

// Los términos y la privacidad se abren aparte desde un formulario: si no, quien
// los lee pierde lo que escribió (y en la app instalada en iPhone no hay botón
// atrás). En el navegador es otra pestaña; en la app, una hoja de Safari encima

test("desde el registro, los términos y la privacidad se abren aparte sin perder lo escrito", async ({
  page,
  context,
}) => {
  await page.goto("/register");
  await page.getByPlaceholder("Tu nombre").fill("Dueña Leyendo");

  for (const [link, path] of [
    ["términos", "/terminos"],
    ["política de privacidad", "/privacidad"],
  ] as const) {
    const opened = context.waitForEvent("page");
    await page.getByRole("link", { name: link, exact: true }).click();
    const legal = await opened;
    await expect(legal).toHaveURL(new RegExp(`${path}$`));
    await legal.close();
  }
  await expect(page).toHaveURL(/\/register$/);
  await expect(page.getByPlaceholder("Tu nombre")).toHaveValue("Dueña Leyendo");
});

test("a medio reservar, la privacidad se abre aparte sin perder la reserva", async ({
  page,
  context,
}) => {
  const [time] = await openSlots(page, {
    category: ["Cortes", "Otros"],
    service: "Corte de pelo",
    date: workdayFrom(10),
  });
  expect(time, "debería haber horas libres ese día").toBeTruthy();
  await page.getByRole("button", { name: time, exact: true }).click();
  await page.getByLabel("Nombre").fill("Cliente Leyendo");

  const opened = context.waitForEvent("page");
  await page.getByRole("link", { name: "política de privacidad" }).click();
  const legal = await opened;
  await expect(legal).toHaveURL(/\/privacidad$/);
  await legal.close();

  await expect(page.getByLabel("Nombre")).toHaveValue("Cliente Leyendo");
  await expect(page.getByRole("button", { name: "Confirmar reserva" })).toBeVisible();
});

test("a medio pedir, la privacidad se abre aparte sin perder el pedido", async ({
  page,
  context,
}) => {
  await page.goto(`/${DEMO.slug}`);
  const main = page.locator("main");
  await main.getByRole("button", { name: /^Peinado/ }).click();
  await main.getByRole("button", { name: "Seleccionar Cera mate" }).click();
  await page.locator("[data-fixed-bottom]").getByRole("button", { name: "Hacer pedido" }).click();
  await page.getByLabel("Nombre").fill("Cliente Leyendo");

  const opened = context.waitForEvent("page");
  await page.getByRole("link", { name: "política de privacidad" }).click();
  const legal = await opened;
  await expect(legal).toHaveURL(/\/privacidad$/);
  // Lo que se guarda de un pedido (docs/plan-productos.md, 3e)
  await expect(legal.getByText(/^Clientes que piden productos:/)).toBeVisible();
  await legal.close();

  await expect(page.getByLabel("Nombre")).toHaveValue("Cliente Leyendo");
  await expect(page.locator("form").getByRole("button", { name: "Hacer pedido" })).toBeVisible();
  await page.goto("/terminos");
  await expect(page.getByRole("heading", { name: "Reservas y pedidos" })).toBeVisible();
});

// El correo a los negocios por los cobros enlaza a esta sección (docs/plan-pagos.md).
// Desde la 4e cubre también los pedidos (docs/plan-cobro-pedidos.md)
test("los términos tienen la sección de pagos y la privacidad nombra a Mercado Pago", async ({
  page,
}) => {
  await page.goto("/terminos#pagos");
  await expect(page.locator("#pagos")).toHaveText("Pagos al reservar y al pedir");
  await expect(page.locator("#pagos")).toBeInViewport();
  await page.goto("/privacidad");
  await expect(page.getByText(/^Mercado Pago: procesa los pagos de las reservas y los pedidos/)).toBeVisible();
  await expect(page.getByText(/^Pagos al reservar y al pedir:/)).toBeVisible();
});

test("en los términos, que un pedido se paga al retirarlo lleva a los pagos al pedir", async ({
  page,
}) => {
  await page.goto("/terminos");
  await page.getByRole("link", { name: "Pagos al reservar y al pedir" }).click();
  await expect(page).toHaveURL(/\/terminos#pagos$/);
  await expect(page.locator("#pagos")).toBeInViewport();
});
