import { expect, test, type Page } from "@playwright/test";
import {
  fakeOrder,
  ORDER_PAY_TOKEN,
  ORDER_PAYMENT_STATES,
  payableOrder,
} from "./payment-states";

// El pago en el enlace del pedido (/pedido/[token], docs/plan-cobro-pedidos.md,
// 4c-1): pagarlo mientras está por pagar, lo pagado y lo que queda al retirar,
// o en qué quedó. Se simula la respuesta de la API (payment-states.ts), para
// cada estado del pago; uno de verdad, en payments-charge.spec.ts (4e)

const unpaid = payableOrder("PENDING", { status: "PENDING" });
const paid = payableOrder("NEW", { status: "APPROVED" });
const steps = (page: Page) =>
  page.getByRole("list", { name: "Seguimiento del pedido" });

test("por pagar: pagar con Mercado Pago o revisar, y al pagar queda recibido", async ({
  page,
}) => {
  // Al abrir lo revisa en Mercado Pago (sigue por pagar); "Ya pagué" una vez
  // sin pago y otra con el pago
  await fakeOrder(page, unpaid, unpaid, unpaid, paid);
  const synced: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith(`/api/public/orders/${ORDER_PAY_TOKEN}/payment`))
      synced.push(r.method());
  });
  await page.goto(`/pedido/${ORDER_PAY_TOKEN}`);

  const status = page.getByRole("status");
  await expect(status).toContainText("Por pagar");
  await expect(
    page.getByText(/Peluquería Demo lo recibe cuando pagues el abono\. Tienes hasta las \d{2}:\d{2}/),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Pagar $7.500" })).toHaveAttribute(
    "href",
    "https://mp.test/checkout/e2e",
  );
  // Todavía no empieza: sin los pasos ni dónde retirarlo
  await expect(steps(page)).toHaveCount(0);
  await expect(page.getByText("Dónde retirarlo")).toHaveCount(0);
  await expect(page.getByText("Por pagar ahora")).toBeVisible();
  await expect(page.getByText("Al retirar")).toBeVisible();
  await expect(page.getByText("$17.500")).toBeVisible();
  await expect(page.getByText("Política de devolución")).toBeVisible();
  await expect(page.getByText("Se paga al retirar.")).toHaveCount(0);
  await expect.poll(() => synced).toEqual(["POST"]);

  const recheck = page.getByRole("button", { name: "Ya pagué, revisar" });
  await recheck.click();
  await expect(page.getByText(/^Todavía no vemos el pago/)).toBeVisible();

  await recheck.click();
  await expect(status).toContainText("Recibido");
  await expect(steps(page)).toBeVisible();
  await expect(page.getByText("Pagaste con Mercado Pago")).toBeVisible();
  await expect(page.getByText("$17.500")).toBeVisible();
  await expect(page.getByText("Dónde retirarlo")).toBeVisible();
  await expect(page.getByRole("link", { name: /^Pagar/ })).toHaveCount(0);
  await expect(page.getByText(/^Todavía no vemos el pago/)).toHaveCount(0);
});

test("se acabó el tiempo para pagar: solo revisar si alcanzó a pagar", async ({
  page,
}) => {
  await fakeOrder(
    page,
    payableOrder("PENDING", { status: "PENDING" }, { minutesToPay: -1 }),
  );
  await page.goto(`/pedido/${ORDER_PAY_TOKEN}`);
  await expect(
    page.getByText("Se acabó el tiempo para pagar. Si alcanzaste a pagar, lo veremos en unos minutos."),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: /^Pagar/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Ya pagué, revisar" })).toBeVisible();
});

test("pagado entero: sin nada que pagar al retirar", async ({ page }) => {
  await fakeOrder(
    page,
    payableOrder("NEW", { status: "APPROVED", amount: 25000 }),
  );
  await page.goto(`/pedido/${ORDER_PAY_TOKEN}`);
  await expect(page.getByText("Pagaste con Mercado Pago")).toBeVisible();
  await expect(page.getByText("Al retirar")).toHaveCount(0);
  await expect(page.getByText("Se paga al retirar.")).toHaveCount(0);
});

test("cada estado del pago dice en qué quedó", async ({ page }) => {
  for (const state of ORDER_PAYMENT_STATES) {
    await fakeOrder(page, state.order);
    await page.goto(`/pedido/${ORDER_PAY_TOKEN}`);
    await expect(page.getByText(state.pedido).first(), state.name).toBeVisible();
  }
});

test("cancelar uno pagado advierte que la devolución depende de la política", async ({
  page,
}) => {
  const cancelled = payableOrder("CANCELLED", { status: "APPROVED" });
  // Verlo, cancelarlo y verlo de nuevo
  await fakeOrder(page, paid, cancelled, cancelled);
  await page.goto(`/pedido/${ORDER_PAY_TOKEN}`);
  const asked: string[] = [];
  page.on("dialog", (d) => {
    asked.push(d.message());
    void d.accept();
  });
  await page.getByRole("button", { name: "Cancelar pedido" }).click();
  await expect(page.getByRole("status")).toContainText("Cancelado");
  expect(asked).toEqual([
    "¿Seguro que quieres cancelar este pedido? La devolución de los $7.500 que pagaste depende de la política de Peluquería Demo.",
  ]);
  await expect(
    page.getByText(/Peluquería Demo lo hace desde su cuenta de Mercado Pago/),
  ).toBeVisible();
  // Cancelado: lo del retiro ya no corre
  await expect(page.getByText("Al retirar")).toHaveCount(0);
});
