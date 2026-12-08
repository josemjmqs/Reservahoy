import { expect, test, type Page } from "@playwright/test";
import {
  bookFirstSlot,
  DEMO,
  loginAsDemo,
  openSlots,
  STAFF,
  workdayFrom,
} from "./helpers";

// Lo que de verdad le importa a un negocio: un cliente reserva desde la página
// pública y el dueño la ve en su agenda. Usa el negocio demo del seed.
test("un cliente reserva desde la página pública y el dueño la ve en su agenda", async ({
  page,
}) => {
  const date = workdayFrom(9);
  const customer = `Cliente E2E ${Date.now().toString(36)}`;

  // 1. Cliente: elige servicio, día y hora, y reserva sin cuenta
  const time = await bookFirstSlot(page, {
    category: "Cortes",
    service: "Corte de pelo",
    date,
    customer,
  });

  // 2. Dueño: inicia sesión y la ve en la agenda de ese día
  await loginAsDemo(page);
  await page.goto(`/dashboard/agenda?date=${date}`);
  const card = page.getByRole("listitem").filter({ hasText: customer });
  await expect(card).toBeVisible();
  await expect(card).toContainText("Corte de pelo");
  await expect(card).toContainText("Confirmada");
  await expect(card).toContainText(time);
});

// Si más de un profesional hace el servicio, el cliente puede elegir con quién
test("el cliente elige con qué profesional reserva", async ({ page }) => {
  const date = workdayFrom(11);
  const customer = `Con Diego E2E ${Date.now().toString(36)}`;

  await bookFirstSlot(page, {
    category: "Cortes",
    service: "Corte de pelo",
    date,
    customer,
    member: STAFF.name,
  });

  await loginAsDemo(page);
  await page.goto(`/dashboard/agenda?date=${date}`);
  const card = page.getByRole("listitem").filter({ hasText: customer });
  await expect(card).toContainText(`Con ${STAFF.name}`);
});

// Cambia los servicios que recibe la página pública (los del seed no tienen
// foto ni descripción). Solo la respuesta: el negocio demo no cambia
async function patchPublicServices(
  page: Page,
  patch: (
    services: {
      name: string;
      description: string | null;
      imageUrl: string | null;
    }[],
  ) => unknown[],
) {
  await page.route(`**/api/public/${DEMO.slug}`, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({
      response,
      json: { ...body, services: patch(body.services) },
    });
  });
}

async function openPelo(page: Page) {
  await page.goto(`/${DEMO.slug}`);
  const category = page.getByRole("button", { name: /^Pelo/ });
  if ((await category.getAttribute("aria-expanded")) === "false")
    await category.click();
}

