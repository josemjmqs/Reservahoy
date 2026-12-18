import { expect, test, type Page } from "@playwright/test";
import type { OrderPayment, OrderStatus, PanelOrder } from "../src/lib/orders";
import { loginAsDemo, loginAsReception } from "./helpers";

// Lo que dice Pedidos del pago de cada pedido cobrado con Mercado Pago
// (docs/plan-cobro-pedidos.md, 4b). Se simula la respuesta de la API en el
// navegador, para cada estado del pago, como agenda-payments.spec.ts con la
// Agenda; uno de verdad, en payments-charge.spec.ts (4e)

function order(
  id: string,
  customer: string,
  status: OrderStatus,
  payment: Partial<OrderPayment> & Pick<OrderPayment, "status">,
): PanelOrder {
  const createdAt = new Date(Date.now() - 30 * 60_000).toISOString();
  const closed = status === "CANCELLED" || status === "PICKED_UP";
  return {
    id: `e2e-pedido-${id}`,
    status,
    notes: null,
    pickupAt: null,
    createdAt,
    readyAt: null,
    closedAt: closed ? createdAt : null,
    cancelReason: null,
    customer: { name: customer, email: "cliente@test.local", phone: null },
    products: [
      { name: "Shampoo sin sulfatos", quantity: 2, unitPrice: 9000 },
      { name: "Cera mate", quantity: 1, unitPrice: 7000 },
    ],
    total: 25000,
    payment: {
      amount: 7500,
      total: 25000,
      paidAt: createdAt,
      refundedAmount: 0,
      ...payment,
    },
  };
}

const OPEN: PanelOrder[] = [
  order("abono", "Abono Pagado", "NEW", { status: "APPROVED" }),
  order("total", "Todo Pagado", "READY", {
    status: "APPROVED",
    amount: 25000,
  }),
  order("parcial", "Devuelto Parte", "NEW", {
    status: "APPROVED",
    refundedAmount: 2000,
  }),
  order("revertido", "Contracargo", "NEW", { status: "CHARGED_BACK" }),
];
const CANCELLED: PanelOrder[] = [
  order("cancelado", "Cancelado Pagado", "CANCELLED", { status: "APPROVED" }),
  order("sin-pedido", "Pagó Tarde", "CANCELLED", { status: "UNMATCHED" }),
  order("devuelto", "Devuelto Entero", "CANCELLED", { status: "REFUNDED" }),
];

async function fakeOrders(page: Page) {
  await page.route(/\/api\/orders(\?.*)?$/, (route) =>
    route.fulfill({
      json: route.request().url().includes("status=CANCELLED")
        ? CANCELLED
        : route.request().url().includes("status=")
          ? []
          : OPEN,
    }),
  );
}

const card = (page: Page, customer: string) =>
  page
    .getByRole("listitem")
    .filter({ has: page.getByText(customer, { exact: true }) });

test("cada pedido dice lo pagado y lo que queda al retirar, o en qué quedó", async ({
  page,
}) => {
  await loginAsDemo(page);
  await fakeOrders(page);
  await page.goto("/dashboard/orders");

  await expect(
    card(page, "Abono Pagado").getByText(
      "Abono pagado $7.500 · quedan $17.500 al retirar",
    ),
  ).toBeVisible();
  await expect(
    card(page, "Todo Pagado").getByText("Pagado $25.000"),
  ).toBeVisible();
  await expect(
    card(page, "Devuelto Parte").getByText(
      "Pagó $7.500 · se le devolvieron $2.000",
    ),
  ).toBeVisible();
  await expect(
    card(page, "Contracargo").getByText(
      "Pago de $7.500 revertido en Mercado Pago",
    ),
  ).toBeVisible();

  await page.getByRole("button", { name: "Cancelados" }).click();
  await expect(
    card(page, "Cancelado Pagado").getByText(
      "Pagó $7.500 · la devolución, si corresponde, se hace desde Mercado Pago",
    ),
  ).toBeVisible();
  await expect(
    card(page, "Pagó Tarde").getByText(
      "Pagó $7.500 cuando el pedido ya estaba cancelado: devuélveselo desde Mercado Pago",
    ),
  ).toBeVisible();
  await expect(
    card(page, "Devuelto Entero").getByText("Pago de $7.500 devuelto"),
  ).toBeVisible();
});

test("cancelar uno pagado: a la dueña le dice que lo devuelva desde Mercado Pago", async ({
  page,
}) => {
  await loginAsDemo(page);
  await fakeOrders(page);
  await page.goto("/dashboard/orders");

  await card(page, "Abono Pagado")
    .getByRole("button", { name: "Cancelar" })
    .click();
  const dialog = page.getByRole("dialog", { name: "¿Cancelar este pedido?" });
  await expect(dialog).toContainText(
    "Abono Pagado pagó $7.500 con Mercado Pago y cancelar no se lo devuelve. Si corresponde según tu política, devuélveselo desde tu cuenta de Mercado Pago.",
  );
  await dialog.getByRole("button", { name: "Volver" }).click();
  await expect(dialog).toBeHidden();

  // Uno sin pago en línea no lo menciona
  await card(page, "Contracargo")
    .getByRole("button", { name: "Cancelar" })
    .click();
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toContainText("Mercado Pago");
});

test("cancelar uno pagado: a recepción le dice que se avisará a los dueños", async ({
  page,
}) => {
  await loginAsReception(page);
  await fakeOrders(page);
  await page.goto("/dashboard/orders");

  await card(page, "Todo Pagado")
    .getByRole("button", { name: "Cancelar" })
    .click();
  const dialog = page.getByRole("dialog", { name: "¿Cancelar este pedido?" });
  await expect(dialog).toContainText(
    "Todo Pagado pagó $25.000 con Mercado Pago y cancelar no se lo devuelve. Les avisaremos a los dueños para que vean si corresponde devolverlo.",
  );
});
