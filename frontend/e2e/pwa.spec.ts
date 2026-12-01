import { expect, test, type Page } from "@playwright/test";
import { loginAsDemo, loginAsStaff } from "./helpers";

// El panel se instala como app (PWA) con public/panel.webmanifest, que solo
// enlazan el panel y /login (lib/panel-app.ts): agregar a inicio la página de
// un negocio no debe instalar el panel

const MANIFEST = 'link[rel="manifest"]';

test("el manifest del panel abre la Agenda como app, con sus íconos", async ({
  request,
}) => {
  const res = await request.get("/panel.webmanifest");
  expect(res.ok()).toBe(true);
  expect(res.headers()["content-type"]).toContain("application/manifest+json");
  const manifest = await res.json();
  expect(manifest).toMatchObject({
    name: "Reservahoy",
    start_url: "/dashboard/agenda",
    scope: "/",
    display: "standalone",
    lang: "es",
  });
  const purposes = manifest.icons.map((i: { purpose: string }) => i.purpose);
  expect(purposes).toEqual(expect.arrayContaining(["any", "maskable"]));
  for (const icon of manifest.icons as { src: string }[]) {
    expect((await request.get(icon.src)).ok(), icon.src).toBe(true);
  }
});

test("solo el panel y el login enlazan el manifest y se abren como app en iPhone", async ({
  request,
}) => {
  // El HTML que manda el servidor: el panel lo enlaza aunque no haya sesión
  // (después lleva al login en el navegador)
  for (const path of ["/dashboard/agenda", "/login"]) {
    const html = await (await request.get(path)).text();
    expect(html, path).toContain('rel="manifest" href="/panel.webmanifest"');
    expect(html, path).toContain(
      '<meta name="apple-mobile-web-app-title" content="Reservahoy"/>',
    );
    expect(html, path).toContain(
      '<meta name="apple-mobile-web-app-status-bar-style" content="default"/>',
    );
    expect(html, path).toContain('<meta name="theme-color" content="#ffffff"/>');
    // El viewport del panel se suma al de app/layout.tsx, no lo reemplaza
    expect(html, path).toContain("viewport-fit=cover");
  }
  // La página pública lleva arriba el color del negocio: ni el manifest ni la
  // barra blanca del panel
  for (const path of ["/demo-peluqueria", "/", "/register"]) {
    const html = await (await request.get(path)).text();
    expect(html, path).not.toContain('rel="manifest"');
    expect(html, path).not.toContain("apple-mobile-web-app-title");
    expect(html, path).not.toContain('name="theme-color"');
  }
});

test("Chromium puede instalar el panel desde el login", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "usa el protocolo de Chrome");
  await page.goto("/login");
  await expect(page.locator(MANIFEST)).toHaveAttribute(
    "href",
    "/panel.webmanifest",
  );
  const cdp = await page.context().newCDPSession(page);
  const { errors } = await cdp.send("Page.getAppManifest");
  expect(errors).toEqual([]);
  const { installabilityErrors } = await cdp.send(
    "Page.getInstallabilityErrors",
  );
  expect(installabilityErrors).toEqual([]);
});

// "Instalar la app" en Ajustes (InstallAppCard, lib/install.ts). Se simula el
// teléfono con su navegador (userAgent): en Chromium no se puede usar el
// dispositivo completo de Playwright, que pide WebKit

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";

const installHeading = (page: Page) =>
  page.getByRole("heading", { name: "Instalar la app" });

async function openSettings(page: Page) {
  await page.goto("/dashboard/settings");
  await expect(page.getByRole("heading", { name: "Ajustes" })).toBeVisible();
  // La tarjeta de notificaciones carga después: con ella, la página ya está completa
  await expect(page.getByText("Correo cuando entra una reserva")).toBeVisible();
}

test.describe("en un iPhone", () => {
  test.use({
    userAgent: IPHONE_UA,
    viewport: { width: 280, height: 740 },
    isMobile: true,
    hasTouch: true,
  });

  test("Ajustes muestra cómo agregarla a inicio, y que adentro se inicia sesión una vez", async ({
    page,
  }) => {
    await loginAsDemo(page);
    await openSettings(page);
    const card = page.locator("section", { has: installHeading(page) });
    await expect(card).toContainText("Compartir");
    await expect(card).toContainText("Agregar a inicio");
    await expect(card).toContainText("vuelve a iniciar sesión");
    // En iPhone no hay cómo instalar con un botón
    await expect(card.getByRole("button")).toHaveCount(0);
    // Cabe a 280 px (mobile-viewports.spec.ts no la ve: usa el navegador de
    // escritorio, donde la tarjeta no aparece)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(280);
  });

  test("abierta desde el ícono de inicio, no ofrece instalarla", async ({
    page,
  }) => {
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "standalone", { get: () => true }),
    );
    await loginAsDemo(page);
    await openSettings(page);
    await expect(installHeading(page)).toHaveCount(0);
  });
});

test.describe("en Android, sin la ventana de instalar de Chrome", () => {
  test.use({
    userAgent: ANDROID_UA,
    viewport: { width: 360, height: 740 },
    isMobile: true,
    hasTouch: true,
  });

  test("el profesional también ve los pasos del menú", async ({ page }) => {
    await loginAsStaff(page);
    await openSettings(page);
    const card = page.locator("section", { has: installHeading(page) });
    await expect(card).toContainText("Instalar app");
    await expect(card).toContainText("Agregar a la pantalla principal");
  });
});

test("en un computador, el botón Instalar aparece solo si el navegador lo ofrece", async ({
  page,
}) => {
  await loginAsDemo(page);
  await openSettings(page);
  await expect(installHeading(page)).toHaveCount(0);

  // El evento de Chrome, simulado: Chromium sin pantalla no lo manda
  await page.evaluate(() => {
    const e = new Event("beforeinstallprompt", { cancelable: true });
    Object.assign(e, {
      prompt: async () => {
        (window as unknown as { prompted: boolean }).prompted = true;
      },
      userChoice: Promise.resolve({ outcome: "accepted" }),
    });
    window.dispatchEvent(e);
  });
  await page.getByRole("button", { name: "Instalar" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { prompted?: boolean }).prompted),
    )
    .toBe(true);

  await page.evaluate(() => window.dispatchEvent(new Event("appinstalled")));
  await expect(page.getByRole("status")).toContainText("Listo");
});