// Al entrar, todas las categorías están cerradas: el cliente abre la que busca
test("las categorías parten cerradas", async ({ page }) => {
  await page.goto(`/${DEMO.slug}`);
  for (const name of [/^Cortes/, /^Pelo/, /^Barba/])
    await expect(page.getByRole("button", { name })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  await expect(page.getByRole("button", { name: /^Seleccionar / })).toHaveCount(
    0,
  );
});

// Las subcategorías (Cortes › Hombre y Mujer en el seed) no se abren adentro:
// llevan a su nivel, que reemplaza el contenido de la tarjeta, con una barra
// para volver. El "atrás" del navegador vuelve un nivel sin salir de la página,
// al recargar se queda en el nivel, y la subcategoría dice cuántos hay elegidos
test("las subcategorías llevan a su nivel y se vuelve con la flecha o con atrás", async ({
  page,
}) => {
  await page.goto(`/${DEMO.slug}`);
  const cortes = page.getByRole("button", { name: /^Cortes/ });
  // dice qué trae: sus servicios y después sus subcategorías
  await expect(cortes).toContainText("Corte de pelo, Hombre, Mujer");
  await cortes.click();

  const hombre = page.getByRole("button", { name: /^Hombre/ });
  const mujer = page.getByRole("button", { name: /^Mujer/ });
  const back = page.getByRole("button", { name: "Volver a Cortes" });
  const title = page.getByRole("heading", { level: 3 });
  await expect(page.getByText("Corte de pelo", { exact: true })).toBeVisible();
  await expect(hombre).toContainText("Degradado, Pompadour, Rapado");
  await expect(page.getByText("Degradado", { exact: true })).toHaveCount(0);

  // entrar a Hombre: se ven sus servicios y no los de Cortes; el foco pasa al
  // título del nivel
  await hombre.click();
  await expect(title).toHaveText("Hombre");
  await expect(title).toBeFocused();
  await expect(page.getByText("Degradado", { exact: true })).toBeVisible();
  await expect(page.getByText("Corte de pelo", { exact: true })).toHaveCount(0);
  await expect(mujer).toHaveCount(0);

  // la flecha vuelve a Cortes, con el foco en la subcategoría de donde salió
  await back.click();
  await expect(title).toHaveCount(0);
  await expect(hombre).toBeFocused();
  await expect(page.getByText("Corte de pelo", { exact: true })).toBeVisible();

  // el "atrás" del navegador vuelve un nivel, sin salir de la página
  await mujer.click();
  await expect(title).toHaveText("Mujer");
  await page.goBack();
  await expect(title).toHaveCount(0);
  await expect(mujer).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(`/${DEMO.slug}`);

  // al recargar se queda en el nivel donde estaba
  await mujer.click();
  await page.reload();
  await expect(title).toHaveText("Mujer");
  await page.getByRole("button", { name: /^Corte bob/ }).click();
  await page.getByRole("button", { name: "Seleccionar Corte bob" }).click();

  // la flecha de la derecha cierra la categoría entera; cerrada dice cuántos
  // hay elegidos, y al abrirla de nuevo parte en su comienzo
  await page.getByRole("button", { name: "Cortes", exact: true }).click();
  await expect(cortes).toHaveAttribute("aria-expanded", "false");
  await expect(cortes).toContainText("1 elegido");
  await cortes.click();
  await expect(title).toHaveCount(0);
  await expect(mujer).toContainText("1 elegido");
  // cerrar desde un nivel deshace sus entradas del historial: atrás sale de
  // la página y no vuelve a Mujer
  await page.goBack();
  await expect(page).not.toHaveURL(new RegExp(`/${DEMO.slug}$`));
});

// La categoría muestra los nombres de sus servicios. Las miniaturas van por
// categoría: donde algún servicio tiene foto, los demás dejan el espacio vacío
// (sin inicial ni ícono); una categoría sin fotos va sin ese espacio
test("las categorías muestran sus servicios y las miniaturas solo donde hay fotos", async ({
  page,
}) => {
  const photo = "https://fotos.e2e.test/corte.png";
  await page.route(photo, (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>',
    }),
  );
  await patchPublicServices(page, (services) =>
    services.map((s) =>
      s.name === "Color completo" ? { ...s, imageUrl: photo } : s,
    ),
  );
  await openPelo(page);

  await expect(page.getByRole("button", { name: /^Barba/ })).toContainText(
    "Perfilado de barba",
  );

  // Pelo tiene una foto: "Lavado y peinado" deja el espacio vacío, así su
  // nombre queda alineado con el de "Color completo"
  const pelo = page.locator("#category-Pelo");
  await expect(pelo.locator(`img[src="${photo}"]`)).toBeVisible();
  await expect(pelo.getByText("L", { exact: true })).toHaveCount(0);
  // desde el borde de su tarjeta: en una pantalla grande las categorías van
  // una al lado de otra
  const left = async (panel: typeof pelo, name: string) =>
    (await panel.getByText(name, { exact: true }).boundingBox())!.x -
    (await panel.boundingBox())!.x;
  const withSpace = await left(pelo, "Lavado y peinado");
  expect(withSpace).toBeCloseTo(await left(pelo, "Color completo"), 0);

  // Barba no tiene fotos: sin el espacio, el nombre va pegado al borde (abrir
  // Barba cierra Pelo: por eso se midió antes)
  await page.getByRole("button", { name: /^Barba/ }).click();
  const barba = page.locator("#category-Barba");
  await expect(barba.getByText("Perfilado de barba")).toBeVisible();
  expect(await left(barba, "Perfilado de barba")).toBeLessThan(withSpace);
});

