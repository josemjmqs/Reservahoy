import { readFileSync } from "fs";
import {
  expect,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";

// Utilidades compartidas por las pruebas e2e (negocio demo del seed)

export const DEMO = {
  slug: "demo-peluqueria",
  email: "demo@reservahoy.local",
  password: "demo1234",
};

const TZ = "America/Santiago";
const isoDate = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const weekday = (d: Date) =>
  d.toLocaleDateString("en-US", { timeZone: TZ, weekday: "short" });

// El primer día que cumple `ok` desde dentro de `fromDays` días (YYYY-MM-DD)
function dayFrom(fromDays: number, ok: (d: Date) => boolean): string {
  const d = new Date(Date.now() + fromDays * 86_400_000);
  while (!ok(d)) d.setDate(d.getDate() + 1);
  return isoDate(d);
}

// Día hábil (lunes a sábado) lejos de las reservas del seed. Cada prueba usa
// su propio desfase para no pisarse con las demás
export const workdayFrom = (fromDays: number) =>
  dayFrom(fromDays, (d) => weekday(d) !== "Sun");
export const sundayFrom = (fromDays: number) =>
  dayFrom(fromDays, (d) => weekday(d) === "Sun");

// Instante de `date` (YYYY-MM-DD) a la hora `hhmm` en la zona del negocio, sin
// depender de la zona del equipo que corre la prueba (para page.clock)
export function zonedTime(date: string, hhmm: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = hhmm.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, min);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: TZ,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(new Date(guess))
      .map((p) => [p.type, Number(p.value)]),
  );
  const shownAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
  );
  return new Date(guess - (shownAsUtc - guess));
}

// Profesional (STAFF) del negocio demo, con la misma contraseña
export const STAFF = { email: "diego@reservahoy.local", name: "Diego" };
// Recepción (RECEPTION, no atiende) del negocio demo, con la misma contraseña
export const RECEPTION = { email: "recepcion@reservahoy.local", name: "Rita" };

// Sesiones del dueño y del profesional demo, guardadas una sola vez por
// auth.setup.ts (el login tiene un límite de 5 intentos por minuto y varias
// pruebas las necesitan)
export const AUTH_FILE = "e2e/.auth/demo.json";
export const STAFF_AUTH_FILE = "e2e/.auth/staff.json";
export const RECEPTION_AUTH_FILE = "e2e/.auth/reception.json";

// La Agenda parte en la grilla con 3 agendas o más, y la demo tiene 2, pero
// otras pruebas que corren a la vez le suman un profesional por un rato: con la
// demo parte en la lista, como si se hubiera elegido (VIEW_KEY de la Agenda).
// Una prueba que elige otra vista la mantiene
export async function startAgendaInList(context: BrowserContext) {
  await context.addInitScript(() => {
    if (!localStorage.getItem("reservahoy.agendaView"))
      localStorage.setItem("reservahoy.agendaView", "list");
  });
}

async function loginWith(page: Page, file: string) {
  const { cookies } = JSON.parse(readFileSync(file, "utf8"));
  await page.context().addCookies(cookies);
  await startAgendaInList(page.context());
  await page.goto("/dashboard/agenda");
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible();
  // Y que cargó el día: si no, su petición llega cuando la prueba ya siguió
  await expect(page.getByText(/^Actualizada a las/)).toBeVisible();
}

export const loginAsDemo = (page: Page) => loginWith(page, AUTH_FILE);
export const loginAsStaff = (page: Page) => loginWith(page, STAFF_AUTH_FILE);
export const loginAsReception = (page: Page) =>
  loginWith(page, RECEPTION_AUTH_FILE);

// Opciones del correo de reservas nuevas en Ajustes. Solo las de ese grupo: el
// dueño también tiene los radios de "Estilo de tu página"
export const newBookingsRadios = (page: Page) =>
  page
    .getByRole("group", { name: "Correo cuando entra una reserva" })
    .getByRole("radio");

export const slotButtons = (page: Page) =>
  page.getByRole("button", { name: /^\d{1,2}:\d{2}/ });

