import { expect, test, type Page } from "@playwright/test";
import { closeDb, deleteMember } from "./db";
import { DEMO, loginAsDemo } from "./helpers";

// Equipo: el dueño agrega un profesional y le cambia el nombre y los servicios.
// Los profesionales de prueba se borran al final (e2e/db.ts), así el negocio
// demo queda como estaba

const run = Date.now().toString(36);
const created: string[] = [];

test.afterAll(async () => {
  for (const id of created) await deleteMember(id);
  await closeDb();
});

const card = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ hasText: name });

test("el dueño agrega un profesional, le cambia el nombre y le asigna servicios", async ({
  page,
}) => {
  const name = `E2E Nuevo ${run}`;
  const renamed = `E2E Renombrada ${run}`;
  await loginAsDemo(page);
  await page.goto("/dashboard/team");
  await expect(page.getByRole("heading", { name: "Equipo" })).toBeVisible();

  // Agregar: queda como profesional, sin servicios ni cuenta
  const input = page.getByPlaceholder("Nombre del profesional");
  await input.fill(name);
  const createdRes = page.waitForResponse(
    (r) => r.url().endsWith("/api/members") && r.request().method() === "POST",
  );
  // El del bloque de quienes atienden (el seed también tiene a alguien que no
  // atiende: recepción, con su propio "Agregar")
  await page
    .locator("form")
    .filter({ has: input })
    .getByRole("button", { name: "Agregar" })
    .click();
  const res = await createdRes;
  expect(res.status()).toBe(201);
  const { id } = await res.json();
  created.push(id);
  await expect(input).toHaveValue("");
  const added = card(page, name);
  await expect(added).toContainText("Profesional");
  await expect(added).toContainText("Sin servicios: no recibe reservas");
  await expect(added).toContainText("Sin cuenta");
  await expect(added.getByRole("link", { name: "Horario" })).toHaveAttribute(
    "href",
    `/dashboard/hours?memberId=${id}`,
  );

  // Editar: otro nombre y dos servicios
  await added.getByRole("button", { name: "Editar" }).click();
  const nameField = page.getByLabel("Nombre", { exact: true });
  await expect(nameField).toHaveValue(name);
  await nameField.fill(renamed);
  const color = page.getByRole("checkbox", { name: "Color completo" });
  const barba = page.getByRole("checkbox", { name: "Perfilado de barba" });
  await expect(color).not.toBeChecked();
  await color.check();
  await barba.check();
  const saved = page.waitForResponse(
    (r) =>
      r.url().endsWith(`/api/members/${id}`) &&
      r.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "Guardar" }).click();
  expect((await saved).ok()).toBe(true);
  await expect(card(page, renamed)).toContainText("2 servicios");
  await expect(page.getByText(name)).toHaveCount(0);

  // Queda guardado al recargar
  await page.reload();
  await expect(card(page, renamed)).toContainText("2 servicios");

  // Cancelar no guarda lo que se cambió
  await card(page, renamed).getByRole("button", { name: "Editar" }).click();
  await expect(color).toBeChecked();
  await expect(barba).toBeChecked();
  await barba.uncheck();
  await page.getByLabel("Nombre", { exact: true }).fill(`${renamed} sin guardar`);
  await page.getByRole("button", { name: "Cancelar" }).click();
  await expect(card(page, renamed)).toContainText("2 servicios");
  await expect(page.getByText(`${renamed} sin guardar`)).toHaveCount(0);

  // En la página pública aparece para elegirlo en lo que hace: el "Color
  // completo" del seed lo hacía solo una profesional
  await page.goto(`/${DEMO.slug}`);
  const pelo = page.getByRole("button", { name: /^Pelo/ });
  if ((await pelo.getAttribute("aria-expanded")) === "false") await pelo.click();
  await page
    .getByRole("button", { name: "Seleccionar Color completo", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Sin preferencia", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: renamed, exact: true }),
  ).toBeVisible();
});
