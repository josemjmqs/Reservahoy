import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { closeDb, moveBookingToPast, removeCustomerEmail } from "./db";
import { AUTH_FILE, DEMO, loginAsDemo, workdayFrom } from "./helpers";

// "Datos de un cliente" en Ajustes (docs/plan-borrado.md, PR 2b): el dueño
// busca a un cliente por su correo (o su teléfono, docs/plan-reservas-panel.md
// PR 3a) y borra sus datos. Con una reserva por venir
// no se puede (primero se cancela, así se le avisa); después sus reservas
// quedan en la Agenda como "Cliente borrado", sin correo ni teléfono, y no se
// le escribe. La regla completa la prueba customers.service.int-spec.ts
const run = Date.now().toString(36);
const customer = `Borrar E2E ${run}`;
const email = `e2e-borrar-${run}@ejemplo.cl`;
let owner: APIRequestContext;

test.afterAll(async () => {
  await closeDb();
  await owner?.dispose();
});

type Person = { name: string; email: string; phone: string };

// Una reserva de cada uno en un mismo día con horas libres para todas
async function book(
  people: Person[],
): Promise<{ date: string; ids: string[] }> {
  const business = await (await owner.get(`/api/public/${DEMO.slug}`)).json();
  const service = business.services.find(
    (s: { name: string }) => s.name === "Perfilado de barba",
  );
  // Cada corrida parte en un día al azar: en local, las reservas de otra
  // corrida (canceladas o llevadas al pasado) quedan en las mismas horas
  const from = 80 + Math.floor(Math.random() * 120);
  for (let days = from; days < from + 30; days++) {
    const date = workdayFrom(days);
    const { slots } = await (
      await owner.get(
        `/api/public/${DEMO.slug}/availability?serviceId=${service.id}&date=${date}`,
      )
    ).json();
    if (slots.length < people.length) continue;
    const ids: string[] = [];
    for (const [i, person] of people.entries()) {
      const res = await owner.post(`/api/public/${DEMO.slug}/bookings`, {
        data: {
          serviceId: service.id,
          // La primera y la última, y las del medio entre ellas
          startsAt: i === 0 ? slots[0] : slots[slots.length - i],
          ...person,
        },
      });
      expect(res.status()).toBe(201);
      ids.push((await res.json()).id);
    }
    return { date, ids };
  }
  throw new Error("debería haber horas libres");
}

// Dos reservas del mismo cliente
const bookTwice = () =>
  book([1, 2].map(() => ({ name: customer, email, phone: "+56911112222" })));

// La tarjeta de una reserva en la Agenda (abierta en su día) por su hora y su
// profesional
async function card(page: Page, date: string, bookingId: string) {
  const res = await owner.get(`/api/agenda?from=${date}&to=${date}`);
  const booking = (await res.json()).find(
    (b: { id: string }) => b.id === bookingId,
  );
  const start = new Date(booking.startsAt).toLocaleTimeString("es-CL", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: "America/Santiago",
  });
  return page
    .getByRole("listitem")
    .filter({ hasText: new RegExp(`^${start}`) })
    .filter({ hasText: `Con ${booking.member.displayName}` });
}

