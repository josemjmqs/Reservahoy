import { expect, test } from "@playwright/test";
import {
  fakeBooking,
  PAYMENT_STATES,
  savedPaymentReturn,
  savePaymentReturn,
} from "./payment-states";

// La vuelta de Mercado Pago (/pago) busca la reserva guardada en este navegador
// (lib/payment-return.ts): dura una hora y se olvida al saber cómo terminó el
// pago, porque el equipo puede ser compartido. La API se simula
// (payment-states.ts); el cobro de verdad, en payments-charge.spec.ts

const MISSING = "No encontramos tu reserva en este navegador";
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
