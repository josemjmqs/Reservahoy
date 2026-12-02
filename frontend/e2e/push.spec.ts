import { expect, test, type Page } from "@playwright/test";
import {
  closeDb,
  deletePushSubscriptionsByEmail,
  pushSubscriptionsByEmail,
} from "./db";
import { DEMO, loginAsDemo, loginAsStaff, STAFF } from "./helpers";

// "Avisos en este dispositivo" en Ajustes (PushSettings, lib/push.ts). Chromium
// sin pantalla no se puede suscribir a un servicio de push real: PushManager se
// simula con una suscripción guardada en localStorage (sobrevive a recargar).
// El service worker sí es el real (public/sw.js), y se le entrega un push por
// el protocolo de Chrome para ver la notificación que muestra

// El Chromium completo en su modo sin pantalla, no la versión mínima que usa
// Playwright por defecto: esa no deja que el service worker muestre
// notificaciones. Todo el archivo, porque cambiarlo pide otro proceso
test.use({ channel: "chromium" });

const OWNER_EMAIL = DEMO.email;
const STAFF_EMAIL = STAFF.email;

async function fakePushManager(page: Page) {
  await page.addInitScript(() => {
    // Chromium sin pantalla deja las notificaciones en "denied" aunque se
    // otorgue el permiso: se simula que la persona las permitió
    Object.defineProperty(Notification, "permission", { get: () => "granted" });
    Notification.requestPermission = async () => "granted";
    const KEY = "e2e-push-subscription";
    const make = (data: { endpoint: string; key: number[] }) => ({
      endpoint: data.endpoint,
      options: { applicationServerKey: new Uint8Array(data.key).buffer },
      toJSON: () => ({
        endpoint: data.endpoint,
        keys: { p256dh: "BPub_e2e-browser", auth: "auth_e2e" },
      }),
      unsubscribe: async () => {
        localStorage.removeItem(KEY);
        return true;
      },
    });
    PushManager.prototype.getSubscription = async function () {
      const saved = localStorage.getItem(KEY);
      return saved ? (make(JSON.parse(saved)) as unknown as PushSubscription) : null;
    };
    PushManager.prototype.subscribe = async function (options) {
      const data = {
        endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${crypto.randomUUID()}`,
        key: [...new Uint8Array(options!.applicationServerKey as ArrayBuffer)],
      };
      localStorage.setItem(KEY, JSON.stringify(data));
      return make(data) as unknown as PushSubscription;
    };
  });
}

const section = (page: Page) =>
  page.locator("div", { has: page.getByText("Avisos en este dispositivo", { exact: true }) }).last();

async function openSettings(page: Page) {
  await page.goto("/dashboard/settings");
  await expect(page.getByText("Avisos en este dispositivo", { exact: true })).toBeVisible();
}

test.afterAll(async () => {
  await deletePushSubscriptionsByEmail(OWNER_EMAIL);
  await deletePushSubscriptionsByEmail(STAFF_EMAIL);
  await closeDb();
});

test.describe("en Chromium", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "simula PushManager de Chrome");

  test.beforeEach(async ({ page, context, baseURL }) => {
    await deletePushSubscriptionsByEmail(OWNER_EMAIL);
    await context.grantPermissions(["notifications"], { origin: baseURL });
    await fakePushManager(page);
  });

  test("activa y desactiva los avisos, y el backend guarda solo el navegador", async ({ page }) => {
    await loginAsDemo(page);
    await openSettings(page);
    await expect(section(page)).toContainText("sin los datos del cliente");
    await expect(section(page)).toContainText("Desactivados.");

    await section(page).getByRole("button", { name: "Activar avisos" }).click();
    await expect(section(page)).toContainText("Activados en este dispositivo.");
    const saved = await pushSubscriptionsByEmail(OWNER_EMAIL);
    expect(saved).toHaveLength(1);
    expect(saved[0].endpoint).toMatch(/^https:\/\/fcm\.googleapis\.com\/fcm\/send\/e2e-/);
    expect(saved[0].browser).toMatch(/^Chrome \d+$/);

    // Al volver a abrir el panel siguen activos (el panel los renueva)
    await page.reload();
    await expect(section(page)).toContainText("Activados en este dispositivo.");

    await section(page).getByRole("button", { name: "Desactivar" }).click();
    await expect(section(page)).toContainText("Desactivados.");
    expect(await pushSubscriptionsByEmail(OWNER_EMAIL)).toEqual([]);
  });

  // Por ejemplo, porque le quitaron el acceso o restableció la contraseña en
  // otro equipo: el panel no muestra activos unos avisos que no llegan
  test("si el backend ya no los tiene, al abrir el panel se quitan del navegador", async ({ page }) => {
    await loginAsDemo(page);
    await openSettings(page);
    await section(page).getByRole("button", { name: "Activar avisos" }).click();
    await expect(section(page)).toContainText("Activados en este dispositivo.");

    await deletePushSubscriptionsByEmail(OWNER_EMAIL);
    await page.reload();
    await expect(section(page)).toContainText("Desactivados.");
    expect(await page.evaluate(() => localStorage.getItem("e2e-push-subscription"))).toBeNull();
  });

  test("cerrar sesión los quita de este equipo", async ({ page }) => {
    await loginAsDemo(page);
    await openSettings(page);
    await section(page).getByRole("button", { name: "Activar avisos" }).click();
    await expect(section(page)).toContainText("Activados en este dispositivo.");

    await page.getByRole("button", { name: "Cerrar sesión" }).click();
    await page.waitForURL("**/login");
    expect(await pushSubscriptionsByEmail(OWNER_EMAIL)).toEqual([]);
  });

  test("el service worker muestra el aviso con el texto y el enlace que manda el backend", async ({ page }) => {
    await loginAsDemo(page);
    await openSettings(page);
    // El service worker que controla esta página (sw.js hace clients.claim)
    const cdp = await page.context().newCDPSession(page);
    const { targetInfo } = await cdp.send("Target.getTargetInfo");
    let registrationId: string | undefined;
    let status: string | undefined;
    cdp.on("ServiceWorker.workerVersionUpdated", ({ versions }) => {
      const mine = versions.find((v) => v.controlledClients?.includes(targetInfo.targetId));
      if (mine) ({ registrationId, status } = mine);
    });
    await cdp.send("ServiceWorker.enable");
    await section(page).getByRole("button", { name: "Activar avisos" }).click();
    await expect(section(page)).toContainText("Activados en este dispositivo.");
    await expect.poll(() => status).toBe("activated");

    const message = {
      title: "Nueva reserva",
      body: "Corte de pelo · mañana, 10:30",
      url: "/dashboard/agenda?date=2033-01-10",
      tag: "booking-e2e",
    };
    // La entrega de prueba por el protocolo de Chrome a veces se pierde (pasa
    // 1 de cada 5 a 30 veces, aunque el service worker esté "activated"; en el
    // uso real el push llega del servicio de Apple o Google, no por aquí): si
    // no hay notificación, se vuelve a entregar. Con el mismo tag, una entrega
    // repetida reemplaza a la anterior y la prueba exige una sola, exacta
    const deliver = () =>
      cdp.send("ServiceWorker.deliverPushMessage", {
        origin: new URL(page.url()).origin,
        registrationId: registrationId!,
        data: JSON.stringify(message),
      });
    let delivered = 0;
    await expect
      .poll(
        async () => {
          const shown = await page.evaluate(async () => {
            const reg = await navigator.serviceWorker.getRegistration("/dashboard/");
            return (await reg!.getNotifications()).map((n) => ({
              title: n.title,
              body: n.body,
              tag: n.tag,
              data: n.data,
            }));
          });
          if (shown.length === 0 && delivered < 5) {
            delivered++;
            await deliver();
          }
          return shown;
        },
        { intervals: [1500], timeout: 15_000 },
      )
      .toEqual([
        {
          title: message.title,
          body: message.body,
          tag: message.tag,
          data: { url: message.url },
        },
      ]);
  });

  // Si el backend todavía no tiene VAPID_*, no se ofrece algo que daría error
  test("sin las claves en el servidor, el bloque no aparece", async ({ page }) => {
    await page.route("**/api/push/key", (route) =>
      route.fulfill({ json: { publicKey: null } }),
    );
    await loginAsDemo(page);
    await page.goto("/dashboard/settings");
    await expect(page.getByText("Correo cuando entra una reserva")).toBeVisible();
    await expect(page.getByText("Avisos en este dispositivo", { exact: true })).toHaveCount(0);
  });

  test("bloqueados para el sitio, explica dónde permitirlos", async ({ page }) => {
    await page.addInitScript(() =>
      Object.defineProperty(Notification, "permission", { get: () => "denied" }),
    );
    await loginAsDemo(page);
    await openSettings(page);
    await expect(section(page)).toContainText("Bloqueaste los avisos");
    await expect(section(page).getByRole("button")).toHaveCount(0);
  });

  test("con «Ninguna» en el correo avisa que tampoco llegan", async ({ page }) => {
    await loginAsStaff(page);
    await openSettings(page);
    await page.getByRole("radio", { name: "Ninguna" }).check();
    await expect(section(page)).toContainText("tampoco te llegan avisos");
    await page.getByRole("radio", { name: "Solo las que atiendo yo" }).check();
    await expect(section(page)).not.toContainText("tampoco te llegan avisos");
  });
});

test.describe("en un iPhone, sin la app instalada", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
    viewport: { width: 375, height: 740 },
    isMobile: true,
    hasTouch: true,
  });
  test.skip(({ browserName }) => browserName !== "chromium", "simula el navegador del iPhone");

  test("explica que primero hay que instalarla", async ({ page }) => {
    await loginAsDemo(page);
    await openSettings(page);
    await expect(section(page)).toContainText("llegan solo con la app instalada");
    await expect(section(page).getByRole("button")).toHaveCount(0);
  });
});
