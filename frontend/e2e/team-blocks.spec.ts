import {
  expect,
  request,
  test,
  type APIRequestContext,
} from "@playwright/test";
import { closeDb, deleteBusinessBySlug } from "./db";

// Equipo en dos bloques: quienes atienden (en canchas, "Canchas") y quienes
// no atienden ("Personas con acceso"), que entran al panel y no se reservan.
// En canchas nadie pasa de un bloque al otro; en los demás rubros, sí.
// Un negocio de canchas propio, creado por la API: al registrarse, el dueño
// queda sin atender (kindDefaults)

const run = Date.now().toString(36);
const slug = `equipo-${run}`;
const email = `equipo-${run}@test.local`;
const hairSlug = `equipo-pelo-${run}`;

let owner: APIRequestContext;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  // IP propia: registrarse tiene un límite de 5 por minuto
  owner = await request.newContext({
    baseURL: process.env.E2E_API_URL ?? "http://localhost:3000",
    extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.51" },
  });
  const registered = await owner.post("/auth/register", {
    data: {
      name: "Pedro Canchas",
      email,
      password: "password123",
      businessName: "Canchas Equipo",
      slug,
      kind: "COURTS",
    },
  });
  expect(registered.status()).toBe(201);
});

test.afterAll(async () => {
  await owner?.dispose();
  await deleteBusinessBySlug(slug);
  await deleteBusinessBySlug(hairSlug);
  await closeDb();
});

const bookableOf = async (name: string) =>
  (await (await owner.get("/members")).json()).find(
    (m: { displayName: string }) => m.displayName === name,
  ).bookable;

test("en canchas, el dueño va en Personas con acceso y las canchas arriba", async ({
  page,
}) => {
  await page.context().addCookies((await owner.storageState()).cookies);
  await page.goto("/dashboard/team");

  const courts = page.getByRole("list").first();
  const people = page
    .locator("section")
    .filter({
      has: page.getByRole("heading", { name: "Personas con acceso" }),
    });

  await expect(
    page.getByText("Aún no tienes canchas. Agrega la primera arriba."),
  ).toBeVisible();
  const me = people.getByRole("listitem").filter({ hasText: "(tú)" });
  await expect(me).toContainText("Dueño");
  // Quien no atiende no tiene horario ni arriendos
  await expect(me.getByRole("link", { name: "Horario" })).toHaveCount(0);
  await expect(me).not.toContainText("arriendo");

  // Una cancha, en el bloque de arriba
  await page.getByLabel("Ej. Cancha 1").fill("Cancha 1");
  await page.getByRole("button", { name: "Agregar" }).first().click();
  const court = courts.getByRole("listitem").filter({ hasText: "Cancha 1" });
  await expect(court).toContainText("Sin arriendos: no recibe reservas");
  await expect(court.getByRole("link", { name: "Horario" })).toBeVisible();
  // Una cancha no entra al panel: sin "Invitar" (kindFeatures)
  await expect(court.getByRole("button", { name: "Invitar" })).toHaveCount(0);
  expect(await bookableOf("Cancha 1")).toBe(true);

  // Una persona, en el de abajo
  await people.getByLabel("Nombre de la persona").fill("Encargada");
  await people.getByRole("button", { name: "Agregar" }).click();
  const person = people.getByRole("listitem").filter({ hasText: "Encargada" });
  await expect(person.getByRole("button", { name: "Invitar" })).toBeVisible();
  await expect(person.getByRole("link", { name: "Horario" })).toHaveCount(0);
  expect(await bookableOf("Encargada")).toBe(false);

  // Al editar, una cancha no pasa a persona ni al revés: sin la casilla
  // (kindFeatures.switchBookable), y la API tampoco lo acepta
  await court.getByRole("button", { name: "Editar" }).click();
  const form = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: "Guardar" }) });
  await expect(form.getByText("Arriendos que ofrece")).toBeVisible();
  await expect(
    form.getByRole("checkbox", { name: /cancha|atiende/i }),
  ).toHaveCount(0);
  await form.getByRole("button", { name: "Cancelar" }).click();

  await person.getByRole("button", { name: "Editar" }).click();
  await expect(form.getByLabel("Nombre")).toHaveValue("Encargada");
  await expect(form.getByRole("checkbox")).toHaveCount(0);
  await form.getByRole("button", { name: "Cancelar" }).click();

  const members = await (await owner.get("/members")).json();
  const idOf = (name: string) =>
    members.find((m: { displayName: string }) => m.displayName === name).id;
  for (const [name, bookable] of [
    ["Cancha 1", false],
    ["Encargada", true],
  ] as const) {
    const res = await owner.patch(`/members/${idOf(name)}`, {
      data: { bookable },
    });
    expect(res.status()).toBe(400);
  }
  expect(await bookableOf("Cancha 1")).toBe(true);
  expect(await bookableOf("Encargada")).toBe(false);
});

test("si todos atienden, el bloque de quienes no atienden no aparece", async ({
  page,
}) => {
  // Una peluquería nueva: su dueño atiende y está solo (el negocio demo tiene
  // a recepción, que no atiende)
  const hair = await request.newContext({
    baseURL: process.env.E2E_API_URL ?? "http://localhost:3000",
    extraHTTPHeaders: { "X-Forwarded-For": "203.0.113.52" },
  });
  const registered = await hair.post("/auth/register", {
    data: {
      name: "Paula Peluquera",
      email: `peluqueria-${email}`,
      password: "password123",
      businessName: "Peluquería Equipo",
      slug: hairSlug,
      kind: "HAIR",
    },
  });
  expect(registered.status()).toBe(201);
  await page.context().addCookies((await hair.storageState()).cookies);
  await hair.dispose();
  await page.goto("/dashboard/team");
  await expect(page.getByRole("heading", { name: "Equipo" })).toBeVisible();
  await expect(page.getByRole("listitem").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "No atienden" })).toHaveCount(
    0,
  );

  // Fuera de canchas, "Atiende clientes" pasa a alguien al otro bloque
  await page.getByRole("button", { name: "Editar" }).click();
  await page.getByLabel("Atiende clientes").uncheck();
  await page.getByRole("button", { name: "Guardar" }).click();
  const others = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "No atienden" }) });
  await expect(
    others.getByRole("listitem").filter({ hasText: "(tú)" }),
  ).toBeVisible();
});