// Al abrir una categoría la página baja para mostrar lo que trae, sin que su
// encabezado salga por arriba; lo mismo al entrar a una subcategoría
test("abrir una categoría desplaza la página hasta su contenido", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 480 });
  await page.goto(`/${DEMO.slug}`);
  const cortes = page.getByRole("button", { name: /^Cortes/ });
  await expect(cortes).toBeVisible();
  const scrollY = () => page.evaluate(() => window.scrollY);
  // dónde queda la página cuando termina de deslizarse (sin moverse en dos
  // lecturas seguidas)
  const settledScrollY = async () => {
    let last = -1;
    await expect
      .poll(
        async () => {
          const y = await scrollY();
          const still = y === last;
          last = y;
          return still;
        },
        { intervals: [150] },
      )
      .toBe(true);
    return last;
  };
  expect(await scrollY()).toBe(0);
  await cortes.click();
  // Cortes trae más de lo que cabe bajo el encabezado del negocio
  await expect.poll(scrollY).toBeGreaterThan(30);
  await expect
    .poll(async () => (await cortes.boundingBox())!.y)
    .toBeGreaterThanOrEqual(15);
  // y su encabezado se sigue viendo
  await expect(cortes).toBeInViewport();

  // entrar a una subcategoría también: su contenido y la barra para volver
  // quedan a la vista
  const mujer = page.getByRole("button", { name: /^Mujer/ });
  await mujer.click();
  await expect(
    page.getByText("Corte en capas", { exact: true }),
  ).toBeInViewport();
  await expect(
    page.getByRole("button", { name: "Volver a Cortes" }),
  ).toBeInViewport();

  // al volver, la subcategoría de donde se salió queda a la vista
  await settledScrollY();
  await page.getByRole("button", { name: "Volver a Cortes" }).click();
  await expect(mujer).toBeInViewport();
});

// En una pantalla grande las categorías van una al lado de otra (y abrir una
// no mueve a las demás); en el celular, una debajo de otra
test("las categorías van lado a lado en el computador y apiladas en el celular", async ({
  page,
}) => {
  const cards = () =>
    Promise.all(
      ["Cortes", "Pelo", "Barba"].map(async (name) => {
        const header = page.getByRole("button", {
          name: new RegExp(`^${name}`),
        });
        return (await header.boundingBox())!;
      }),
    );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/${DEMO.slug}`);
  await page.getByRole("button", { name: /^Pelo/ }).click();
  const wide = await cards();
  expect(new Set(wide.map((b) => Math.round(b.y))).size).toBe(1);
  expect(wide[0].x).toBeLessThan(wide[1].x);
  expect(wide[1].x).toBeLessThan(wide[2].x);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(0);

  await page.setViewportSize({ width: 375, height: 812 });
  const narrow = await cards();
  expect(new Set(narrow.map((b) => Math.round(b.x))).size).toBe(1);
  expect(narrow[0].y).toBeLessThan(narrow[1].y);
});

// En el estilo clásico, en una pantalla grande la franja del negocio va de un
// borde de la grilla de categorías al otro, con el contacto a la derecha del
// nombre; en el celular sigue de borde a borde de la pantalla
test("en el clásico, la franja del negocio toma el ancho de la grilla", async ({
  page,
}) => {
  const band = page.locator("header").filter({ hasText: "Peluquería Demo" });
  const name = page.getByRole("heading", { name: "Peluquería Demo" });
  const address = band.getByRole("link", { name: /Providencia/ });
  // las tarjetas (no sus encabezados, que van dentro del borde de 1 px)
  const card = (category: string) =>
    page
      .getByRole("button", { name: new RegExp(`^${category}`) })
      .locator("..")
      .boundingBox();

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/${DEMO.slug}`);
  const box = (await band.boundingBox())!;
  const first = (await card("Cortes"))!;
  const last = (await card("Barba"))!;
  expect(Math.abs(box.x - first.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.x + box.width - (last.x + last.width))).toBeLessThanOrEqual(1);
  // el contacto a la derecha del nombre, no debajo
  const nameBox = (await name.boundingBox())!;
  const addressBox = (await address.boundingBox())!;
  expect(addressBox.x).toBeGreaterThan(nameBox.x + nameBox.width);

  await page.setViewportSize({ width: 375, height: 812 });
  const mobile = (await band.boundingBox())!;
  expect(mobile.x).toBe(0);
  // todo el ancho de la página (el Chrome de escritorio deja el espacio de su
  // barra de desplazamiento)
  expect(mobile.width).toBe((await page.locator("main").boundingBox())!.width);
  expect((await address.boundingBox())!.y).toBeGreaterThan(
    (await name.boundingBox())!.y,
  );
});

