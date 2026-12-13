import { expect, request, test } from "@playwright/test";
import { newBookingsRadios } from "./helpers";

// La puerta de entrada de un negocio nuevo: se registra, entra a su panel y,
// hasta confirmar su correo, su página pública no recibe reservas
test("un negocio nuevo se registra y queda esperando confirmar su correo", async ({
  page,
}) => {
  const run = Date.now().toString(36);
  const email = `nuevo-${run}@test.local`;
  const slug = `nuevo-${run}`;

  await page.goto("/register");
  await page.getByPlaceholder("Tu nombre").fill("Dueña Nueva");
  await page.getByPlaceholder("Correo").fill(email);
  await page.getByPlaceholder("Contraseña").fill("password123");
  await page.getByPlaceholder("Nombre del negocio").fill(`Taller ${run}`);
  await page.getByPlaceholder("Link de tu negocio").fill(slug);
  // Ve cómo queda su link antes de crear la cuenta
  await expect(page.getByText(`reservahoy.cl/${slug}`)).toBeVisible();
  // El rubro se elige siempre: sin él, el formulario no se envía
  const kind = page.getByRole("combobox", { name: "Rubro del negocio" });
  await expect(kind).toHaveValue("");
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(page).toHaveURL(/\/register$/);
  expect(
    await kind.evaluate((el: HTMLSelectElement) => el.validity.valid),
  ).toBe(false);
  await kind.selectOption({ label: "Mecánico" });
  await page.getByRole("button", { name: "Crear cuenta" }).click();

  // Entra a su panel, con el aviso para confirmar el correo
  await page.waitForURL("**/dashboard/**");
  await expect(page.getByText(`Taller ${run}`)).toBeVisible();
  await expect(page.getByText("Confirma tu correo")).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();

  // Sin equipo, el correo de reservas nuevas es recibirlo o no (con equipo
  // elige entre todas, las suyas o ninguna: staff-panel.spec.ts)
  await page.getByRole("link", { name: "Ajustes" }).click();
  // El rubro que eligió al registrarse
  await expect(page.getByRole("combobox", { name: "Rubro" })).toHaveValue(
    "MECHANIC",
  );
  await expect(newBookingsRadios(page)).toHaveCount(2);
  await expect(page.getByRole("radio", { name: /^Recibir/ })).toBeChecked();
  await expect(page.getByRole("radio", { name: /^No recibir/ })).toBeVisible();

  // Su página pública existe, pero todavía no acepta reservas
  await page.goto(`/${slug}`);
  await expect(
    page.getByRole("heading", { name: `Taller ${run}` }),
  ).toBeVisible();
  await expect(page.getByText("todavía no recibe reservas")).toBeVisible();

  // Un segundo registro con el mismo nombre de página se rechaza con un mensaje
  // claro. Va directo a la API con otra IP: registrarse tiene un límite de 5 por
  // minuto y así la prueba se puede repetir seguido
  const api = await request.newContext({
    baseURL: process.env.E2E_API_URL ?? "http://localhost:3000",
    extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.20" },
  });
  const duplicate = await api.post("/auth/register", {
    data: {
      name: "Otra persona",
      email: `otro-${run}@test.local`,
      password: "password123",
      businessName: "Otro taller",
      slug,
    },
  });
  expect(duplicate.status()).toBe(409);
  expect((await duplicate.json()).message).toBe("Ese slug ya está en uso");
  await api.dispose();
});

// La ayuda del link (el "i" dentro del campo) se abre y se cierra sin tapar el
// link en vivo: con Escape, al tocar fuera o el campo y con el mismo botón;
// tocar dentro de ella no la cierra. Sin crear la cuenta
test("la ayuda del link al registrarse se abre y se cierra", async ({
  page,
}) => {
  await page.goto("/register");
  const info = page.getByRole("button", { name: "Información sobre el link" });
  const note = page.getByRole("note");
  const slugField = page.getByPlaceholder("Link de tu negocio");
  const link = page.locator("#slug-link");

  // Mientras el campo está vacío, el link de ejemplo
  await expect(link).toHaveText("reservahoy.cl/tu-negocio");
  await expect(note).toBeHidden();
  await expect(info).toHaveAttribute("aria-expanded", "false");

  await info.click();
  await expect(info).toHaveAttribute("aria-expanded", "true");
  await expect(note).toBeVisible();
  await expect(note).toHaveAttribute("id", "slug-info");
  await expect(note).toContainText("Crea el link de tu negocio.");
  await expect(note).toContainText(
    "Usa solo letras minúsculas, números y guiones.",
  );
  await expect(note).toContainText("Si escribes taller-perez, tu link será:");
  await expect(note).not.toContainText("Por ejemplo");
  await expect(note).toContainText("reservahoy.cl/taller-perez");

  // Escape la cierra
  await page.keyboard.press("Escape");
  await expect(note).toBeHidden();
  await expect(info).toHaveAttribute("aria-expanded", "false");

  // Tocar el campo la cierra, para escribir viendo el link
  await info.click();
  await expect(note).toBeVisible();
  await slugField.click();
  await expect(note).toBeHidden();

  // Tocar dentro de ella no la cierra; el mismo botón sí
  await info.click();
  await note.getByText("Crea el link de tu negocio.").click();
  await expect(note).toBeVisible();
  await info.click();
  await expect(note).toBeHidden();

  // Tocar otra parte de la página también la cierra
  await info.click();
  await page.getByPlaceholder("Nombre del negocio").click();
  await expect(note).toBeHidden();

  // El link se escribe en minúsculas y con guiones en vez de espacios
  await slugField.fill("Mi Taller");
  await expect(slugField).toHaveValue("mi-taller");
  await expect(link).toHaveText("reservahoy.cl/mi-taller");
});
