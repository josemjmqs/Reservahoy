import { expect, test } from "@playwright/test";
import { bookFirstSlot, openSlots, workdayFrom } from "./helpers";
import { bookingIn, fakeBooking, PAY_TOKEN } from "./payment-states";

// El cliente cancela con el enlace privado de su reserva, sin cuenta, y la hora
// vuelve a quedar libre. "Lavado y peinado" lo hace una sola profesional, así
// que mientras la reserva existe esa hora no se ofrece a nadie más.
test("el cliente cancela con su enlace y la hora vuelve a quedar libre", async ({
  page,
}) => {
  const choice = {
    category: "Pelo",
    service: "Lavado y peinado",
    date: workdayFrom(11),
  };
  const time = await bookFirstSlot(page, {
    ...choice,
    customer: `Cancela E2E ${Date.now().toString(36)}`,
  });

  // Desde la confirmación, abre su reserva
  await page.getByRole("link", { name: "Abrir mi reserva" }).click();
  await expect(page.getByRole("heading", { name: "Tu reserva" })).toBeVisible();
  await expect(page.getByText("Lavado y peinado")).toBeVisible();
  await expect(page.getByText(time)).toBeVisible();
  // El día con mayúscula solo al inicio ("Sábado, 9 de enero")
  await expect(
    page.getByText(/^[A-ZÁÉÍÓÚ][a-záéíóú]+, \d{1,2} de [a-z]+$/),
  ).toBeVisible();
  // La dirección del negocio (la del seed), con su enlace a Google Maps
  await expect(
    page.getByRole("link", { name: "Av. Providencia 1234, Providencia" }),
  ).toHaveAttribute("href", /^https:\/\/www\.google\.com\/maps\/search\//);
  // El teléfono del negocio (un celular) abre WhatsApp
  await expect(
    page.getByRole("link", { name: "WhatsApp +56 9 1234 5678" }),
  ).toHaveAttribute("href", "https://wa.me/56912345678");
  const manageUrl = page.url();

  // Mientras está reservada, esa hora no se ofrece
  expect(await openSlots(page, choice)).not.toContain(time);

  // Hasta cuándo puede cancelar: el negocio demo tiene el plazo por defecto,
  // 2 horas antes de la hora
  const [h, m] = time.split(":").map(Number);
  const until = `${String((h + 22) % 24).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  await page.goto(manageUrl);
  await expect(
    page.getByText(new RegExp(`^Puedes cancelarla hasta el [a-záéíóú]+ \\d{1,2} de [a-z]+ a las ${until}\\.$`)),
  ).toBeVisible();

  // Cancela (acepta el "¿Seguro?")
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Cancelar reserva" }).click();
  await expect(page.getByText("Cancelada")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Cancelar reserva" }),
  ).toHaveCount(0);

  // La hora vuelve a estar disponible
  expect(await openSlots(page, choice)).toContain(time);
});

// Fuera del plazo del negocio la página no ofrece cancelar y dice que hable
// con el negocio (el backend responde 409: manage.service.int-spec.ts). Con la
// API simulada, porque una reserva real dentro de las próximas 2 horas
// depende de la hora a la que corre la prueba
test("fuera del plazo para cancelar, la reserva dice que se hable con el negocio", async ({
  page,
}) => {
  const cancelButton = page.getByRole("button", { name: "Cancelar reserva" });

  // Empieza en una hora y el negocio deja cancelar hasta 2 horas antes
  await fakeBooking(page, bookingIn(60, 120));
  await page.goto(`/reserva/${PAY_TOKEN}`);
  await expect(
    page.getByText(
      "Ya no se puede cancelar por el enlace: si necesitas cancelarla, comunícate con Peluquería Demo.",
    ),
  ).toBeVisible();
  await expect(cancelButton).toHaveCount(0);
  await expect(page.getByText("Puedes cancelarla hasta")).toHaveCount(0);
  // El teléfono del negocio, también bajo el aviso
  await expect(
    page.getByRole("link", { name: "WhatsApp +56 9 1234 5678" }),
  ).toHaveCount(2);

  // Un negocio que no deja cancelar con el enlace, aunque falten días
  await fakeBooking(page, bookingIn(3 * 24 * 60, null));
  await page.goto(`/reserva/${PAY_TOKEN}`);
  await expect(
    page.getByText(
      "Las reservas no se cancelan por el enlace: si necesitas cancelarla, comunícate con Peluquería Demo.",
    ),
  ).toBeVisible();
  await expect(cancelButton).toHaveCount(0);

  // Dentro del plazo: hasta cuándo, y el botón
  await fakeBooking(page, bookingIn(3 * 24 * 60, 120));
  await page.goto(`/reserva/${PAY_TOKEN}`);
  await expect(page.getByText(/^Puedes cancelarla hasta el /)).toBeVisible();
  await expect(cancelButton).toBeVisible();

  // Una por pagar se cancela aunque esté dentro del plazo, sin "hasta cuándo"
  // (ya dice hasta cuándo pagar)
  await fakeBooking(page, bookingIn(60, 120, { unpaid: true }));
  await page.goto(`/reserva/${PAY_TOKEN}`);
  await expect(page.getByText("Por pagar ahora")).toBeVisible();
  await expect(cancelButton).toBeVisible();
  await expect(page.getByText("Puedes cancelarla hasta")).toHaveCount(0);
  await expect(page.getByText("Ya no se puede cancelar")).toHaveCount(0);
});