// En la Vitrina sin logo el nombre va a la izquierda: en una pantalla grande
// parte en el mismo borde que la grilla de categorías
test("en la Vitrina sin logo, el nombre se alinea con la grilla de categorías", async ({
  page,
}) => {
  await page.route(`**/api/public/${DEMO.slug}`, async (route) => {
    const res = await route.fetch();
    await route.fulfill({
      response: res,
      json: { ...(await res.json()), publicStyle: "SHOWCASE", logoUrl: null },
    });
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/${DEMO.slug}`);
  const name = (await page
    .getByRole("heading", { name: "Peluquería Demo" })
    .boundingBox())!.x;
  // el de la primera tarjeta (su encabezado va dentro del borde de 1 px), no
  // el de la columna angosta
  const card = (await page
    .getByRole("button", { name: /^Cortes/ })
    .boundingBox())!.x;
  expect(Math.abs(card - name)).toBeLessThanOrEqual(1.5);
  expect(name).toBeLessThan(100);
});

// La lista de servicios va sin título visible (queda para los lectores de
// pantalla); el aviso del máximo aparece sin correr la lista
test("los servicios van sin título visible y el aviso del máximo no corre la lista", async ({
  page,
}) => {
  // tres servicios más en Pelo para llegar al máximo (5), todos con su "+"
  await patchPublicServices(page, (services) => [
    ...services,
    ...["uno", "dos", "tres"].map((n) => ({
      ...services[0],
      description: null,
      imageUrl: null,
      id: `e2e-extra-${n}`,
      name: `Extra ${n}`,
      category: "Pelo",
    })),
  ]);
  await openPelo(page);
  await expect(page.getByRole("heading", { name: "Servicios" })).toHaveClass(
    /sr-only/,
  );
  // dónde está la lista en la página (no en la pantalla, que puede desplazarse)
  const first = page.getByRole("button", { name: /^Cortes/ });
  const top = () =>
    first.evaluate((b) => b.getBoundingClientRect().top + window.scrollY);
  const before = await top();
  const notice = page.getByText("Máximo 5 por reserva");
  for (const name of [
    "Color completo",
    "Lavado y peinado",
    "Extra uno",
    "Extra dos",
  ])
    await page.getByRole("button", { name: `Seleccionar ${name}` }).click();
  await expect(notice).toHaveCount(0);
  await page.getByRole("button", { name: "Seleccionar Extra tres" }).click();
  await expect(notice).toBeVisible();
  expect(await top()).toBe(before);
});

// Sin foto ni descripción no hay detalle que ver: la fila no es un botón (sin
// flecha) y el servicio se elige con su "+", que pasa a check y lo quita
test("un servicio sin detalle se elige y se quita con el +", async ({
  page,
}) => {
  await openPelo(page);
  const seeTimes = page.getByRole("link", { name: "Ver horas" });

  await expect(
    page.getByRole("button", { name: /^Color completo/ }),
  ).toHaveCount(0);
  // tocar el nombre no hace nada
  await page.getByText("Color completo", { exact: true }).click();
  await expect(seeTimes).toHaveCount(0);

  await page
    .getByRole("button", { name: "Seleccionar Color completo" })
    .click();
  await expect(seeTimes).toBeVisible();
  const remove = page.getByRole("button", { name: "Desmarcar Color completo" });
  // es el mismo botón: el foco no se pierde
  await expect(remove).toBeFocused();
  await remove.click();
  await expect(seeTimes).toHaveCount(0);
});

// Con el máximo elegido, el "+" de otro servicio (con o sin detalle) explica
// por qué no se suma
test("con el máximo elegido, otro servicio explica por qué no se suma", async ({
  page,
}) => {
  // tres servicios más en Pelo para llegar al máximo (5) y que sobre uno; sin
  // descripción, para que todos se elijan con su "+"
  await patchPublicServices(page, (services) => [
    ...services,
    ...["uno", "dos", "tres"].map((n) => ({
      ...services[0],
      description: null,
      imageUrl: null,
      id: `e2e-extra-${n}`,
      name: `Extra ${n}`,
      category: "Pelo",
    })),
  ]);
  await openPelo(page);
  for (const name of [
    "Extra tres",
    "Color completo",
    "Lavado y peinado",
    "Extra uno",
    "Extra dos",
  ])
    await page.getByRole("button", { name: `Seleccionar ${name}` }).click();

  await page.getByRole("button", { name: /^Barba/ }).click();
  const add = page.getByRole("button", {
    name: "Seleccionar Perfilado de barba",
  });
  await add.click();
  await expect(add).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("Ya elegiste el máximo")).toBeVisible();
  // no se sumó
  await expect(
    page.getByRole("button", { name: "Desmarcar Perfilado de barba" }),
  ).toHaveCount(0);

  // el "+" de uno con descripción (Corte de pelo) abre su detalle con el aviso
  await page.getByRole("button", { name: /^Cortes/ }).click();
  await page.getByRole("button", { name: "Seleccionar Corte de pelo" }).click();
  await expect(
    page.getByRole("button", { name: /^Corte de pelo/ }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("Ya elegiste el máximo")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Desmarcar Corte de pelo" }),
  ).toHaveCount(0);
});

// Con foto o descripción, tocar la fila abre su detalle sin elegirlo. El "+"
// está siempre (la flecha es solo de las categorías): elige el servicio con el
// detalle abierto o cerrado. Se quita con el check de la fila. El detalle no
// tiene botones
test("tocar un servicio con detalle lo muestra y se elige con el +", async ({
  page,
}) => {
  await patchPublicServices(page, (services) =>
    services.map((s) =>
      ["Color completo", "Lavado y peinado"].includes(s.name)
        ? { ...s, description: "Incluye lavado y secado." }
        : s,
    ),
  );
  await openPelo(page);

  const row = page.getByRole("button", { name: /^Color completo/ });
  const add = page.getByRole("button", { name: "Seleccionar Color completo" });
  const seeTimes = page.getByRole("link", { name: "Ver horas" });

  // cerrado, la primera línea de la descripción dice que hay más que ver
  await expect(row).toContainText("Incluye lavado y secado.");
  // el "+" elige sin abrir el detalle, y el check lo quita
  await add.click();
  await expect(seeTimes).toBeVisible();
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("button", { name: "Desmarcar Color completo" }).click();
  await expect(seeTimes).toHaveCount(0);

  await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await expect(add).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Seleccionar", exact: true }),
  ).toHaveCount(0);
  await expect(seeTimes).toHaveCount(0);

  // abrir otro servicio cierra el anterior: un solo detalle a la vez
  await page.getByRole("button", { name: /^Lavado y peinado/ }).click();
  await expect(row).toHaveAttribute("aria-expanded", "false");

  // tocar el detalle fuera de sus botones lo cierra sin elegir
  await row.click();
  const detail = page.locator(`#${await row.getAttribute("aria-controls")}`);
  await detail.click({ position: { x: 4, y: 4 } });
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(seeTimes).toHaveCount(0);

  await row.click();
  await add.click();
  await expect(seeTimes).toBeVisible();
  await expect(row).toHaveAttribute("aria-expanded", "false");

  // abierto ya elegido, el detalle no tiene botones (ni "Quitar")
  await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
  await expect(detail.getByRole("button")).toHaveCount(0);
  await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "false");

  // el check de un servicio elegido lo quita sin abrir su detalle
  await page.getByRole("button", { name: "Desmarcar Color completo" }).click();
  await expect(seeTimes).toHaveCount(0);
  await expect(row).toHaveAttribute("aria-expanded", "false");
});

// En la barra de abajo, tocar los servicios elegidos despliega qué se está
// reservando (cada servicio con su duración y precio) y permite quitarlos
// En el celular "Tus datos" queda debajo de la grilla de horas, fuera de la
// pantalla: al tocar una hora la página baja hasta ahí
test("elegir una hora lleva a Tus datos", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const [time] = await openSlots(page, {
    category: "Cortes",
    service: "Corte de pelo",
    date: workdayFrom(10),
  });
  expect(time, "debería haber horas libres ese día").toBeTruthy();

  await page.getByRole("button", { name: time, exact: true }).click();
  const heading = page.getByRole("heading", { name: "Tus datos" });
  await expect(heading).toBeInViewport();
  await expect(page.getByLabel("Nombre")).toBeInViewport();
});

test("la barra de abajo muestra el detalle de lo elegido", async ({ page }) => {
  await page.goto(`/${DEMO.slug}`);
  const category = page.getByRole("button", { name: /^Pelo/ });
  if ((await category.getAttribute("aria-expanded")) === "false")
    await category.click();

  // sin foto ni descripción, se eligen con el "+" de la fila
  for (const name of ["Color completo", "Lavado y peinado"])
    await page.getByRole("button", { name: `Seleccionar ${name}` }).click();

  const toggle = page.getByRole("button", {
    name: "Lo que estás reservando: Color completo + Lavado y peinado",
  });
  const details = page.locator("#booking-details");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(details).toContainText("Color completo");
  await expect(details).toContainText("Lavado y peinado");
  await expect(details).toContainText("Se hacen seguidos");

  // quitar uno desde el detalle lo saca de la reserva
  await page.getByRole("button", { name: "Quitar Lavado y peinado" }).click();
  await expect(details).not.toContainText("Lavado y peinado");
  await expect(details).not.toContainText("Se hacen seguidos");

  // Escape lo cierra
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);
});
