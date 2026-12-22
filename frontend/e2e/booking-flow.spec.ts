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
    category: ["Cortes", "Otros"],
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
    category: ["Cortes", "Otros"],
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

// Al entrar, la primera categoría está abierta y las demás cerradas, con sus
// subcategorías también cerradas. Cortes tiene un servicio propio (Corte de
// pelo) y subcategorías: el suyo va en "Otros", al final de sus botones
test("la primera categoría parte abierta", async ({ page }) => {
  await page.goto(`/${DEMO.slug}`);
  await expect(page.getByRole("button", { name: /^Cortes/ })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  const panel = page.locator("#category-Cortes");
  for (const name of [/^Pelo/, /^Barba/, /^Corto/, /^Medio y largo/, /^Otros/])
    await expect(page.getByRole("button", { name })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  await expect(
    panel.getByRole("button", { name: /^(Corto|Medio y largo|Otros)/ }),
  ).toHaveText([/^Corto/, /^Medio y largo/, /^Otros/]);
  await expect(
    page.getByRole("button", { name: "Seleccionar Corte de pelo" }),
  ).toHaveCount(0);
  await panel.getByRole("button", { name: /^Otros/ }).click();
  await expect(
    page.getByRole("button", { name: "Seleccionar Corte de pelo" }),
  ).toBeVisible();
  // solo los de Cortes: los de Pelo y Barba no están en la página
  await expect(
    page.getByRole("button", { name: "Seleccionar Color completo" }),
  ).toHaveCount(0);
});

// Las categorías son botones: al tocar uno su contenido aparece debajo (sus
// servicios o sus subcategorías, Cortes › Corto, Medio y largo y Otros en el seed,
// que también son botones), una abierta por nivel, y cerrada una categoría dice
// cuántos hay elegidos
test("las subcategorías se abren dentro de su categoría", async ({ page }) => {
  await page.goto(`/${DEMO.slug}`);
  const cortes = page.getByRole("button", { name: /^Cortes/ });
  const pelo = page.getByRole("button", { name: /^Pelo/ });
  // es la primera: parte abierta
  await expect(cortes).toHaveAttribute("aria-expanded", "true");
  // el contenido va debajo de los botones (no entre ellos)
  const panel = page.locator("#category-Cortes");
  expect((await panel.boundingBox())!.y).toBeGreaterThan(
    (await pelo.boundingBox())!.y,
  );

  const corto = page.getByRole("button", { name: /^Corto/ });
  const largo = page.getByRole("button", { name: /^Medio y largo/ });
  // el servicio propio de Cortes va en Otros, no suelto junto a los botones
  await expect(page.getByText("Corte de pelo", { exact: true })).toHaveCount(0);
  await expect(corto).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("Degradado", { exact: true })).toHaveCount(0);
  // el contenido va en un panel con el nombre de la categoría de título,
  // aparte de los botones principales
  await expect(
    panel.getByRole("heading", { name: "Cortes", exact: true }),
  ).toBeVisible();
  // y cuántos servicios trae (3 de Corto, 2 de Medio y largo y Corte de pelo)
  await expect(panel).toContainText("6 servicios");

  await corto.click();
  await expect(page.getByText("Degradado", { exact: true })).toBeVisible();
  // debajo de los botones de las subcategorías
  expect(
    (await page.getByText("Degradado", { exact: true }).boundingBox())!.y,
  ).toBeGreaterThan((await largo.boundingBox())!.y);
  // abrir otra subcategoría cierra la anterior
  await largo.click();
  await expect(corto).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByText("Degradado", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /^Corte bob/ }).click();
  await page.getByRole("button", { name: "Seleccionar Corte bob" }).click();

  // cerrar la categoría cierra también sus subcategorías; el elegido se cuenta
  await cortes.click();
  await expect(cortes).toContainText("1 elegido");
  await cortes.click();
  await expect(largo).toHaveAttribute("aria-expanded", "false");
  await expect(largo).toContainText("1 elegido");

  // abrir otra categoría cierra la anterior y muestra solo lo suyo
  await pelo.click();
  await expect(cortes).toHaveAttribute("aria-expanded", "false");
  await expect(panel).toHaveCount(0);
  await expect(page.locator("#category-Pelo")).toContainText("Color completo");
  // tocar la abierta la cierra
  await pelo.click();
  await expect(page.locator("#category-Pelo")).toHaveCount(0);
});

