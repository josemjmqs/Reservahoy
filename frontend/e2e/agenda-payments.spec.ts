import { expect, test, type Page } from "@playwright/test";
import type {
  AgendaBooking,
  BookingPayment,
  BookingStatus,
  UnmatchedPayment,
} from "../src/lib/types";
import { loginAsDemo, workdayFrom, zonedTime } from "./helpers";

// Lo que dice la Agenda del pago de cada reserva en los estados a los que no
// llega el cobro de verdad de payments-charge.spec.ts (contra el Mercado Pago
// simulado): se simula la respuesta de la API en el navegador, como
// payment-states.ts con /pago y la página de la reserva

const DATE = workdayFrom(20);

function booking(
  hhmm: string,
  customer: string,
  status: BookingStatus,
  payment: Partial<BookingPayment> & Pick<BookingPayment, "status">,
): AgendaBooking {
  const startsAt = zonedTime(DATE, hhmm);
  return {
    id: `e2e-pago-${hhmm}`,
    startsAt: startsAt.toISOString(),
    endsAt: new Date(startsAt.getTime() + 45 * 60_000).toISOString(),
    status,
    notes: null,
    services: [{ name: "Corte de pelo", durationMin: 45 }],
    member: { id: "e2e-member", displayName: "Camila" },
    customer: { name: customer, email: "cliente@test.local", phone: null },
    payment: {
      amount: 3600,
      total: 12000,
      // El plazo para pagar ya pasó
      expiresAt: new Date(Date.now() - 60 * 60_000).toISOString(),
      paidAt: null,
      refundedAmount: 0,
      ...payment,
    },
  };
}

const BOOKINGS: AgendaBooking[] = [
  // Por pagar y se le acabó el plazo, pero todavía no se libera la hora
  booking("10:00", "Plazo Vencido", "PENDING", { status: "PENDING" }),
  booking("11:00", "No Pagó", "CANCELLED", { status: "EXPIRED" }),
  booking("12:00", "Canceló Antes", "CANCELLED", { status: "CANCELLED" }),
  booking("15:00", "Sin Hora", "CANCELLED", {
    status: "UNMATCHED",
    paidAt: new Date().toISOString(),
  }),
  booking("16:00", "Sin Hora Devuelto", "CANCELLED", {
    status: "UNMATCHED",
    paidAt: new Date().toISOString(),
    refundedAmount: 1000,
  }),
];

function unmatched(
  id: string,
  name: string,
  refunded: number,
): UnmatchedPayment {
  return {
    id,
    amount: 3600,
    refundedAmount: refunded,
    paidAt: new Date().toISOString(),
    startsAt: zonedTime(DATE, "15:00").toISOString(),
    member: { displayName: "Camila" },
    customer: { name, email: "cliente@test.local", phone: "+56 9 1111 2222" },
    services: ["Corte de pelo", "Lavado"],
  };
}

async function fakeAgenda(page: Page) {
  // La lista del día (otros días, vacía) y los pagos sin hora del aviso fijo
  await page.route(/\/api\/agenda\?/, (route) =>
    route.fulfill({
      json: route.request().url().includes(`from=${DATE}`) ? BOOKINGS : [],
    }),
  );
  await page.route(/\/api\/agenda\/unmatched$/, (route) =>
    route.fulfill({
      json: [
        unmatched("e2e-sin-hora-1", "Sin Hora", 0),
        unmatched("e2e-sin-hora-2", "Sin Hora Devuelto", 1000),
      ],
    }),
  );
}

test("la Agenda dice en qué quedó cada pago", async ({ page }) => {
  await loginAsDemo(page);
  await fakeAgenda(page);
  await page.goto(`/dashboard/agenda?date=${DATE}`);

  const card = (customer: string) =>
    page
      .getByRole("listitem")
      .filter({ hasText: `${customer} · cliente@test.local` })
      .filter({ has: page.getByText("Corte de pelo") });

  // Por pagar con el plazo vencido: lo dice, y solo deja confirmar sin pago
  // o cancelar
  const expired = card("Plazo Vencido");
  await expect(
    expired.getByText("Por pagar $3.600 · se acabó el plazo para pagar"),
  ).toBeVisible();
  await expect(expired.getByText("Por pagar", { exact: true })).toBeVisible();
  await expect(expired.getByRole("button")).toHaveText([
    "Confirmar sin pago",
    "Cancelar",
  ]);

  await expect(
    card("No Pagó").getByText("No pagó a tiempo y la hora se liberó"),
  ).toBeVisible();
  await expect(
    card("Canceló Antes").getByText("Se canceló antes del pago"),
  ).toBeVisible();
  await expect(
    card("Sin Hora").getByText(
      "Pagó $3.600 cuando la hora ya no estaba: devuélveselo desde Mercado Pago o dale otra hora",
    ),
  ).toBeVisible();
  await expect(
    card("Sin Hora Devuelto").getByText(
      "Pagó $3.600 cuando la hora ya no estaba · se le devolvieron $1.000",
    ),
  ).toBeVisible();
  // Canceladas: sin botones
  for (const customer of ["No Pagó", "Canceló Antes", "Sin Hora"])
    await expect(card(customer).getByRole("button")).toHaveCount(0);
});

