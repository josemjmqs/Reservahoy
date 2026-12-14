import { expect, test, type Page } from "@playwright/test";

// Demos de solo lectura, una por rubro (las mismas de producción, que el seed
// crea en /demo, /demo-canchas, …): se entra sin contraseña desde /login
// eligiendo el rubro, se puede recorrer todo, pero el backend rechaza cualquier
// cambio y la página pública no guarda reservas. POST /auth/demo tiene un
// límite de 10 por minuto y todo lo de aquí sale del navegador con la misma
// IP: entre las tres pruebas del panel entran 9 veces

const DEMO_SLUG = "demo";
const READ_ONLY =
  /Es una cuenta de demostración: puedes recorrer todo, pero los cambios no se guardan/;

test("se entra al panel de demostración sin contraseña y no se puede cambiar nada", async ({
  page,
}) => {
  // La peluquería (/demo, la de siempre) es la que viene elegida
  await page.goto("/login");
  await expect(page.getByLabel("Rubro del negocio de ejemplo")).toHaveValue(
    "HAIR",
  );
  await page
    .getByRole("button", { name: "Ver el panel de demostración" })
    .click();
  await page.waitForURL("**/dashboard/agenda");
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible();
  await expect(
    page.locator("p", { hasText: "Panel de demostración" }),
  ).toContainText("la dueña");
  await expect(page.getByLabel("Rubro de la demostración")).toHaveValue("HAIR");

  // Lo que no es lectura se rechaza en el backend, en cualquier ruta
  for (const [method, path, data] of [
    ["PATCH", "/api/business", { name: "Otro nombre" }],
    ["POST", "/api/services", { name: "Nuevo", durationMin: 30 }],
    ["PATCH", "/api/settings", { newBookings: "NONE" }],
    [
      "POST",
      "/api/support",
      { kind: "QUESTION", message: "Hola, una pregunta larga" },
    ],
    ["POST", "/api/payments/connect/start", {}],
    ["POST", "/api/payments/connect", { code: "TG-x", state: "a".repeat(64) }],
  ] as const) {
    const res = await page.request.fetch(path, { method, data });
    expect(res.status(), `${method} ${path}`).toBe(403);
    expect(await res.json()).toMatchObject({ code: "DEMO_READ_ONLY" });
  }

  // En pantalla: guardar los datos del negocio muestra el aviso y no cambia nada
  await page.getByRole("link", { name: "Ajustes" }).click();
  const name = page.getByLabel("Nombre del negocio");
  await expect(name).toHaveValue("Peluquería Demo");
  await name.fill("Nombre cambiado");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByText(READ_ONLY)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Nombre del negocio")).toHaveValue(
    "Peluquería Demo",
  );

  // Se puede ver el panel del profesional
  await page.getByRole("button", { name: "Ver como profesional" }).click();
  await page.waitForURL("**/dashboard/agenda");
  await expect(
    page.locator("p", { hasText: "Panel de demostración" }),
  ).toContainText("un profesional");
  await expect(page.getByRole("link", { name: "Servicios" })).toHaveCount(0);

  // Cerrar sesión funciona (no es un cambio del negocio)
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await page.waitForURL("**/login");
});

// Lo que el panel dice de quién entró: el rol y el negocio
async function membership(page: Page) {
  return (await (await page.request.get("/api/auth/me")).json()).membership;
}

// Entra desde /login al panel demo del rubro elegido
async function enterFromLogin(page: Page, label: string) {
  await page.goto("/login");
  await page.getByLabel("Rubro del negocio de ejemplo").selectOption({ label });
  await page
    .getByRole("button", { name: "Ver el panel de demostración" })
    .click();
  await page.waitForURL("**/dashboard/agenda");
}

test("cambiar de cuenta en la demo de canchas se queda en canchas, con recepción", async ({
  page,
}) => {
  await enterFromLogin(page, "Canchas");
  const banner = page.locator("p", { hasText: "Panel de demostración" });
  await expect(banner).toContainText("como el dueño");
  await expect(page.getByLabel("Rubro de la demostración")).toHaveValue(
    "COURTS",
  );

  // La otra cuenta de canchas es recepción, del mismo negocio (antes la
  // franja no mandaba el rubro y llevaba a la peluquería)
  await page.getByRole("button", { name: "Ver como recepción" }).click();
  await expect(banner).toContainText("como recepción");
  expect(await membership(page)).toMatchObject({
    role: "RECEPTION",
    business: { slug: "demo-canchas", kind: "COURTS" },
  });
  await expect(page.getByRole("link", { name: "Arriendos" })).toHaveCount(0);

  // Y de vuelta al dueño, también en canchas
  await page.getByRole("button", { name: "Ver como dueño" }).click();
  await expect(banner).toContainText("como el dueño");
  expect(await membership(page)).toMatchObject({
    role: "OWNER",
    business: { slug: "demo-canchas", kind: "COURTS" },
  });
  await expect(page.getByRole("link", { name: "Arriendos" })).toBeVisible();

  // Se arrienda la pelota: es un producto (no ocupa una cancha), con los
  // textos de canchas (lib/vocabulary.ts)
  await page.getByRole("link", { name: "Arriendos" }).click();
  await page.getByRole("link", { name: "Productos" }).click();
  await page.waitForURL("**/dashboard/services/products");
  await expect(page.getByText("Arriendo de pelota")).toBeVisible();
  await expect(
    page.getByText(/lo que arriendas o vendes junto con la cancha/),
  ).toBeVisible();
});

