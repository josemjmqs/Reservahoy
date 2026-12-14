import { expect, test } from "@playwright/test";
import { closeDb, removeCustomerEmail } from "./db";
import { DEMO, loginAsDemo, workdayFrom } from "./helpers";

// Un cliente sin correo (docs/plan-reservas-panel.md): una reserva anotada
// desde el panel puede no tenerlo. En la Agenda se ve con su teléfono, cancelar
// no ofrece escribirle ni pide motivo y "Completada" la marca directo, sin el
// diálogo del correo. Que no se le escriba lo prueban
// notifications.service.spec.ts y agenda.service.int-spec.ts
const run = Date.now().toString(36);
const customer = `Sin correo E2E ${run}`;

test.afterAll(async () => {
  await closeDb();
});

test("la Agenda muestra a un cliente sin correo con su teléfono y no le escribe", async ({
  page,
}) => {
  await loginAsDemo(page);
  const business = await (
    await page.request.get(`/api/public/${DEMO.slug}`)
  ).json();
  const service = business.services.find(
    (s: { name: string }) => s.name === "Perfilado de barba",
  );
  // Un día al azar: en local quedan las reservas de otras corridas
  let booking: { id: string; startsAt: string } | null = null;
  let date = "";
  for (let days = 60 + Math.floor(Math.random() * 120); !booking; days++) {
    date = workdayFrom(days);
    const { slots } = await (
      await page.request.get(
        `/api/public/${DEMO.slug}/availability?serviceId=${service.id}&date=${date}`,
      )
    ).json();
    if (!slots.length) continue;
    const res = await page.request.post(`/api/public/${DEMO.slug}/bookings`, {
      data: {
        serviceId: service.id,
        startsAt: slots[0],
        name: customer,
        email: `e2e-sin-correo-${run}@ejemplo.cl`,
        phone: "+56933334444",
      },
    });
    expect(res.status()).toBe(201);
    booking = await res.json();
  }
  await removeCustomerEmail(booking.id);

  await page.goto(`/dashboard/agenda?date=${date}`);
  const card = page.getByRole("listitem").filter({ hasText: customer });
  await expect(card).toContainText(`${customer} · +56933334444`);
  await expect(card).not.toContainText("@");

  // Cancelar: no hay correo al que avisar ni motivo que pedir
  await card.getByRole("button", { name: "Cancelar" }).click();
  const dialog = page.getByRole("dialog", { name: "¿Cancelar esta reserva?" });
  await expect(dialog).toContainText(
    "No tiene correo, así que no le escribiremos.",
  );
  await expect(dialog.getByText("Motivo (opcional)")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Volver" }).click();
  await expect(dialog).toBeHidden();

  // "Completada" la marca directo, sin el diálogo del correo
  await card.getByRole("button", { name: "Completada" }).click();
  await expect(
    page.getByRole("dialog", { name: "Avisar que está listo" }),
  ).toBeHidden();
  await expect(card.getByRole("button", { name: "Completada" })).toHaveCount(0);
  await expect(card).toContainText("Completada");
});
