import { expect, test } from "@playwright/test";
import { closeDb, deleteOrders } from "./db";
import { DEMO, loginAsDemo, slotButtons, workdayFrom } from "./helpers";

// Productos sumados a una reserva en un negocio real (docs/plan-productos.md,
// 2e-3) y pedidos solos para retirar (3e): la peluquería local del seed, que no
// es demo, trae productos en Cuidado › Pelo, Cuidado › Barba y Peinado. La
// reserva se guarda de verdad y al final se cancela, así la hora vuelve a
// quedar libre; los pedidos se borran al final

const run = Date.now().toString(36);
const orders: string[] = [];

test.afterAll(async () => {
  await deleteOrders(orders);
  await closeDb();
});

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

  // Solo productos es un pedido: la barra ofrece "Hacer pedido", no horas
  const bar = page.locator("[data-fixed-bottom]");
  await expect(bar).toContainText("Shampoo sin sulfatos × 1 + Cera mate × 2");
  await expect(bar).toContainText("$30.970");
  await expect(bar.getByRole("link", { name: "Ver horas" })).toHaveCount(0);
  await bar.getByRole("button", { name: "Hacer pedido" }).click();
  await expect(page.getByRole("heading", { name: "Tu pedido" })).toBeVisible();

  // Con un servicio ya es una reserva: el formulario del pedido se cierra, los
  // productos quedan elegidos y se elige la hora
  await main.getByRole("button", { name: /^Pelo/ }).first().click();
  await main
    .getByRole("button", { name: "Seleccionar Color completo", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Tu pedido" })).toHaveCount(0);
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

test("pedir solo productos: el formulario, el comprobante, la página del pedido y el panel", async ({
  page,
}) => {
  const name = `Pedido Público ${run}`;
  await page.goto(`/${DEMO.slug}`);
  const main = page.locator("main");
  await main.getByRole("button", { name: /^Peinado/ }).click();
  await main.getByRole("button", { name: "Seleccionar Cera mate" }).click();
  await main.getByRole("button", { name: "Uno más de Cera mate" }).click();

  const bar = page.locator("[data-fixed-bottom]");
  await expect(bar.getByRole("button", { name: /^Lo que estás pidiendo: Cera mate × 2/ })).toBeVisible();
  await expect(bar).toContainText("$17.980");
  await bar.getByRole("button", { name: "Hacer pedido" }).click();

  // El formulario: sin hora ni profesional, se paga al retirar. La barra se
  // oculta para no taparlo
  await expect(page.getByRole("heading", { name: "Tu pedido" })).toBeVisible();
  await expect(bar).toHaveCount(0);
  const form = page.locator("form");
  await expect(form).toContainText("Cera mate × 2$17.980");
  await expect(form).toContainText("Total, al retirar$17.980");
  await expect(form).toContainText("Lo pagas en el local cuando lo retires.");
  await expect(page.getByText("Día y hora")).toHaveCount(0);
  await form.getByLabel("Nombre").fill(name);
  await form.getByLabel("Correo").fill(`e2e-pedido-publico-${run}@ejemplo.cl`);
  await form.getByLabel("Teléfono (opcional)").fill("+56 9 4444 1234");
  await form.getByLabel("Notas (opcional)").fill("Paso el sábado");

  const sent = page.waitForRequest((r) => r.url().endsWith("/orders") && r.method() === "POST");
  const created = page.waitForResponse((r) => r.url().endsWith("/orders") && r.request().method() === "POST");
  await form.getByRole("button", { name: "Hacer pedido" }).click();
  const body = (await sent).postDataJSON();
  expect(body.products).toEqual([{ productId: expect.any(String), quantity: 2 }]);
  expect(body.notes).toBe("Paso el sábado");
  const response = await created;
  expect(response.status()).toBe(201);
  orders.push((await response.json()).id);

  // El comprobante, sin hora: los productos, el total y que se paga al retirar
  await expect(page.getByRole("heading", { name: "Pedido recibido" })).toBeVisible();
  await expect(page.getByText("Te avisaremos por correo cuando esté listo para retirar.")).toBeVisible();
  const receipt = page.locator("main dl");
  await expect(receipt).toContainText("Cera mate × 2$17.980");
  await expect(receipt).toContainText("Total$17.980");
  await expect(receipt).toContainText("Se pagaAl retirar");
  await expect(page.getByText("Guarda este enlace para ver o cancelar tu pedido")).toBeVisible();

  // Su enlace lleva a la página del pedido
  await page.getByRole("link", { name: "Abrir mi pedido" }).click();
  await expect(page).toHaveURL(/\/pedido\/[\w-]+$/);
  await expect(page.getByRole("heading", { name: "Tu pedido", level: 1 })).toBeVisible();
  await expect(page.getByRole("status")).toContainText("Recibido");

  // Y el negocio lo ve en Pedidos, con la nota
  await loginAsDemo(page);
  await page.goto("/dashboard/orders");
  const card = page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
  await expect(card).toContainText("Cera mate × 2$17.980");
  await expect(card).toContainText("Nota: Paso el sábado");
});
