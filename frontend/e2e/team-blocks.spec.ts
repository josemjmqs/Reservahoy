import {
  expect,
  request,
  test,
  type APIRequestContext,
} from "@playwright/test";
import { closeDb, deleteBusinessBySlug } from "./db";

// Equipo en dos bloques: quienes atienden (en canchas, "Canchas") y quienes
// no atienden ("Personas con acceso"), que entran al panel y no se reservan.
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
  )?.bookable;

test("en canchas, el dueño va en Personas con acceso, las canchas arriba y nadie cambia de bloque", async ({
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

  // En canchas nadie cambia de bloque al editar (kindFeatures): sin "Es una
  // cancha", y la cancha sigue con sus arriendos
  await court.getByRole("button", { name: "Editar" }).click();
  const form = page
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: "Guardar" }) });
  await expect(form.getByText("Arriendos que ofrece")).toBeVisible();
  await expect(form.getByLabel("Es una cancha")).toHaveCount(0);
  await form.getByRole("button", { name: "Cancelar" }).click();
  await person.getByRole("button", { name: "Editar" }).click();
  await expect(form.getByLabel("Nombre")).toHaveValue("Encargada");
  await expect(form.getByLabel("Es una cancha")).toHaveCount(0);
  await expect(form.getByText("Arriendos que ofrece")).toBeHidden();
  await form.getByRole("button", { name: "Cancelar" }).click();
  // Y el backend tampoco lo deja (400)
  const encargada = (await (await owner.get("/members")).json()).find(
    (m: { displayName: string }) => m.displayName === "Encargada",
  );
  expect(
    (
      await owner.patch(`/members/${encargada.id}`, {
        data: { bookable: true },
      })
    ).status(),
  ).toBe(400);

  // Una cancha anotada por error como persona: se elimina y se agrega arriba
  await people.getByLabel("Nombre de la persona").fill("Cancha 2");
  await people.getByRole("button", { name: "Agregar" }).click();
  const mistake = people.getByRole("listitem").filter({ hasText: "Cancha 2" });
  // Al dueño (tiene cuenta) no se lo puede eliminar
  await expect(me.getByRole("button", { name: "Eliminar" })).toHaveCount(0);
  page.once("dialog", (d) => {
    expect(d.message()).toBe("¿Eliminar a Cancha 2? No se puede deshacer.");
    void d.accept();
  });
  await mistake.getByRole("button", { name: "Eliminar" }).click();
  await expect(mistake).toHaveCount(0);
  expect(await bookableOf("Cancha 2")).toBeUndefined();
  await page.getByLabel("Ej. Cancha 1").fill("Cancha 2");
  await page.getByRole("button", { name: "Agregar" }).first().click();
  await expect(
    courts.getByRole("listitem").filter({ hasText: "Cancha 2" }),
  ).toBeVisible();
  expect(await bookableOf("Cancha 2")).toBe(true);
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
  // Fuera de canchas sí se cambia de bloque al editar (kindFeatures)
  await page.getByRole("button", { name: "Editar" }).first().click();
  await expect(page.getByLabel("Atiende clientes")).toBeChecked();
});
