import { expect, test, type Page } from "@playwright/test";
import {
  DEMO,
  loginAsDemo,
  loginAsReception,
  loginAsStaff,
  openSlots,
  slotButtons,
  workdayFrom,
} from "./helpers";

// El plazo para cancelar con el enlace (docs/plan-cancelacion.md, 1b): el
// dueño lo elige en Ajustes y el formulario de reserva lo dice antes de
// reservar. Cambia el negocio demo y lo deja como estaba (2 horas)

const choice = {
  category: "Pelo",
  service: "Lavado y peinado",
  date: workdayFrom(12),
};

// Hasta el formulario de "Tus datos", sin reservar
async function openForm(page: Page) {
  await openSlots(page, choice);
  await slotButtons(page).first().click();
  await expect(page.getByLabel("Nombre")).toBeVisible();
}

const restore = (page: Page) =>
  page.request.patch("/api/business", { data: { cancelNoticeMinutes: 120 } });

test("el dueño elige el plazo para cancelar y el formulario lo dice", async ({
  page,
}) => {
  await loginAsDemo(page);
  try {
    await page.goto("/dashboard/settings");
    const select = page.getByLabel("Los clientes pueden cancelar con su enlace");
    await expect(select).toHaveValue("120");
    await expect(select.locator("option")).toHaveText([
      "Hasta que empieza la hora",
      "Hasta 2 horas antes",
      "Hasta 12 horas antes",
      "Hasta 24 horas antes",
      "Hasta 48 horas antes",
      "No pueden: solo hablando con el negocio",
    ]);

    // Se guarda al elegir, mandando solo el plazo
    const patch = page.waitForRequest(
      (r) => r.url().endsWith("/api/business") && r.method() === "PATCH",
    );
    await select.selectOption({ label: "Hasta 24 horas antes" });
    expect((await patch).postDataJSON()).toEqual({ cancelNoticeMinutes: 1440 });
    await expect(page.getByText("Guardado.")).toBeVisible();
    await page.reload();
    await expect(select).toHaveValue("1440");

    await openForm(page);
    await expect(
      page.getByText(
        "Puedes cancelar hasta 24 horas antes con el enlace que te enviaremos.",
      ),
    ).toBeVisible();

    // Sin cancelar con el enlace
    await page.goto("/dashboard/settings");
    await select.selectOption({
      label: "No pueden: solo hablando con el negocio",
    });
    await expect(page.getByText("Guardado.")).toBeVisible();
    await openForm(page);
    await expect(
      page.getByText(
        `Esta reserva no se puede cancelar con el enlace: para cancelarla, comunícate con Peluquería Demo.`,
      ),
    ).toBeVisible();
  } finally {
    await restore(page);
  }
});

// Una hora que ya está dentro del plazo: con la respuesta de la página pública
// cambiada a un plazo de 30 días (no es una opción de Ajustes, pero así
// cualquier hora libre queda dentro, sin depender de la hora a la que corre)
test("si la hora elegida ya está dentro del plazo, avisa que no podrá cancelarla con el enlace", async ({
  page,
}) => {
  await page.route(`**/api/public/${DEMO.slug}`, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, cancelNoticeMinutes: 30 * 24 * 60 },
    });
  });
  await openForm(page);
  await expect(
    page.getByText(
      `Como falta poco para esta hora, no podrás cancelarla con el enlace: para cancelarla, comunícate con Peluquería Demo.`,
    ),
  ).toBeVisible();
});

test("el profesional y recepción no ven el plazo para cancelar", async ({
  page,
}) => {
  for (const login of [loginAsStaff, loginAsReception]) {
    await login(page);
    await page.goto("/dashboard/settings");
    await expect(page.getByRole("heading", { name: "Ajustes" })).toBeVisible();
    await expect(page.getByText("Notificaciones")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Cancelaciones" }),
    ).toHaveCount(0);
  }
});
