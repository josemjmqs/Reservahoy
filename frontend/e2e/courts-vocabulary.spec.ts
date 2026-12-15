import {
  expect,
  request,
  test,
  type APIRequestContext,
} from "@playwright/test";
import { closeDb, createAccountToken, deleteBusinessBySlug } from "./db";
import { bookFirstSlot, slotButtons, workdayFrom } from "./helpers";

// Un negocio de Canchas ve sus propios textos (lib/vocabulary.ts) en el panel y
// en la página pública, y funciona a su modo (kindFeatures): "Jugada" no le
// escribe al cliente y a una cancha no se la invita.
// Es un negocio propio, creado por la API, para no cambiarle el rubro al demo
// mientras otras pruebas lo usan. Lo que cada rubro guarda lo revisa
// backend/src/vocabulary.spec.ts; el correo, notifications.service.spec.ts

const run = Date.now().toString(36);
const slug = `canchas-${run}`;
const email = `canchas-${run}@test.local`;
const SERVICE = "Futbolito 1 hora";

let owner: APIRequestContext;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  // IP propia: registrarse tiene un límite de 5 por minuto
  owner = await request.newContext({
    baseURL: process.env.E2E_API_URL ?? "http://localhost:3000",
    extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.50" },
  });
  const registered = await owner.post("/auth/register", {
    data: {
      name: "Dueño Canchas",
      email,
      password: "password123",
      businessName: "Canchas El Golazo",
      slug,
      kind: "COURTS",
    },
  });
  expect(registered.status()).toBe(201);
  // Con el correo confirmado recibe reservas
  const token = await createAccountToken("verify-email", email);
  expect(
    (await owner.post("/auth/verify-email", { data: { token } })).ok(),
  ).toBe(true);

  const service = await (
    await owner.post("/services", {
      data: { name: SERVICE, durationMin: 60, price: 30000 },
    })
  ).json();
  // El registro de canchas deja al dueño sin atender: el arriendo no le queda
  // asignado y se suma a las dos canchas
  const [me] = await (await owner.get("/members")).json();
  expect(me.bookable).toBe(false);
  for (const displayName of ["Cancha 1", "Cancha 2"]) {
    const court = await (
      await owner.post("/members", {
        data: { displayName, serviceIds: [service.id] },
      })
    ).json();
    expect(
      (
        await owner.put("/working-hours", {
          data: {
            memberId: court.id,
            days: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
              weekday,
              opensAt: "09:00",
              closesAt: "23:00",
            })),
          },
        })
      ).ok(),
    ).toBe(true);
  }
});

test.afterAll(async () => {
  await owner?.dispose();
  await deleteBusinessBySlug(slug);
  await closeDb();
});

