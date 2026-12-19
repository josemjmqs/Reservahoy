import { expect, test } from "@playwright/test";
import { loginAsDemo } from "./helpers";

// La prueba pasa el negocio demo a Estética: al final vuelve a peluquería,
// aunque falle
test.afterEach(async ({ page }) => {
  await page.request.patch("/api/business", { data: { kind: "HAIR" } });
});

// La duración total puede ser un rango ("2 a 3 días"): informativa para el
// cliente, la agenda sigue bloqueando solo el tiempo de atención
test("la duración total se puede indicar como rango y quitar al editar", async ({
  page,
}) => {
  const name = `Rango E2E ${Date.now().toString(36)}`;
  await loginAsDemo(page);
  // El negocio demo es una peluquería, que tiene solo tiempo de atención
  // (kindFeatures.totalDuration)
  await page.request.patch("/api/business", { data: { kind: "BEAUTY" } });
  await page.goto("/dashboard/services");
  await page.getByRole("button", { name: "Nuevo servicio" }).click();

  const form = page.locator("form").filter({ hasText: "Nuevo servicio" });
  await form.getByRole("textbox", { name: /^Nombre/ }).fill(name);
  await form.getByRole("spinbutton", { name: /Tiempo de atención/ }).fill("30");
  await form.getByRole("spinbutton", { name: /Duración total/ }).fill("2");
  await form
    .getByRole("combobox", { name: "Unidad", exact: true })
    .selectOption("días");
  await form.getByRole("checkbox", { name: /Es un rango/ }).check();
  await form.getByRole("spinbutton", { name: "Hasta" }).fill("3");
  await form
    .getByRole("combobox", { name: "Unidad del máximo" })
    .selectOption("días");
  await form.getByRole("button", { name: "Agregar" }).click();

  const row = page.getByRole("listitem").filter({ hasText: name });
  await expect(row).toContainText("total 2 a 3 días");

  try {
    // La página pública recibe el máximo
    const res = await page.request.get("/api/public/demo-peluqueria");
    const pub = (await res.json()) as {
      services: { name: string; totalMin: number; totalMaxMin: number }[];
    };
    const s = pub.services.find((x) => x.name === name);
    expect([s?.totalMin, s?.totalMaxMin]).toEqual([2880, 4320]);

    // Al editar abre como rango; desmarcarlo lo deja en un solo valor
    await row.getByRole("button", { name: "Editar" }).click();
    const editing = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: "Guardar" }) });
    const isRange = editing.getByRole("checkbox", { name: /Es un rango/ });
    await expect(isRange).toBeChecked();
    await expect(
      editing.getByRole("spinbutton", { name: "Hasta" }),
    ).toHaveValue("3");
    await isRange.uncheck();
    await expect(
      editing.getByRole("spinbutton", { name: "Hasta" }),
    ).toHaveCount(0);
    await editing.getByRole("button", { name: "Guardar" }).click();
    await expect(row).toContainText("total 2 días");
    await expect(row).not.toContainText("a 3 días");
  } finally {
    // El negocio demo queda como estaba: el servicio de prueba se desactiva
    await page.reload();
    await row.getByRole("button", { name: "Desactivar" }).click();
    await expect(row).toContainText("Desactivado");
  }
});
