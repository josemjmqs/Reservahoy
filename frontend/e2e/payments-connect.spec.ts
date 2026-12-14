import { expect, test } from "@playwright/test";
import { fakePayments, loginAsDemo, loginAsStaff } from "./helpers";

// "Cobros" en Ajustes y la vuelta de Mercado Pago. En CI no hay claves de
// Mercado Pago: se simula la API de pagos (el backend real, con Mercado Pago
// simulado, está en payments.service.int-spec.ts)

const FORM = "Cómo se paga una reserva";
const COSTS = "Lo que cobra Mercado Pago";

test("sin las claves en el servidor, Cobros no aparece", async ({ page }) => {
  await page.route("**/api/payments/account", (r) =>
    r.fulfill({ json: { available: false, account: null } }),
  );
  await loginAsDemo(page);
  const loaded = page.waitForResponse("**/api/payments/account");
  await page.goto("/dashboard/settings");
  await loaded;
  await expect(page.getByLabel("Nombre del negocio")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cobros" })).toHaveCount(0);
});

test("el dueño conecta, elige cómo se cobra y desconecta", async ({ page }) => {
  const api = await fakePayments(page);
  await page.route("https://auth.mercadopago.cl/**", (r) =>
    r.fulfill({ contentType: "text/html", body: "Autorizar en Mercado Pago" }),
  );
  await loginAsDemo(page);
  await page.goto("/dashboard/settings");
  await expect(page.getByRole("heading", { name: "Cobros" })).toBeVisible();
  await expect(page.getByText(FORM)).toHaveCount(0);

  // Antes de conectar: la comisión y que la protección no cubre servicios,
  // con los enlaces a Mercado Pago aparte para no salir del panel
  await expect(page.getByText(COSTS)).toBeVisible();
  await expect(page.getByText(/3,19 % \+ IVA/)).toBeVisible();
  await expect(page.getByText(/no cubre servicios/)).toBeVisible();
  for (const name of ["ver tarifas", "ver requisitos"]) {
    const link = page.getByRole("link", { name });
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute(
      "href",
      /^https:\/\/www\.mercadopago\.cl\//,
    );
  }

  await page.getByRole("button", { name: "Conectar Mercado Pago" }).click();
  await expect(page.getByText("Autorizar en Mercado Pago")).toBeVisible();

  // Vuelve con el código: lo usa una vez y lo saca de la dirección
  await page.goto("/dashboard/settings/mercadopago?code=TG-1&state=abc");
  await expect(page.getByText(/quedó conectada/)).toBeVisible();
  expect(page.url()).not.toContain("TG-1");
  expect(api.connects).toEqual([{ code: "TG-1", state: "abc" }]);

  await page.getByRole("link", { name: "Ir a Ajustes" }).click();
  await expect(page.getByText(/Cuenta 3895, conectada el/)).toBeVisible();
  await expect(page.getByText(COSTS)).toHaveCount(0);

  // Los permisos que entregó, cerrados hasta que los abre
  await expect(page.getByText(/^Lectura: /)).toBeHidden();
  await page.getByText("Permisos de la conexión").click();
  for (const text of [/^Lectura: /, /^Escritura: /, /^Acceso sin conexión: /]) {
    await expect(page.getByText(text)).toBeVisible();
  }
  await expect(page.getByText(/No consulta tu saldo/)).toBeVisible();
  await expect(
    page.getByRole("radio", { name: /Pago en el local/ }),
  ).toBeChecked();

  await page.getByRole("radio", { name: /Abono/ }).check();
  await page.getByLabel("Porcentaje del abono").fill("25");
  await page
    .getByLabel("Política de devolución")
    .fill("Se devuelve avisando antes.");
  await page.getByRole("button", { name: "Guardar cobros" }).click();
  await expect(page.getByText("Guardado.")).toBeVisible();
  expect(api.patches.at(-1)).toEqual({
    depositPercent: 25,
    paymentPolicy: "Se devuelve avisando antes.",
  });

  // Solo manda lo que cambió
  await page.getByRole("radio", { name: /Pago completo/ }).check();
  await page.getByRole("button", { name: "Guardar cobros" }).click();
  await expect.poll(() => api.patches.at(-1)).toEqual({ depositPercent: 100 });

  // Avisa que solo se cancela la de quien está pagando en ese momento
  let warning = "";
  page.once("dialog", (d) => {
    warning = d.message();
    void d.accept();
  });
  await page.getByRole("button", { name: "Desconectar" }).click();
  await expect
    .poll(() => warning)
    .toContain(
      "Si un cliente está pagando en este momento, esa reserva se cancela",
    );
  await expect(
    page.getByRole("button", { name: "Conectar Mercado Pago" }),
  ).toBeVisible();
});

test("un permiso que no conocemos se muestra con su nombre, y sin permisos lo dice", async ({
  page,
}) => {
  await fakePayments(page, {
    connected: true,
    scopes: ["read", "urn:global:admin:oauth"],
  });
  await loginAsDemo(page);
  await page.goto("/dashboard/settings");
  await page.getByText("Permisos de la conexión").click();
  await expect(page.getByText(/^Lectura: /)).toBeVisible();
  await expect(page.getByText("urn:global:admin:oauth")).toBeVisible();
  await expect(page.getByText(/^Escritura: /)).toHaveCount(0);

  const cases: [string[] | null, string | RegExp][] = [
    [[], "Mercado Pago no informó los permisos de esta conexión."],
    [null, /no nos respondió al consultarlos/],
  ];
  for (const [scopes, text] of cases) {
    // La última simulación registrada es la que responde
    await fakePayments(page, { connected: true, scopes });
    await page.reload();
    await page.getByText("Permisos de la conexión").click();
    await expect(page.getByText(text)).toBeVisible();
  }
});

test("si Mercado Pago rechazó la conexión, pide hacerla de nuevo", async ({
  page,
}) => {
  await fakePayments(page, { connected: true, needsReconnect: true });
  await loginAsDemo(page);
  await page.goto("/dashboard/settings");
  await expect(page.getByText(/ya no acepta la conexión/)).toBeVisible();
  await expect(page.getByText("Permisos de la conexión")).toHaveCount(0);
  // Ya conectó una vez: los costos no tapan el aviso
  await expect(page.getByText(COSTS)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Volver a conectar" }),
  ).toBeVisible();
  await expect(page.getByText(FORM)).toHaveCount(0);
});

test("volver sin autorizar, o con un error, lo explica", async ({ page }) => {
  await loginAsDemo(page);
  await page.goto("/dashboard/settings/mercadopago?error=access_denied");
  await expect(
    page.getByText("No se autorizó la conexión con Mercado Pago."),
  ).toBeVisible();

  await page.route("**/api/payments/connect", (r) =>
    r.fulfill({
      status: 400,
      json: { message: "La conexión venció o ya se usó" },
    }),
  );
  await page.goto("/dashboard/settings/mercadopago?code=TG-1&state=abc");
  await expect(page.getByText("La conexión venció o ya se usó")).toBeVisible();
  await page.getByRole("link", { name: "Volver a Ajustes" }).click();
  await expect(page.getByRole("heading", { name: "Ajustes" })).toBeVisible();
});

test("el profesional no ve Cobros ni puede conectar", async ({ page }) => {
  await loginAsStaff(page);
  await page.goto("/dashboard/settings");
  await expect(page.getByText("Correo cuando entra una reserva")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cobros" })).toHaveCount(0);

  // El backend real lo niega
  const state = "a".repeat(64);
  await page.goto(`/dashboard/settings/mercadopago?code=TG-1&state=${state}`);
  await expect(
    page.getByText("Solo el dueño puede conectar la cuenta de cobros"),
  ).toBeVisible();
});
