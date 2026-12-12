import {
  expect,
  request,
  test,
  type APIRequestContext,
} from "@playwright/test";
import { closeDb, createAccountToken, deleteBusinessBySlug } from "./db";
import { bookFirstSlot, workdayFrom } from "./helpers";

// Un negocio de Canchas ve sus propios textos (lib/vocabulary.ts): en el
// panel, en la página pública y en el aviso al marcar una reserva "Jugada".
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
  // El dueño no arrienda: el arriendo queda solo en las dos canchas
  const [me] = await (await owner.get("/members")).json();
  expect(
    (await owner.patch(`/members/${me.id}`, { data: { serviceIds: [] } })).ok(),
  ).toBe(true);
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
});

test("la página pública y el aviso al marcar Jugada usan los textos de canchas", async ({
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
  await card.getByRole("button", { name: "Jugada" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Avisar que terminó el arriendo",
  });
  await expect(dialog).toContainText(`Le enviaremos a ${customer} un correo a`);
  await dialog.getByRole("button", { name: "Marcar jugada y avisar" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("status")).toHaveText(
    `Le enviamos a ${customer} un correo para agradecerle por venir.`,
  );
  await expect(card).toContainText("Jugada");
});