test("buscar a un cliente, borrar sus datos y verlo como Cliente borrado", async ({
  page,
  playwright,
}, testInfo) => {
  owner = await playwright.request.newContext({
    baseURL: testInfo.project.use.baseURL,
    storageState: AUTH_FILE,
  });
  const { date, ids } = await bookTwice();
  // Una queda en el pasado sin marcar; la otra sigue por venir
  const pastDate = await moveBookingToPast(ids[0]);

  await loginAsDemo(page);
  await page.goto("/dashboard/settings");
  const section = page.getByRole("region", { name: "Datos de un cliente" });
  const search = async (value: string) => {
    await section.getByLabel("Correo o teléfono del cliente").fill(value);
    await section.getByRole("button", { name: "Buscar" }).click();
  };

  // Un correo que no es de ningún cliente
  await search(`nadie-${run}@ejemplo.cl`);
  await expect(section).toContainText("No hay un cliente con ese correo");

  // Con mayúsculas y espacios lo encuentra igual
  await search(`  ${email.toUpperCase()} `);
  await expect(section).toContainText(customer);
  await expect(section).toContainText("+56911112222");
  await expect(section).toContainText("2 reservas, 1 por venir");

  // Con una por venir, el diálogo pide cancelarla antes y no deja borrar
  await section.getByRole("button", { name: "Borrar sus datos" }).click();
  let dialog = page.getByRole("dialog", {
    name: "Primero cancela sus reservas",
  });
  await expect(dialog).toContainText("Tiene 1 reserva por venir");
  await expect(dialog.getByRole("button", { name: /Sí, borrar/ })).toHaveCount(
    0,
  );
  await dialog.getByRole("button", { name: "Entendido" }).click();
  await expect(dialog).toBeHidden();
  // El backend tampoco lo deja (409)
  const { id } = await (
    await owner.get(`/api/customers/lookup`, { params: { email } })
  ).json();
  expect((await owner.post(`/api/customers/${id}/erase`)).status()).toBe(409);

  // Se cancela la que viene (la Agenda le avisa) y ya se puede borrar
  const cancelled = await owner.patch(`/api/agenda/${ids[1]}/status`, {
    data: { status: "CANCELLED" },
  });
  expect(cancelled.status()).toBe(200);
  await search(email);
  await expect(section).toContainText("2 reservas");
  await expect(section).not.toContainText("por venir");
  await section.getByRole("button", { name: "Borrar sus datos" }).click();
  dialog = page.getByRole("dialog", {
    name: "¿Borrar los datos de este cliente?",
  });
  await expect(dialog).toContainText(
    "Se borran su nombre, su correo, su teléfono",
  );
  await dialog.getByRole("button", { name: "Sí, borrar sus datos" }).click();
  await expect(dialog).toBeHidden();
  await expect(section).toContainText(`Se borraron los datos de ${customer}`);
  await expect(section.getByLabel("Correo o teléfono del cliente")).toHaveValue(
    "",
  );

  // Ya no aparece al buscarlo
  await search(email);
  await expect(section).toContainText("No hay un cliente con ese correo");

  // En la Agenda, la cancelada queda como "Cliente borrado", sin su correo
  await page.goto(`/dashboard/agenda?date=${date}`);
  const cancelledCard = await card(page, date, ids[1]);
  await expect(cancelledCard).toContainText("Cliente borrado");
  await expect(cancelledCard).toContainText("Cancelada");
  await expect(page.getByText(customer)).toHaveCount(0);
  await expect(page.getByText("@invalid")).toHaveCount(0);

  // La pasada que quedó sin marcar: cancelarla no ofrece escribirle y
  // "Completada" la marca directo, sin el diálogo del correo
  await page.goto(`/dashboard/agenda?date=${pastDate}`);
  const pastCard = await card(page, pastDate, ids[0]);
  await expect(pastCard).toContainText("Cliente borrado");
  await expect(pastCard).not.toContainText("@invalid");
  await pastCard.getByRole("button", { name: "Cancelar" }).click();
  const cancelDialog = page.getByRole("dialog", {
    name: "¿Cancelar esta reserva?",
  });
  await expect(cancelDialog).toContainText("no le escribiremos");
  await expect(cancelDialog.getByText("Motivo (opcional)")).toHaveCount(0);
  await cancelDialog.getByRole("button", { name: "Volver" }).click();
  await expect(cancelDialog).toBeHidden();
  await pastCard.getByRole("button", { name: "Completada" }).click();
  await expect(
    page.getByRole("dialog", { name: "Avisar que está listo" }),
  ).toBeHidden();
  await expect(pastCard).toContainText("Completada");
  await expect(
    pastCard.getByRole("button", { name: "Completada" }),
  ).toHaveCount(0);
});

