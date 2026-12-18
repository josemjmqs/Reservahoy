import { expect, test, type Page } from "@playwright/test";
import { DEMO } from "./helpers";
import {
  chargeOrders,
  ORDER_POLICY,
  savedPaymentReturn,
} from "./payment-states";

// El formulario de un pedido en un negocio que cobra
// (docs/plan-cobro-pedidos.md, 4d): el abono y lo que queda al retirar, la
// política y "Pagar $X y pedir", que lleva a Mercado Pago. Se simula
// `deposit.orders` en la página pública y la respuesta al pedir; de punta a
// punta, con el Mercado Pago simulado, en payments-charge.spec.ts (4e). Cera
// mate cuesta $8.990

const CHECKOUT = "https://mp.test/checkout/pedido";

async function openOrderForm(page: Page) {
  await page.goto(`/${DEMO.slug}`);
  const main = page.locator("main");
  await main.getByRole("button", { name: /^Peinado/ }).click();
  await main.getByRole("button", { name: "Seleccionar Cera mate" }).click();
  await page
    .locator("[data-fixed-bottom]")
    .getByRole("button", { name: "Hacer pedido" })
    .click();
  const form = page.locator("form");
  await expect(form.getByLabel("Notas (opcional)")).toBeVisible();
  return form;
}

test("cobra los pedidos: el abono, lo que queda al retirar, y paga en Mercado Pago", async ({
  page,
}) => {
  await chargeOrders(page);
  // Lo que respondería el backend al cobrar: por pagar, con la página de pago
  await page.route(`**/api/public/${DEMO.slug}/orders`, (route) =>
    route.fulfill({
      status: 201,
      json: {
        id: "e2e-pedido-cobrado",
        status: "PENDING",
        manageToken: "e2e-pedido-cobrado-token",
        createdAt: new Date().toISOString(),
        products: [{ name: "Cera mate", quantity: 1, unitPrice: 8990 }],
        total: 8990,
        payment: { amount: 2697, total: 8990, checkoutUrl: CHECKOUT },
      },
    }),
  );
  await page.route(`${CHECKOUT}**`, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<h1>Mercado Pago</h1>",
    }),
  );

  const form = await openOrderForm(page);
  await expect(form).toContainText("Cera mate × 1$8.990");
  await expect(form).toContainText("Total$8.990");
  await expect(form).toContainText("Ahora, con Mercado Pago$2.697");
  await expect(form).toContainText("Al retirar$6.293");
  await expect(form).not.toContainText("Lo pagas en el local");
  await expect(form).not.toContainText("Es el pago mínimo");
  await expect(form.getByText(ORDER_POLICY)).toBeVisible();
  await expect(
    form.getByText(
      "Tienes 15 minutos para pagar en Mercado Pago. Si no, el pedido se cancela.",
    ),
  ).toBeVisible();

  await form.getByLabel("Nombre").fill("Clienta Cobro");
  await form.getByLabel("Correo").fill("clienta-cobro@ejemplo.cl");
  const sent = page.waitForRequest(
    (r) => r.url().endsWith("/orders") && r.method() === "POST",
  );
  await form.getByRole("button", { name: "Pagar $2.697 y pedir" }).click();
  // El pedido se pide igual que siempre: el monto lo decide el backend
  expect(Object.keys((await sent).postDataJSON()).sort()).toEqual([
    "email",
    "name",
    "products",
  ]);
  await expect(page).toHaveURL(CHECKOUT);

  // /pago lo encontrará como pedido, con el estilo del negocio
  await page.goto("/terminos");
  expect(JSON.parse((await savedPaymentReturn(page))!)).toMatchObject({
    kind: "order",
    token: "e2e-pedido-cobrado-token",
    slug: DEMO.slug,
  });
});

test("un abono menor que el mínimo de Mercado Pago sube a $1.000", async ({
  page,
}) => {
  await chargeOrders(page, { percent: 5 });
  const form = await openOrderForm(page);
  await expect(form).toContainText("Ahora, con Mercado Pago$1.000");
  await expect(form).toContainText("Al retirar$7.990");
  await expect(form).toContainText("Es el pago mínimo de Mercado Pago.");
  await expect(
    form.getByRole("button", { name: "Pagar $1.000 y pedir" }),
  ).toBeVisible();
});

test("si cobra las reservas pero no los pedidos, el pedido se paga al retirar", async ({
  page,
}) => {
  await chargeOrders(page, { orders: false });
  const form = await openOrderForm(page);
  await expect(form).toContainText("Total, al retirar$8.990");
  await expect(form).toContainText("Lo pagas en el local cuando lo retires.");
  await expect(form).not.toContainText("Mercado Pago");
  await expect(form.getByText(ORDER_POLICY)).toHaveCount(0);
  await expect(
    form.getByRole("button", { name: "Hacer pedido" }),
  ).toBeVisible();
});

test("si al final no se cobra (la respuesta sin pago), el comprobante dice que se paga al retirar", async ({
  page,
}) => {
  await chargeOrders(page);
  await page.route(`**/api/public/${DEMO.slug}/orders`, (route) =>
    route.fulfill({
      status: 201,
      json: {
        id: "e2e-pedido-sin-cobro",
        status: "NEW",
        manageToken: "e2e-pedido-sin-cobro-token",
        createdAt: new Date().toISOString(),
        products: [{ name: "Cera mate", quantity: 1, unitPrice: 8990 }],
        total: 8990,
        payment: null,
      },
    }),
  );
  const form = await openOrderForm(page);
  await form.getByLabel("Nombre").fill("Clienta Sin Cobro");
  await form.getByLabel("Correo").fill("clienta-sin-cobro@ejemplo.cl");
  await form.getByRole("button", { name: "Pagar $2.697 y pedir" }).click();
  await expect(
    page.getByRole("heading", { name: "Pedido recibido" }),
  ).toBeVisible();
  await expect(page.locator("main dl")).toContainText("Se pagaAl retirar");
  expect(await savedPaymentReturn(page)).toBeNull();
});