// Abre la página pública, elige un servicio y un día, y devuelve las horas ofrecidas
export async function openSlots(
  page: Page,
  {
    category,
    service,
    date,
    member,
    slug = DEMO.slug,
  }: {
    // la categoría, o la categoría y sus subcategorías: ["Cortes", "Corto"];
    // [] para un servicio sin categoría
    category: string | string[];
    service: string;
    date: string;
    member?: string;
    // otro negocio que el demo
    slug?: string;
  },
): Promise<string[]> {
  await page.goto(`/${slug}`);
  // la primera categoría parte abierta y las demás cerradas; si ya está
  // abierta, un clic más la cerraría
  // cada subcategoría se busca dentro de la abierta: puede haber un "Otros"
  // arriba (los sin categoría) y otro adentro (los propios de una categoría)
  const path = [category].flat();
  for (const [i, name] of path.entries()) {
    const scope = i
      ? page.locator(
          `#category-${path.slice(0, i).join("-").replace(/\W+/g, "-")}`,
        )
      : page;
    const categoryButton = scope.getByRole("button", {
      name: new RegExp(`^${name}`),
    });
    if ((await categoryButton.getAttribute("aria-expanded")) === "false")
      await categoryButton.click();
  }
  // se elige con el "+" de la fila; si el servicio tiene foto o descripción,
  // el "+" aparece al abrir su detalle (tocando la fila)
  const add = page.getByRole("button", {
    name: `Seleccionar ${service}`,
    exact: true,
  });
  const row = page.getByRole("button", { name: new RegExp(`^${service}`) });
  // Sin categorías que abrir, la página puede estar cargando todavía
  await expect(add.or(row).first()).toBeVisible();
  if (!(await add.count())) await row.click();
  await add.click();
  if (member)
    await page.getByRole("button", { name: member, exact: true }).click();
  // Espera la respuesta de ese día (y de ese profesional): las horas que haya
  // en pantalla antes pueden ser de otra búsqueda
  const loaded = page.waitForResponse(
    (r) =>
      r.url().includes("/availability") &&
      r.url().includes(`date=${date}`) &&
      (!member || r.url().includes("memberId=")),
  );
  await page.locator('input[type="date"]').fill(date);
  await loaded;
  await expect(
    slotButtons(page).first().or(page.getByText("No hay horas disponibles")),
  ).toBeVisible();
  return (await slotButtons(page).allTextContents()).map((t) => t.trim());
}

// Reserva la primera hora libre y devuelve esa hora (tal como se mostró)
export async function bookFirstSlot(
  page: Page,
  opts: {
    category: string | string[];
    service: string;
    date: string;
    customer: string;
    member?: string;
    slug?: string;
  },
): Promise<string> {
  const [time] = await openSlots(page, opts);
  expect(time, "debería haber horas libres ese día").toBeTruthy();
  await slotButtons(page).first().click();
  await page.getByLabel("Nombre").fill(opts.customer);
  await page.getByLabel("Correo").fill(`e2e-${Date.now()}@ejemplo.cl`);
  await page.getByRole("button", { name: "Confirmar reserva" }).click();
  await expect(page.getByText("¡Reserva confirmada!")).toBeVisible();
  return time;
}

// Elige una hora (HH:MM, minutos de 5 en 5) con el panel de TimePicker: abre
// el panel desde `field`, toca la hora, los minutos y "Listo"
// Con `nextDay`, la hora se elige en "Del día siguiente" (solo el cierre la
// tiene) y el campo dice "01:00 del día siguiente". Sin él, en las 24 horas:
// un cierre que no es posterior a la apertura también se lee del día
// siguiente, así que el campo solo tiene que empezar con la hora
export async function pickTime(
  page: Page,
  field: Locator,
  hhmm: string,
  { nextDay = false }: { nextDay?: boolean } = {},
) {
  await field.click();
  const panel = page.getByRole("dialog");
  await panel
    .getByRole("group", { name: nextDay ? "Del día siguiente" : "Horas" })
    .getByRole("button", { name: hhmm.slice(0, 2), exact: true })
    .click();
  await panel
    .getByRole("button", { name: `:${hhmm.slice(3)}`, exact: true })
    .click();
  await panel.getByRole("button", { name: "Listo" }).click();
  await expect(panel).toBeHidden();
  await expect(field).toHaveText(
    nextDay ? `${hhmm} del día siguiente` : new RegExp(`^${hhmm}`),
  );
}

// API de pagos simulada (en CI no hay claves de Mercado Pago): recuerda la
// conexión y lo que se guardó, y anota lo que mandó el panel. El resto de
// /business es el real
export async function fakePayments(
  page: Page,
  start: {
    connected?: boolean;
    needsReconnect?: boolean;
    scopes?: string[] | null;
  } = {},
) {
  let connected = start.connected ?? false;
  const money: Record<string, unknown> = {
    depositPercent: null,
    paymentPolicy: null,
  };
  const connects: unknown[] = [];
  const patches: unknown[] = [];
  await page.route("**/api/payments/account", (r) => {
    if (r.request().method() === "DELETE") {
      connected = false;
      money.depositPercent = null;
      return r.fulfill({ json: { ok: true } });
    }
    const account = {
      mpUserId: "3895",
      connectedAt: "2026-12-02T15:00:00.000Z",
      needsReconnect: start.needsReconnect ?? false,
      scopes:
        start.scopes === undefined
          ? ["offline_access", "read", "write"]
          : start.scopes,
    };
    return r.fulfill({
      json: { available: true, account: connected ? account : null },
    });
  });
  await page.route("**/api/payments/connect/start", (r) =>
    r.fulfill({
      json: { url: "https://auth.mercadopago.cl/authorization?state=abc" },
    }),
  );
  await page.route("**/api/payments/connect", (r) => {
    connects.push(r.request().postDataJSON());
    connected = true;
    return r.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/business", async (r) => {
    if (r.request().method() === "PATCH") {
      const data = r.request().postDataJSON();
      patches.push(data);
      Object.assign(money, data);
    }
    const res = await r.fetch({ method: "GET", postData: undefined });
    return r.fulfill({ json: { ...(await res.json()), ...money } });
  });
  return { connects, patches };
}