test("buscar por teléfono: todos los clientes con ese número, también sin correo", async ({
  page,
  playwright,
}, testInfo) => {
  owner = await playwright.request.newContext({
    baseURL: testInfo.project.use.baseURL,
    storageState: AUTH_FILE,
  });
  // Un celular distinto en cada corrida, escrito de dos formas
  const number = `9${String(Date.now()).slice(-8)}`;
  const spaced = `+56 ${number[0]} ${number.slice(1, 5)} ${number.slice(5)}`;
  const withEmail = `Tel con correo ${run}`;
  const withoutEmail = `Tel sin correo ${run}`;
  const { ids } = await book([
    { name: withEmail, email: `e2e-tel-a-${run}@ejemplo.cl`, phone: spaced },
    { name: withoutEmail, email: `e2e-tel-b-${run}@ejemplo.cl`, phone: number },
  ]);
  // La segunda queda como una anotada desde el panel, sin correo; ninguna
  // por venir, así se pueden borrar
  await removeCustomerEmail(ids[1]);
  for (const id of ids) await moveBookingToPast(id);

  await loginAsDemo(page);
  await page.goto("/dashboard/settings");
  const section = page.getByRole("region", { name: "Datos de un cliente" });
  const field = section.getByLabel("Correo o teléfono del cliente");
  const search = async (value: string) => {
    await field.fill(value);
    await section.getByRole("button", { name: "Buscar" }).click();
  };

  // Muy pocos dígitos: lo dice sin buscar
  await search("1234");
  await expect(section.getByRole("alert")).toHaveText(
    "Escribe un correo o un teléfono con al menos 8 dígitos.",
  );
  // Un número que no es de nadie
  await search(`+56 8${number.slice(1)}`);
  await expect(section.getByRole("alert")).toHaveText(
    "No hay clientes con ese teléfono",
  );

  // Escrito de una tercera forma, encuentra a los dos (el más nuevo primero)
  await search(`0056${number}`);
  await expect(section).toContainText("2 clientes con ese teléfono");
  const cards = section.getByRole("listitem");
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText(withoutEmail);
  await expect(cards.nth(0)).toContainText(`Sin correo · ${number}`);
  await expect(cards.nth(1)).toContainText(withEmail);
  await expect(cards.nth(1)).toContainText(`e2e-tel-a-${run}@ejemplo.cl`);

  // El de sin correo: el diálogo no habla de su correo
  await cards
    .filter({ hasText: withoutEmail })
    .getByRole("button", { name: "Borrar sus datos" })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "¿Borrar los datos de este cliente?",
  });
  await expect(dialog).toContainText(`${withoutEmail} · Sin correo`);
  await expect(dialog).toContainText("Se borran su nombre, su teléfono y");
  await dialog.getByRole("button", { name: "Sí, borrar sus datos" }).click();
  await expect(dialog).toBeHidden();
  await expect(section).toContainText(
    `Se borraron los datos de ${withoutEmail}`,
  );
  // El otro sigue a la vista, con lo buscado
  await expect(cards).toHaveCount(1);
  await expect(cards).toContainText(withEmail);
  await expect(field).toHaveValue(`0056${number}`);

  // Al buscarlo otra vez, solo queda el otro
  await search(number);
  await expect(cards).toHaveCount(1);
  await expect(section).not.toContainText("clientes con ese teléfono");
  await expect(section).not.toContainText(withoutEmail);
});

// Es un compromiso: la privacidad (a los clientes) y los términos (a los
// negocios, en el encargo) dicen que el negocio borra los datos desde su panel
test("privacidad y términos dicen que el negocio puede borrar los datos de un cliente", async ({
  page,
}) => {
  await page.goto("/privacidad");
  await expect(page.locator("main")).toContainText(
    "El negocio puede borrar tus datos desde su panel.",
  );
  await expect(page.locator("main")).toContainText(
    "Si un cliente pide que se borren sus datos, el negocio los borra desde su panel",
  );
  await page.goto("/terminos");
  await expect(page.locator("main")).toContainText(
    'puedes borrarlos desde tu panel (Ajustes, "Datos de un cliente")',
  );
});