// Las miniaturas van por categoría: donde algún servicio tiene foto, los demás
// dejan el espacio vacío (sin inicial ni ícono); una categoría sin fotos va sin
// ese espacio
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
  // en el celular los servicios van uno debajo del otro (desde lg, lado a
  // lado): se mide desde el borde de lo que trae la categoría
  await page.setViewportSize({ width: 375, height: 812 });
  await openPelo(page);

  // Pelo tiene una foto: "Lavado y peinado" deja el espacio vacío, así su
  // nombre queda alineado con el de "Color completo"
  const pelo = page.locator("#category-Pelo");
  await expect(pelo.locator(`img[src="${photo}"]`)).toBeVisible();
  await expect(pelo.getByText("L", { exact: true })).toHaveCount(0);
  // desde el borde de su contenido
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
// botón salga por arriba; al cerrarla no se mueve
test("abrir una categoría desplaza la página hasta su contenido", async ({
  page,
}) => {
  // bajo: lo que trae Cortes (el título y los botones de sus subcategorías)
  // no cabe bajo el encabezado del negocio
  await page.setViewportSize({ width: 375, height: 360 });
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
  // Cortes, la primera, parte abierta sin mover la página
  await expect(cortes).toHaveAttribute("aria-expanded", "true");
  expect(await scrollY()).toBe(0);
  // se cierra y se vuelve a abrir tocándola
  await cortes.click();
  await expect(cortes).toHaveAttribute("aria-expanded", "false");
  await cortes.click();
  await expect.poll(scrollY).toBeGreaterThan(30);
  // lo que trae queda entero a la vista
  await expect
    .poll(async () => {
      const box = (await page.locator("#category-Cortes").boundingBox())!;
      return box.y + box.height;
    })
    .toBeLessThanOrEqual(360);
  await expect
    .poll(async () => (await cortes.boundingBox())!.y)
    .toBeGreaterThanOrEqual(15);
  // y su botón se sigue viendo
  await expect(cortes).toBeInViewport();

  // una subcategoría también: su contenido queda a la vista
  await page.getByRole("button", { name: /^Medio y largo/ }).click();
  await expect(
    page.getByText("Corte en capas", { exact: true }),
  ).toBeInViewport();

  // cerrar no baja la página (puede subir sola si la página queda más corta).
  // Se mide cuando terminó de deslizarse al abrir Medio y largo
  const before = await settledScrollY();
  await page.getByRole("button", { name: /^Medio y largo/ }).click();
  expect(await settledScrollY()).toBeLessThanOrEqual(before);
});

