import { expect, test } from "@playwright/test";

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

test("solo el panel y el login enlazan el manifest", async ({ request }) => {
  // El HTML que manda el servidor: el panel lo enlaza aunque no haya sesión
  // (después lleva al login en el navegador)
  for (const path of ["/dashboard/agenda", "/login"]) {
    const html = await (await request.get(path)).text();
    expect(html, path).toContain('rel="manifest" href="/panel.webmanifest"');
  }
  for (const path of ["/demo-peluqueria", "/", "/register"]) {
    const html = await (await request.get(path)).text();
    expect(html, path).not.toContain('rel="manifest"');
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
