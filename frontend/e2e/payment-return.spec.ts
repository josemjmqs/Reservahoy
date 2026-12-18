import { expect, test } from "@playwright/test";
import {
  fakeBooking,
  fakeOrder,
  ORDER_PAYMENT_STATES,
  PAYMENT_STATES,
  payableOrder,
  savedPaymentReturn,
  savePaymentReturn,
} from "./payment-states";

// La vuelta de Mercado Pago (/pago) busca la reserva guardada en este navegador
// (lib/payment-return.ts): dura una hora y se olvida al saber cómo terminó el
// pago, porque el equipo puede ser compartido. La API se simula
// (payment-states.ts); el cobro de verdad, en payments-charge.spec.ts

const MISSING = "No encontramos tu pago en este navegador";
const [pending, paid] = PAYMENT_STATES;

test.beforeEach(async ({ page }) => {
  // localStorage es del sitio: primero se abre una página
  await page.goto("/terminos");
});

test("en otro navegador (sin la reserva guardada) pide revisar el correo", async ({
  page,
}) => {
  await fakeBooking(page, paid.booking);
  await page.goto("/pago");
  await expect(page.getByRole("heading", { name: MISSING })).toBeVisible();
  await expect(
    page.getByText(/te llegará un correo con la confirmación/),
  ).toBeVisible();
});

test("pasada la hora, la reserva guardada ya no sirve y se borra", async ({
  page,
}) => {
  await fakeBooking(page, paid.booking);
  await savePaymentReturn(page, { expires: Date.now() - 1000 });
  await page.goto("/pago");
  await expect(page.getByRole("heading", { name: MISSING })).toBeVisible();
  expect(await savedPaymentReturn(page)).toBeNull();
});