// Los botones de las categorías van en una fila en el computador. Los
// servicios van lado a lado en el computador (y abrir el detalle de uno no
// mueve a los de al lado) y uno debajo de otro en el celular
test("las categorías van lado a lado en el computador y apiladas en el celular", async ({
  page,
}) => {
  const boxes = (names: string[]) =>
    Promise.all(
      names.map(
        async (name) =>
          (await page.getByText(name, { exact: true }).boundingBox())!,
      ),
    );
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/${DEMO.slug}`);
  const row = await Promise.all(
    ["Cortes", "Pelo", "Barba"].map(
      async (name) =>
        (await page
          .getByRole("button", { name: new RegExp(`^${name}`) })
          .boundingBox())!,
    ),
  );
  expect(new Set(row.map((b) => Math.round(b.y))).size).toBe(1);
  // caben todos: ningún borde se desvanece
  await expect(page.locator("[data-fade]")).toHaveCount(0);

  // Cortes, la primera, parte abierta
  await page.getByRole("button", { name: /^Corto/ }).click();
  const cuts = ["Degradado", "Pompadour", "Rapado"];
  const wide = await boxes(cuts);
  // en la misma fila de la grilla (el nombre baja un poco en una tarjeta sin
  // descripción, que es más baja y va centrada)
  const ys = wide.map((b) => b.y);
  expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(30);
  expect(wide[0].x).toBeLessThan(wide[1].x);
  expect(wide[1].x).toBeLessThan(wide[2].x);
  // abrir el detalle de uno no mueve a los de al lado
  await page.getByRole("button", { name: /^Degradado/ }).click();
  await expect(
    page.getByRole("button", { name: /^Degradado/ }),
  ).toHaveAttribute("aria-expanded", "true");
  await expect(
    page.getByText(/Puede llevar un diseño con navaja\.$/),
  ).toBeVisible();
  const after = await boxes(cuts.slice(1));
  expect(after[0].y).toBeCloseTo(wide[1].y, 0);
  expect(after[1].y).toBeCloseTo(wide[2].y, 0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBeLessThanOrEqual(0);

  await page.setViewportSize({ width: 375, height: 812 });
  // (Degradado sigue abierto: abierto, su foto va abajo y no en miniatura)
  const narrow = await boxes(cuts.slice(1));
  expect(new Set(narrow.map((b) => Math.round(b.x))).size).toBe(1);
  expect(narrow[0].y).toBeLessThan(narrow[1].y);
  // cada servicio es su propia tarjeta, separada de la siguiente (las dos
  // medidas a la vez: Degradado quedó abierto y la página puede seguir
  // deslizándose)
  const gaps = await page
    .locator("#category-Cortes-Corto")
    .getByRole("listitem")
    .evaluateAll((cards) =>
      cards.slice(1).map((card, i) => {
        const prev = cards[i].getBoundingClientRect();
        return card.getBoundingClientRect().top - prev.bottom;
      }),
    );
  expect(gaps).toHaveLength(2);
  for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(6);
});

// En un teléfono, muchas categorías no ocupan media pantalla: van en una sola
// fila que se desliza de lado (sin ensanchar la página), y tocar una que quedó
// en la orilla la deja entera a la vista
test.describe("en un teléfono", () => {
  test.use({
    viewport: { width: 375, height: 812 },
    hasTouch: true,
    isMobile: true,
  });

  test("muchas categorías van en una fila que se desliza", async ({ page }) => {
    const extra = [
      "Uñas",
      "Depilación",
      "Cejas",
      "Faciales",
      "Masajes",
      "Maquillaje",
    ];
    await patchPublicServices(page, (services) => [
      ...services,
      ...extra.map((category, i) => ({
        ...services[0],
        id: `e2e-extra-${i}`,
        name: `Servicio de ${category}`,
        category,
        subcategories: [],
      })),
    ]);
    await page.goto(`/${DEMO.slug}`);
    const names = ["Cortes", "Pelo", "Barba", ...extra];
    const button = (name: string) =>
      page.getByRole("button", { name: new RegExp(`^${name}`) });
    await expect(button("Maquillaje")).toBeAttached();
    const ys = await Promise.all(
      names.map(async (name) => (await button(name).boundingBox())!.y),
    );
    expect(new Set(ys.map(Math.round)).size).toBe(1);
    const row = button("Cortes").locator("..");
    expect(await row.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
      true,
    );
    // se desvanece a la derecha, donde hay más
    await expect(row).toHaveAttribute("data-fade", "end");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(0);

    // el último de la fila (después de los servicios van las categorías de
    // productos del negocio)
    const last = row.getByRole("button").last();
    await last.click();
    await expect(last).toHaveAttribute("aria-expanded", "true");
    // al final de la fila ya no hay más a la derecha: solo a la izquierda
    await expect(row).toHaveAttribute("data-fade", "start");
    // entera, con aire hasta el borde
    await expect
      .poll(async () => {
        const box = (await last.boundingBox())!;
        return box.x >= 16 && box.x + box.width <= 375 - 16;
      })
      .toBe(true);
  });

  // Las subcategorías también: dentro del panel de la principal, una fila que
  // se desliza (de borde a borde del panel) en vez de saltar a otra línea
  test("muchas subcategorías van en una fila que se desliza", async ({
    page,
  }) => {
    const extra = ["Clásicos", "Modernos", "Infantiles", "Novias", "Express"];
    await patchPublicServices(page, (services) => [
      ...services,
      ...extra.map((sub, i) => ({
        ...services[0],
        id: `e2e-sub-${i}`,
        name: `Corte ${sub}`,
        category: "Cortes",
        subcategories: [sub],
      })),
    ]);
    await page.goto(`/${DEMO.slug}`);
    const panel = page.locator("#category-Cortes");
    const button = (name: string) =>
      panel.getByRole("button", { name: new RegExp(`^${name}`) });
    const names = ["Corto", "Medio y largo", ...extra, "Otros"];
    await expect(button("Otros")).toBeAttached();
    const ys = await Promise.all(
      names.map(async (name) => (await button(name).boundingBox())!.y),
    );
    expect(new Set(ys.map(Math.round)).size).toBe(1);
    const row = button("Corto").locator("..");
    expect(await row.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
      true,
    );
    await expect(row).toHaveAttribute("data-fade", "end");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBeLessThanOrEqual(0);

    await button("Otros").click();
    await expect(
      page.getByText("Corte de pelo", { exact: true }),
    ).toBeVisible();
    await expect
      .poll(async () => {
        const box = (await button("Otros").boundingBox())!;
        return box.x >= 16 && box.x + box.width <= 375 - 16;
      })
      .toBe(true);
  });
});

// Color de un punto de la pantalla ("r,g,b"), leyendo una captura de un pixel
async function pixelAt(page: Page, x: number, y: number) {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
  return page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].join(",");
  }, `data:image/png;base64,${png.toString("base64")}`);
}

// En el estilo clásico, en una pantalla grande el texto de la franja del
// negocio va de un borde de la grilla de categorías al otro, con el contacto a
// la derecha del nombre, y el color llega de borde a borde de la pantalla,
// pegado arriba (no una tarjeta suelta); en el celular sigue de borde a borde
test("en el clásico, la franja del negocio toma el ancho de la grilla", async ({
  page,
}) => {
  const band = page.locator("header").filter({ hasText: "Peluquería Demo" });
  const name = page.getByRole("heading", { name: "Peluquería Demo" });
  const address = band.getByRole("link", { name: /Providencia/ });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/${DEMO.slug}`);
  // la grilla: lo que trae Cortes, que parte abierta
  const box = (await band.boundingBox())!;
  const grid = (await page.locator("#category-Cortes").boundingBox())!;
  expect(Math.abs(box.x - grid.x)).toBeLessThanOrEqual(1);
  expect(
    Math.abs(box.x + box.width - (grid.x + grid.width)),
  ).toBeLessThanOrEqual(1);
  // el contacto a la derecha del nombre, no debajo
  const nameBox = (await name.boundingBox())!;
  const addressBox = (await address.boundingBox())!;
  expect(addressBox.x).toBeGreaterThan(nameBox.x + nameBox.width);
  // pegada arriba y con el color hasta los bordes de la pantalla, sin
  // ensanchar la página
  expect(box.y).toBe(0);
  const brand = await pixelAt(page, box.x + 4, 4);
  expect(await pixelAt(page, 2, 4)).toBe(brand);
  // el borde derecho de la página, sin el espacio de la barra de
  // desplazamiento: la grilla va centrada en ella
  const right = 2 * box.x + box.width;
  expect(await pixelAt(page, right - 2, box.height - 2)).toBe(brand);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);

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
test("en la Vitrina sin logo, el nombre se alinea con la grilla de servicios", async ({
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
  // el del primer botón de categoría, no el de la columna angosta
  const card = (await page
    .getByRole("button", { name: /^Cortes/ })
    .boundingBox())!.x;
  expect(Math.abs(card - name)).toBeLessThanOrEqual(1.5);
  expect(name).toBeLessThan(100);
});

// La lista de servicios va sin título visible (queda para los lectores de
// pantalla); el aviso del máximo aparece sin correr la lista
test("los servicios llevan su título y el aviso del máximo no corre la lista", async ({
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
  // en el celular los servicios van uno debajo del otro (desde lg, lado a
  // lado): se mide desde el borde de lo que trae la categoría
  await page.setViewportSize({ width: 375, height: 812 });
  await openPelo(page);
  const title = page.getByRole("heading", { name: "Selecciona tus servicios" });
  await expect(title).toBeVisible();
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

  // el aviso no pisa el texto del título, ni en el celular más angosto
  for (const width of [375, 368, 360, 280]) {
    await page.setViewportSize({ width, height: 812 });
    const text = await title.evaluate((h) => {
      const range = document.createRange();
      range.selectNodeContents(h);
      const { right, top } = range.getBoundingClientRect();
      return { right, top };
    });
    const box = (await notice.boundingBox())!;
    expect(
      box.x >= text.right || box.y + box.height <= text.top,
      `a ${width} px`,
    ).toBe(true);
  }
});

// Sin foto ni descripción no hay detalle que ver: la fila no es un botón (sin
// flecha) y el servicio se elige con su "+", que pasa a check y lo quita
test("un servicio sin detalle se elige y se quita con el +", async ({
  page,
}) => {
  // en el celular los servicios van uno debajo del otro (desde lg, lado a
  // lado): se mide desde el borde de lo que trae la categoría
  await page.setViewportSize({ width: 375, height: 812 });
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
  // en el celular los servicios van uno debajo del otro (desde lg, lado a
  // lado): se mide desde el borde de lo que trae la categoría
  await page.setViewportSize({ width: 375, height: 812 });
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
  await page
    .locator("#category-Cortes")
    .getByRole("button", { name: /^Otros/ })
    .click();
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
  // en el celular los servicios van uno debajo del otro (desde lg, lado a
  // lado): se mide desde el borde de lo que trae la categoría
  await page.setViewportSize({ width: 375, height: 812 });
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
    category: ["Cortes", "Otros"],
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