test("el aviso de pagos sin hora: lo devuelto y marcarlo como resuelto", async ({
  page,
}) => {
  await loginAsDemo(page);
  await fakeAgenda(page);
  const resolves: string[] = [];
  await page.route(/\/api\/agenda\/unmatched\/[^/]+\/resolve$/, (route) => {
    resolves.push(route.request().url());
    return route.fulfill({
      status: 500,
      json: { message: "No se pudo marcar como resuelto" },
    });
  });
  await page.goto(`/dashboard/agenda?date=${DATE}`);

  const notice = page.getByRole("region", { name: "2 pagos sin hora" });
  await expect(notice).toBeVisible();
  const item = (name: string) =>
    notice.getByRole("listitem").filter({ hasText: `${name} pagó` });
  await expect(item("Sin Hora")).toContainText("Corte de pelo + Lavado · ");
  await expect(item("Sin Hora")).toContainText(
    "cliente@test.local · +56 9 1111 2222",
  );
  // Lo devuelto sale solo en el que tiene una devolución
  await expect(
    item("Sin Hora Devuelto").getByText("Ya se le devolvieron $1.000"),
  ).toBeVisible();
  await expect(item("Sin Hora").getByText("Ya se le devolvieron")).toHaveCount(
    0,
  );

  // Pide confirmar: si se arrepiente, no se marca
  const resolve = item("Sin Hora").getByRole("button", {
    name: "Marcar como resuelto",
  });
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toBe(
      "¿Ya le devolviste el pago a Sin Hora o le diste otra hora? El aviso dejará de aparecer.",
    );
    return dialog.dismiss();
  });
  await resolve.click();
  await expect(notice).toBeVisible();
  expect(resolves).toHaveLength(0);

  // Si falla, lo dice y el pago sigue en el aviso
  page.once("dialog", (dialog) => dialog.accept());
  await resolve.click();
  await expect(page.getByText("No se pudo marcar como resuelto")).toBeVisible();
  await expect(item("Sin Hora")).toBeVisible();
  expect(resolves).toEqual([
    expect.stringContaining("/api/agenda/unmatched/e2e-sin-hora-1/resolve"),
  ]);
});

// Un pedido cancelado antes de que llegara el pago (docs/plan-cobro-pedidos.md,
// 4b): va en el mismo aviso, con los productos en vez de la hora
test("el aviso con un pago sin pedido", async ({ page }) => {
  await loginAsDemo(page);
  await fakeAgenda(page);
  const order: UnmatchedPayment = {
    id: "e2e-sin-pedido",
    kind: "order",
    amount: 5000,
    refundedAmount: 0,
    paidAt: new Date().toISOString(),
    customer: { name: "Sin Pedido", email: "pide@test.local", phone: null },
    products: [
      { name: "Shampoo sin sulfatos", quantity: 2 },
      { name: "Cera mate", quantity: 1 },
    ],
  };
  let list: UnmatchedPayment[] = [
    unmatched("e2e-sin-hora-1", "Sin Hora", 0),
    order,
  ];
  await page.route(/\/api\/agenda\/unmatched$/, (route) =>
    route.fulfill({ json: list }),
  );
  await page.goto(`/dashboard/agenda?date=${DATE}`);

  const notice = page.getByRole("region", {
    name: "2 pagos sin hora o sin pedido",
  });
  await expect(notice).toContainText(
    "cuando la hora ya no estaba o el pedido ya se había cancelado",
  );
  const item = notice
    .getByRole("listitem")
    .filter({ hasText: "Sin Pedido pagó" });
  await expect(item).toContainText(
    "Pedido: Shampoo sin sulfatos × 2, Cera mate × 1",
  );
  await expect(item).toContainText("pide@test.local");
  page.once("dialog", (dialog) => {
    expect(dialog.message()).toBe(
      "¿Ya le devolviste el pago a Sin Pedido? El aviso dejará de aparecer.",
    );
    return dialog.dismiss();
  });
  await item.getByRole("button", { name: "Marcar como resuelto" }).click();

  // Solo de pedidos
  list = [order];
  await page.reload();
  await expect(
    page.getByRole("region", { name: "Un pago sin pedido" }),
  ).toContainText(
    "Pagaron con Mercado Pago un pedido que ya se había cancelado",
  );
});