test("el panel de un negocio de canchas habla de canchas y arriendos", async ({
  page,
}) => {
  await page.context().addCookies((await owner.storageState()).cookies);

  await page.goto("/dashboard/team");
  const nav = page.getByRole("navigation");
  await expect(nav.getByRole("link", { name: "Canchas" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Arriendos" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Equipo" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Servicios" })).toHaveCount(0);
  await expect(
    page.getByText(
      "Agrega tus canchas, define qué arriendos ofrece cada una y su horario.",
    ),
  ).toBeVisible();
  await expect(page.getByText("1 arriendo").first()).toBeVisible();

  await page.goto("/dashboard/services");
  await expect(
    page.getByRole("button", { name: "Nuevo arriendo" }),
  ).toBeVisible();
  await expect(page.getByText("60 min · $30.000")).toBeVisible();
  // El arriendo tiene una sola duración, sin la duración total
  // (kindFeatures.totalDuration)
  await page.getByRole("button", { name: "Nuevo arriendo" }).click();
  await expect(page.getByLabel("Duración (min)")).toHaveValue("30");
  await expect(page.getByText(/Duración total/)).toHaveCount(0);
  await expect(page.getByText(/Tiempo de atención/)).toHaveCount(0);
  // ni foto (kindFeatures.servicePhotos): la foto es la de la cancha. Tampoco
  // al editar
  await expect(page.getByRole("button", { name: "Subir foto" })).toHaveCount(0);
  await expect(page.getByText("Sin foto")).toHaveCount(0);
  await page.getByRole("button", { name: "Cancelar" }).click();
  await page.getByRole("button", { name: "Editar" }).click();
  await expect(page.getByLabel("Duración (min)")).toHaveValue("60");
  await expect(page.getByRole("button", { name: "Subir foto" })).toHaveCount(0);
  await expect(page.getByText("Sin foto")).toHaveCount(0);
});

test("la página pública usa los textos de canchas y Jugada no avisa al cliente", async ({
  page,
}) => {
  await page.goto(`/${slug}`);
  await expect(page.getByText("Hoy abre de")).toBeVisible();

  const date = workdayFrom(14);
  const customer = `Partido E2E ${run}`;
  await page.getByRole("button", { name: `Seleccionar ${SERVICE}` }).click();
  // Dos canchas hacen el arriendo: se puede elegir una
  await expect(page.getByText("Cancha", { exact: true })).toBeVisible();
  await expect(page.getByText("Profesional", { exact: true })).toHaveCount(0);

  await bookFirstSlot(page, {
    category: [],
    service: SERVICE,
    date,
    customer,
    slug,
  });
  await expect(page.getByText("Arriendo", { exact: true })).toBeVisible();

  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto(`/dashboard/agenda?date=${date}`);
  const card = page.getByRole("listitem").filter({ hasText: customer });
  // En canchas no se le escribe al cliente al terminar (kindFeatures): "Jugada"
  // la marca directo, sin el diálogo de las fotos ni el aviso del correo
  const marked = page.waitForResponse(
    (r) => r.url().includes("/status") && r.request().method() === "PATCH",
  );
  await card.getByRole("button", { name: "Jugada" }).click();
  expect((await marked).ok()).toBe(true);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Jugada" })).toHaveCount(0);
  await expect(card).toContainText("Jugada");
  await expect(page.getByRole("status")).toHaveCount(0);
});

// "Nueva reserva" en la Agenda (docs/plan-reservas-panel.md, PR 3b-2) con los
// textos de canchas. El dueño no atiende, pero ve la agenda de todos: anota
test("Nuevo arriendo: el dueño, que no atiende, anota uno en una cancha", async ({
  page,
}) => {
  const customer = `Arriendo Panel ${run}`;
  const date = workdayFrom(16);
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto("/dashboard/agenda");
  await expect(page.getByText(/^Actualizada a las/)).toBeVisible();
  await page.getByRole("button", { name: "Nuevo arriendo" }).click();
  const sheet = page.getByRole("dialog", { name: "Nuevo arriendo" });
  await expect(sheet.getByRole("heading", { name: "Arriendos" })).toBeVisible();
  await expect(sheet).toContainText("Elige el arriendo, el día y la hora.");
  await sheet.getByRole("button", { name: new RegExp(`^${SERVICE}`) }).click();
  await expect(sheet.getByRole("heading", { name: "Cancha" })).toBeVisible();
  await sheet.getByRole("button", { name: "Cancha 2", exact: true }).click();
  const loaded = page.waitForResponse(
    (r) => r.url().includes("/availability") && r.url().includes(date),
  );
  await sheet.locator('input[type="date"]').fill(date);
  await loaded;
  const time = (await slotButtons(page).first().textContent())!.trim();
  await slotButtons(page).first().click();
  await sheet.getByLabel("Nombre").fill(customer);
  await sheet.getByRole("button", { name: "Guardar" }).click();

  await expect(sheet).toBeHidden();
  await expect(page.getByRole("status")).toContainText(
    `Arriendo anotado: ${new Date(`${date}T12:00:00`).toLocaleDateString(
      "es-CL",
      { weekday: "long", day: "numeric", month: "long" },
    )} a las ${time}, en Cancha 2.`,
  );
  await expect(
    page.getByRole("listitem").filter({ hasText: customer }),
  ).toContainText("Con Cancha 2");
});

test("una cancha nueva trae los arriendos y no se invita; una persona sí", async ({
  page,
}) => {
  // Agregada sin elegir arriendos, por un dueño que no atiende: trae todos los
  // activos (MembersService.defaultServices)
  const court = await (
    await owner.post("/members", { data: { displayName: "Cancha 3" } })
  ).json();
  const [service] = await (await owner.get("/services")).json();
  const members = await (await owner.get("/members")).json();
  expect(
    members.find((m: { id: string }) => m.id === court.id).services,
  ).toEqual([{ serviceId: service.id }]);
  // y el horario de la primera cancha (kindFeatures.copyHoursToNew): queda
  // lista para arrendarse, sin pasar por Horario
  const hours = await (
    await owner.get(`/working-hours?memberId=${court.id}`)
  ).json();
  expect(
    hours.map((h: { weekday: number; opensAt: string; closesAt: string }) => [
      h.weekday,
      h.opensAt,
      h.closesAt,
    ]),
  ).toEqual([0, 1, 2, 3, 4, 5, 6].map((d) => [d, "09:00", "23:00"]));
  // Una cancha no entra al panel: invitarla responde 400
  const invite = await owner.post(`/members/${court.id}/invitation`, {
    data: { email: `cancha3-${run}@test.local` },
  });
  expect(invite.status()).toBe(400);
  await owner.post("/members", {
    data: { displayName: "Encargado", bookable: false },
  });

  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto("/dashboard/team");
  const row = (name: string) =>
    page.getByRole("listitem").filter({ hasText: name });
  await expect(row("Cancha 3")).toContainText("1 arriendo");
  await expect(
    row("Cancha 3").getByRole("button", { name: "Invitar" }),
  ).toHaveCount(0);
  await expect(row("Cancha 3")).not.toContainText("Sin cuenta");
  await expect(
    row("Encargado").getByRole("button", { name: "Invitar" }),
  ).toBeVisible();
  await expect(row("Encargado")).toContainText("Sin cuenta");
});

// Va al final: suma arriendos, y la prueba anterior cuenta los que trae una
// cancha nueva
test("el panel de una categoría cuenta arriendos, no servicios", async ({
  page,
}) => {
  // Dos arriendos en Futbolito; el primero sigue sin categoría (va en Otros),
  // así hay dos categorías principales y Futbolito, la primera, parte abierta.
  // El dueño no atiende: quedan en las canchas que atienden
  for (const name of ["Futbolito 1 hora y media", "Futbolito 2 horas"]) {
    const created = await owner.post("/services", {
      data: { name, category: "Futbolito", durationMin: 90, price: 42000 },
    });
    expect(created.ok()).toBe(true);
  }

  await page.goto(`/${slug}`);
  const panel = page.locator("#category-Futbolito");
  await expect(
    panel.getByRole("heading", { name: "Futbolito", exact: true }),
  ).toBeVisible();
  await expect(panel).toContainText("2 arriendos");
  await expect(panel).not.toContainText("servicio");
});

// En canchas, tocar cualquier parte de la tarjeta del arriendo lo elige, no
// solo el "+" (kindFeatures.cardSelects). Con descripción no abre un detalle:
// se lee entera en la tarjeta y tocarla también lo elige. Va después de la
// anterior, que cuenta los arriendos de Futbolito
test("tocar la tarjeta del arriendo lo elige", async ({ page }) => {
  const NIGHT = "Futbolito nocturno";
  const created = await owner.post("/services", {
    data: {
      name: NIGHT,
      category: "Futbolito",
      durationMin: 60,
      price: 36000,
      description: "Con luz artificial.\nIncluye balón.",
    },
  });
  expect(created.ok()).toBe(true);

  await page.goto(`/${slug}`);
  const panel = page.locator("#category-Futbolito");
  const add = (name: string) =>
    panel.getByRole("button", { name: `Seleccionar ${name}`, exact: true });
  const remove = (name: string) =>
    panel.getByRole("button", { name: `Desmarcar ${name}`, exact: true });

  // El nombre (lejos del "+") elige el arriendo, y tocar la tarjeta de nuevo
  // lo quita
  await panel.getByText("Futbolito 2 horas", { exact: true }).click();
  await expect(remove("Futbolito 2 horas")).toBeVisible();
  await expect(page.getByText("Cancha", { exact: true })).toBeVisible();
  // el borde izquierdo de la tarjeta, también lejos del "+"
  await remove("Futbolito 2 horas").click({ position: { x: 6, y: 6 } });
  await expect(add("Futbolito 2 horas")).toBeVisible();

  // La descripción se lee entera (las dos líneas), sin detalle que abrir
  const night = add(NIGHT);
  await expect(night).not.toHaveAttribute("aria-expanded");
  await expect(night).toContainText("Incluye balón.");
  await panel.getByText(/Incluye balón/).click();
  await expect(remove(NIGHT)).toBeVisible();
  await expect(remove(NIGHT)).toContainText("Con luz artificial.");
});