test("la franja pasa a la demo de otro rubro con la misma cuenta", async ({
  page,
}) => {
  await enterFromLogin(page, "Dentista");
  const banner = page.locator("p", { hasText: "Panel de demostración" });
  const kind = page.getByLabel("Rubro de la demostración");
  await expect(banner).toContainText("como la dueña");
  expect(await membership(page)).toMatchObject({
    role: "OWNER",
    business: { slug: "demo-dentista", name: "Clínica Dental Demo" },
  });

  // Como dueño, al taller
  await kind.selectOption({ label: "Mecánico" });
  await expect(banner).toContainText("como el dueño");
  await expect(kind).toHaveValue("MECHANIC");
  expect(await membership(page)).toMatchObject({
    role: "OWNER",
    business: { slug: "demo-mecanico", name: "Taller Mecánico Demo" },
  });

  // Como la otra cuenta (un profesional), a estética: sigue como profesional
  await page.getByRole("button", { name: "Ver como profesional" }).click();
  await expect(banner).toContainText("como un profesional");
  await kind.selectOption({ label: "Estética" });
  await expect(kind).toHaveValue("BEAUTY");
  await expect(banner).toContainText("como un profesional");
  expect(await membership(page)).toMatchObject({
    role: "STAFF",
    business: { slug: "demo-estetica", name: "Estética Demo" },
  });
});

test("la portada lleva a la página de ejemplo de cada rubro", async ({
  page,
}) => {
  await page.goto("/");
  const button = page.getByRole("button", { name: "Ver una página de ejemplo" });
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");

  // Un enlace por demo, a su página pública (/demo sigue siendo la peluquería)
  for (const [name, href] of [
    ["Barbería y peluquería", "/demo"],
    ["Estética", "/demo-estetica"],
    ["Dentista", "/demo-dentista"],
    ["Mecánico", "/demo-mecanico"],
    ["Canchas", "/demo-canchas"],
  ]) {
    await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute(
      "href",
      href,
    );
  }

  // Se cierra con Esc y tocando fuera
  await page.keyboard.press("Escape");
  await expect(page.getByRole("link", { name: "Canchas", exact: true })).toHaveCount(0);
  await button.click();
  await page.getByRole("heading", { level: 1 }).click();
  await expect(page.getByRole("link", { name: "Canchas", exact: true })).toHaveCount(0);

  await button.click();
  await page.getByRole("link", { name: "Canchas", exact: true }).click();
  await page.waitForURL("**/demo-canchas");
  await expect(
    page.getByRole("heading", { name: "Complejo Deportivo Demo" }),
  ).toBeVisible();
  await expect(page.getByText("Negocio de demostración.")).toBeVisible();
  // La de canchas se muestra con el estilo Vitrina (su logo, una foto de una
  // cancha, solo se ve con R2_PUBLIC_URL: en CI no)
  await expect(page.locator("[data-public-style]")).toHaveAttribute(
    "data-public-style",
    "showcase",
  );
});

test("la página pública de la demo deja probar la reserva sin guardarla", async ({
  page,
}) => {
  await page.goto(`/${DEMO_SLUG}`);
  await expect(page.getByText("Negocio de demostración.")).toBeVisible();

  // abre Pelo (la que parte abierta es la primera)
  await page.getByRole("button", { name: /^Pelo/ }).click();
  await page
    .getByRole("button", { name: "Seleccionar Color completo", exact: true })
    .click();
  // Una fecha lejos de hoy, para que haya horas libres a cualquier hora del día
  const date = new Date(Date.now() + 9 * 86_400_000);
  if (date.getDay() === 0) date.setDate(date.getDate() + 1);
  await page.getByLabel("Otra fecha").fill(date.toLocaleDateString("en-CA"));
  await page
    .getByRole("button", { name: /^\d{1,2}:\d{2}/ })
    .first()
    .click();
  await page.getByLabel("Nombre").fill("Visita de prueba");
  await page.getByLabel("Correo").fill("visita@ejemplo.cl");
  await page.getByRole("button", { name: "Confirmar reserva" }).click();

  await expect(
    page.getByText(/Es un negocio de demostración: la reserva no se guarda/),
  ).toBeVisible();
  await expect(page.getByText("¡Reserva confirmada!")).toHaveCount(0);
});

test("la página pública de la demo de canchas muestra la pelota; un negocio de verdad, todavía no", async ({
  page,
}) => {
  // Un solo arriendo y, debajo, el producto para llevar con la cancha, solo
  // para mirar: todavía no se suma a la reserva (DemoProducts)
  await page.goto("/demo-canchas");
  await expect(
    page.getByRole("button", {
      name: "Seleccionar Arriendo de cancha de futbolito",
    }),
  ).toHaveCount(1);
  const products = page.getByRole("region", {
    name: "Para llevar con tu arriendo",
  });
  await expect(products.getByRole("listitem")).toHaveCount(1);
  await expect(products).toContainText("Arriendo de pelota");
  await expect(products).toContainText("$2.000");
  await expect(products).toContainText("Pronto podrás sumarlos a tu reserva.");

  // ejemplo-canchas (el seed) tiene la misma pelota, pero no es una demo: su
  // cliente vería algo que no puede pedir
  await page.goto("/ejemplo-canchas");
  await expect(page.getByText("Arriendo de cancha de futbolito")).toBeVisible();
  await expect(page.getByText("Arriendo de pelota")).toHaveCount(0);
});