test("por pagar la recuerda; al saber que se pagó, la olvida", async ({
  page,
}) => {
  // La primera revisión sigue por pagar; "Ya pagué, revisar", también; la
  // tercera ya está pagada
  await fakeBooking(page, pending.booking, pending.booking, paid.booking);
  await savePaymentReturn(page);
  await page.goto("/pago");
  await expect(
    page.getByRole("heading", { name: pending.title }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Pagar $3.600" }),
  ).toHaveAttribute("href", "https://mp.test/checkout/e2e");
  expect(await savedPaymentReturn(page)).not.toBeNull();

  await page.getByRole("button", { name: "Ya pagué, revisar" }).click();
  await expect(page.getByText("Todavía no vemos el pago")).toBeVisible();
  expect(await savedPaymentReturn(page)).not.toBeNull();

  await page.getByRole("button", { name: "Ya pagué, revisar" }).click();
  await expect(page.getByRole("heading", { name: paid.title })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Abrir mi reserva" }),
  ).toBeVisible();
  expect(await savedPaymentReturn(page)).toBeNull();
});

test("si la reserva ya no existe, la olvida y pide revisar el correo", async ({
  page,
}) => {
  await fakeBooking(page, 404);
  await savePaymentReturn(page);
  await page.goto("/pago");
  await expect(page.getByRole("heading", { name: MISSING })).toBeVisible();
  expect(await savedPaymentReturn(page)).toBeNull();
});

test("una reserva con productos los muestra con el total", async ({ page }) => {
  // Corte de pelo ($12.000) y dos ceras de $2.000: el abono pagado es sobre
  // los $16.000
  await fakeBooking(page, {
    ...paid.booking,
    products: [{ name: "Cera para el pelo", quantity: 2, unitPrice: 2000 }],
    total: 16000,
  });
  await savePaymentReturn(page);
  await page.goto("/pago");
  await expect(page.getByRole("heading", { name: paid.title })).toBeVisible();
  const receipt = page.locator("main dl");
  await expect(receipt).toContainText("Corte de pelo");
  const line = receipt.locator("div", { hasText: "Cera para el pelo × 2" });
  await expect(line).toContainText("$4.000");
  const total = receipt.locator("div", { hasText: /^Total/ });
  await expect(total).toContainText("$16.000");
  await expect(receipt).toContainText("Pagaste");
});

test("una reserva sin productos no muestra el total", async ({ page }) => {
  await fakeBooking(page, paid.booking);
  await savePaymentReturn(page);
  await page.goto("/pago");
  await expect(page.getByRole("heading", { name: paid.title })).toBeVisible();
  await expect(page.locator("main dl")).not.toContainText("Total");
});

// Un pedido de productos (docs/plan-cobro-pedidos.md, 4c-2): el comprobante
// de "Pedido recibido", sin hora
const [orderPending, orderPaid] = ORDER_PAYMENT_STATES;

test("un pedido por pagar: pagarlo o revisar; al pagarse, recibido y la olvida", async ({
  page,
}) => {
  await fakeOrder(
    page,
    orderPending.order,
    orderPending.order,
    orderPaid.order,
  );
  await savePaymentReturn(page, { order: true });
  await page.goto("/pago");
  await expect(
    page.getByRole("heading", { name: orderPending.title }),
  ).toBeVisible();
  await expect(page.getByText(/Si no, el pedido se cancela\./)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Pagar $7.500" }),
  ).toHaveAttribute("href", "https://mp.test/checkout/e2e");
  const receipt = page.locator("main dl");
  await expect(receipt).toContainText("Shampoo sin sulfatos × 2");
  await expect(receipt.locator("div", { hasText: /^Total/ })).toContainText(
    "$25.000",
  );
  await expect(
    receipt.locator("div", { hasText: /^Por pagar ahora/ }),
  ).toContainText("$7.500");
  await expect(
    receipt.locator("div", { hasText: /^Al retirar/ }),
  ).toContainText("$17.500");
  expect(await savedPaymentReturn(page)).not.toBeNull();

  await page.getByRole("button", { name: "Ya pagué, revisar" }).click();
  await expect(page.getByText("Todavía no vemos el pago")).toBeVisible();

  await page.getByRole("button", { name: "Ya pagué, revisar" }).click();
  await expect(
    page.getByRole("heading", { name: orderPaid.title }),
  ).toBeVisible();
  await expect(
    page.getByText("Te avisaremos por correo cuando esté listo para retirar."),
  ).toBeVisible();
  await expect(receipt.locator("div", { hasText: /^Pagaste/ })).toContainText(
    "$7.500",
  );
  await expect(
    page.getByRole("link", { name: "Abrir mi pedido" }),
  ).toHaveAttribute("href", "/pedido/e2e-pedido-pago");
  expect(await savedPaymentReturn(page)).toBeNull();
});

test("un pedido que no se pagó a tiempo: cancelado, sin cobro, y volver a pedir", async ({
  page,
}) => {
  await fakeOrder(page, payableOrder("CANCELLED", { status: "EXPIRED" }));
  await savePaymentReturn(page, { order: true });
  await page.goto("/pago");
  await expect(
    page.getByRole("heading", { name: "El pedido se canceló" }),
  ).toBeVisible();
  await expect(page.getByText(/No se te cobró nada/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Volver a pedir" }),
  ).toHaveAttribute("href", "/demo-peluqueria");
  // Sin lo que ya no corre: lo pagado y dónde retirarlo
  await expect(page.locator("main dl")).not.toContainText("Al retirar");
  await expect(page.locator("main dl")).not.toContainText("Dónde");
  expect(await savedPaymentReturn(page)).toBeNull();
});

test("cada estado del pago de un pedido tiene su título", async ({ page }) => {
  for (const state of ORDER_PAYMENT_STATES) {
    await fakeOrder(page, state.order);
    await savePaymentReturn(page, { order: true });
    await page.goto("/pago");
    await expect(
      page.getByRole("heading", { name: state.title }),
      state.name,
    ).toBeVisible();
  }
});

test("a 280 px, cada valor del comprobante queda dentro de su fila", async ({
  page,
}) => {
  // Un producto de nombre largo empujaba su precio fuera del margen
  await page.setViewportSize({ width: 280, height: 800 });
  await fakeOrder(page, orderPaid.order);
  await savePaymentReturn(page, { order: true });
  await page.goto("/pago");
  await expect(
    page.getByRole("heading", { name: orderPaid.title }),
  ).toBeVisible();
  // Lo que se ve de cada celda (su texto, no su caja, que sí se achica)
  const outside = await page.locator("main dl > div").evaluateAll((rows) =>
    rows
      .filter((row) =>
        [...row.children].some((cell) => {
          const range = document.createRange();
          range.selectNodeContents(cell);
          return (
            range.getBoundingClientRect().right >
            row.getBoundingClientRect().right + 1
          );
        }),
      )
      .map((row) => row.textContent),
  );
  expect(outside).toEqual([]);
});
