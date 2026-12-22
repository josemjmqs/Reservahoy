import { expect, test, type Page } from "@playwright/test";

// Demos de solo lectura, una por rubro (las mismas de producción, que el seed
// crea en /demo, /demo-canchas, …): se entra sin contraseña desde /login
// eligiendo el rubro, se puede recorrer todo, pero el backend rechaza cualquier
// cambio y la página pública no guarda reservas. POST /auth/demo tiene un
// límite de 10 por minuto y todo lo de aquí sale del navegador con la misma
// IP: entre las tres pruebas del panel entran 9 veces

const DEMO_SLUG = "demo";
const READ_ONLY =
  /Es una cuenta de demostración: puedes recorrer todo, pero los cambios no se guardan/;

test("se entra al panel de demostración sin contraseña y no se puede cambiar nada", async ({
  page,
}) => {
  // La peluquería (/demo, la de siempre) es la que viene elegida
  await page.goto("/login");
  await expect(page.getByLabel("Rubro del negocio de ejemplo")).toHaveValue(
    "HAIR",
  );
  await page
    .getByRole("button", { name: "Ver el panel de demostración" })
    .click();
  await page.waitForURL("**/dashboard/agenda");
  await expect(page.getByRole("heading", { name: "Agenda" })).toBeVisible();
  await expect(
    page.locator("p", { hasText: "Panel de demostración" }),
  ).toContainText("la dueña");
  await expect(page.getByLabel("Rubro de la demostración")).toHaveValue("HAIR");

  // Lo que no es lectura se rechaza en el backend, en cualquier ruta
  for (const [method, path, data] of [
    ["PATCH", "/api/business", { name: "Otro nombre" }],
    ["POST", "/api/services", { name: "Nuevo", durationMin: 30 }],
    ["PATCH", "/api/settings", { newBookings: "NONE" }],
    [
      "POST",
      "/api/support",
      { kind: "QUESTION", message: "Hola, una pregunta larga" },
    ],
    ["POST", "/api/payments/connect/start", {}],
    ["POST", "/api/payments/connect", { code: "TG-x", state: "a".repeat(64) }],
  ] as const) {
    const res = await page.request.fetch(path, { method, data });
    expect(res.status(), `${method} ${path}`).toBe(403);
    expect(await res.json()).toMatchObject({ code: "DEMO_READ_ONLY" });
  }

  // En pantalla: guardar los datos del negocio muestra el aviso y no cambia nada
  await page.getByRole("link", { name: "Ajustes" }).click();
  const name = page.getByLabel("Nombre del negocio");
  await expect(name).toHaveValue("Peluquería Demo");
  await name.fill("Nombre cambiado");
  await page.getByRole("button", { name: "Guardar", exact: true }).click();
  await expect(page.getByText(READ_ONLY)).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Nombre del negocio")).toHaveValue(
    "Peluquería Demo",
  );

  // Se puede ver el panel del profesional
  await page.getByRole("button", { name: "Ver como profesional" }).click();
  await page.waitForURL("**/dashboard/agenda");
  await expect(
    page.locator("p", { hasText: "Panel de demostración" }),
  ).toContainText("un profesional");
  await expect(page.getByRole("link", { name: "Servicios" })).toHaveCount(0);

  // Cerrar sesión funciona (no es un cambio del negocio)
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await page.waitForURL("**/login");
});

// Lo que el panel dice de quién entró: el rol y el negocio
async function membership(page: Page) {
  return (await (await page.request.get("/api/auth/me")).json()).membership;
}

// Entra desde /login al panel demo del rubro elegido
async function enterFromLogin(page: Page, label: string) {
  await page.goto("/login");
  await page.getByLabel("Rubro del negocio de ejemplo").selectOption({ label });
  await page
    .getByRole("button", { name: "Ver el panel de demostración" })
    .click();
  await page.waitForURL("**/dashboard/agenda");
}

test("cambiar de cuenta en la demo de canchas se queda en canchas, con recepción", async ({
  page,
}) => {
  await enterFromLogin(page, "Canchas");
  const banner = page.locator("p", { hasText: "Panel de demostración" });
  await expect(banner).toContainText("como el dueño");
  await expect(page.getByLabel("Rubro de la demostración")).toHaveValue(
    "COURTS",
  );

  // La otra cuenta de canchas es recepción, del mismo negocio (antes la
  // franja no mandaba el rubro y llevaba a la peluquería)
  await page.getByRole("button", { name: "Ver como recepción" }).click();
  await expect(banner).toContainText("como recepción");
  expect(await membership(page)).toMatchObject({
    role: "RECEPTION",
    business: { slug: "demo-canchas", kind: "COURTS" },
  });
  await expect(page.getByRole("link", { name: "Arriendos" })).toHaveCount(0);

  // Y de vuelta al dueño, también en canchas
  await page.getByRole("button", { name: "Ver como dueño" }).click();
  await expect(banner).toContainText("como el dueño");
  expect(await membership(page)).toMatchObject({
    role: "OWNER",
    business: { slug: "demo-canchas", kind: "COURTS" },
  });
  await expect(page.getByRole("link", { name: "Arriendos" })).toBeVisible();

  // Se arrienda la pelota: es un producto (no ocupa una cancha), con los
  // textos de canchas (lib/vocabulary.ts)
  await page.getByRole("link", { name: "Arriendos" }).click();
  await page.getByRole("link", { name: "Productos" }).click();
  await page.waitForURL("**/dashboard/services/products");
  await expect(page.getByText("Arriendo de pelota")).toBeVisible();
  await expect(page.getByText("Arriendo de petos")).toBeVisible();
  await expect(
    page.getByText(/lo que arriendas o vendes junto con la cancha/),
  ).toBeVisible();
  await expect(
    page.getByText("Aparecen en tu página y tus clientes los suman a su arriendo."),
  ).toBeVisible();
});

test("la franja pasa a la demo de otro rubro con la misma cuenta", async ({
  page,
}) => {
  await enterFromLogin(page, "Dentista");
  const banner = page.locator("p", { hasText: "Panel de demostración" });
  const kind = page.getByLabel("Rubro de la demostración");
  await expect(banner).toContainText("como la dueña");
  expect(await membership(page)).toMatchObject({
    role: "OWNER",
    business: { slug: "demo-dentista", name: "Clínica Dental Demo" },
  });

  // Como dueño, al taller
  await kind.selectOption({ label: "Mecánico" });
  await expect(banner).toContainText("como el dueño");
  await expect(kind).toHaveValue("MECHANIC");
  expect(await membership(page)).toMatchObject({
    role: "OWNER",
    business: { slug: "demo-mecanico", name: "Taller Mecánico Demo" },
  });

  // Como la otra cuenta (un profesional), a estética: sigue como profesional
  await page.getByRole("button", { name: "Ver como profesional" }).click();
  await expect(banner).toContainText("como un profesional");
  await kind.selectOption({ label: "Estética" });
  await expect(kind).toHaveValue("BEAUTY");
  await expect(banner).toContainText("como un profesional");
  expect(await membership(page)).toMatchObject({
    role: "STAFF",
    business: { slug: "demo-estetica", name: "Estética Demo" },
  });
});

test("la portada lleva a la página de ejemplo de cada rubro", async ({
  page,
}) => {
  await page.goto("/");
  // La lista de rubros de la portada incluye las canchas, que también tienen demo
  await expect(
    page.getByRole("listitem").filter({ hasText: /^Canchas deportivas$/ }),
  ).toBeVisible();
  const button = page.getByRole("button", { name: "Ver una página de ejemplo" });
  await expect(button).toHaveAttribute("aria-expanded", "false");
  await button.click();
  await expect(button).toHaveAttribute("aria-expanded", "true");

  // Un enlace por demo, a su página pública (/demo sigue siendo la peluquería)
  for (const [name, href] of [
    ["Barbería y peluquería", "/demo"],
    ["Estética", "/demo-estetica"],
    ["Dentista", "/demo-dentista"],
    ["Mecánico", "/demo-mecanico"],
    ["Canchas", "/demo-canchas"],
  ]) {
    await expect(page.getByRole("link", { name, exact: true })).toHaveAttribute(
      "href",
      href,
    );
  }

  // Se cierra con Esc y tocando fuera
  await page.keyboard.press("Escape");
  await expect(page.getByRole("link", { name: "Canchas", exact: true })).toHaveCount(0);
  await button.click();
  await page.getByRole("heading", { level: 1 }).click();
  await expect(page.getByRole("link", { name: "Canchas", exact: true })).toHaveCount(0);

  await button.click();
  await page.getByRole("link", { name: "Canchas", exact: true }).click();
  await page.waitForURL("**/demo-canchas");
  await expect(
    page.getByRole("heading", { name: "Complejo Deportivo Demo" }),
  ).toBeVisible();
  await expect(page.getByText("Negocio de demostración.")).toBeVisible();
  // Con un Instagram ficticio, para mostrar el enlace
  await expect(
    page.getByRole("link", { name: "Instagram @complejo.deportivo.demo" }),
  ).toHaveAttribute("href", /instagram\.com\/complejo\.deportivo\.demo/);
  // La de canchas se muestra con el estilo Portada, que usa el tema de la
  // Vitrina (su logo, una foto de una cancha, solo se ve con R2_PUBLIC_URL:
  // en CI no, y sin logo la Portada se ve como la Vitrina)
  await expect(page.locator("[data-public-style]")).toHaveAttribute(
    "data-public-style",
    "showcase",
  );
  // Dos categorías: Canchas, que parte abierta, con los tres arriendos
  // (futbolito en pasto sintético y en pasto natural, y fútbol 9), e
  // Implementos, los productos, que en una demo se suman al arriendo
  const main = page.locator("main");
  const courts = main.getByRole("button", { name: "Canchas", exact: true });
  const extras = main.getByRole("button", { name: "Implementos", exact: true });
  await expect(
    main.getByRole("heading", { name: "Selecciona arriendo(s)" }),
  ).toBeVisible();
  await expect(courts).toHaveAttribute("aria-expanded", "true");
  await expect(extras).toHaveAttribute("aria-expanded", "false");
  for (const name of ["Futbolito sintético", "Futbolito pasto", "Fútbol 9"]) {
    await expect(main.getByText(name, { exact: true })).toBeVisible();
  }
  await expect(main).not.toContainText("Fútbol 7");
  await expect(main).not.toContainText("1 hora y media");
  await expect(main.getByText("Arriendo de pelota")).toHaveCount(0);

  await extras.click();
  await expect(courts).toHaveAttribute("aria-expanded", "false");
  await expect(main.getByText("Futbolito sintético")).toHaveCount(0);
  const panel = main.locator("#category--Implementos");
  await expect(
    panel.getByRole("heading", { name: "Implementos" }),
  ).toBeVisible();
  await expect(panel).toContainText("5 productos");
  await expect(panel).toContainText(
    "Súmalos a tu arriendo y los recibes en el recinto.",
  );
  for (const name of [
    "Arriendo de pelota",
    "Arriendo de petos",
    "Arriendo de canilleras",
    "Arriendo de guantes de arquero",
    "Pelota de fútbol",
  ]) {
    await expect(panel.getByText(name, { exact: true })).toBeVisible();
  }
  await expect(panel).toContainText("$2.000");
  // Cada uno con su "+"
  await expect(
    panel.getByRole("button", { name: /^Seleccionar / }),
  ).toHaveCount(5);
});

test("en una demo los productos se suman con su cantidad y sin un arriendo no se sigue", async ({
  page,
}) => {
  await page.goto("/demo-canchas");
  const main = page.locator("main");
  const extras = main.getByRole("button", { name: /^Implementos/ });
  await extras.click();
  const panel = main.locator("#category--Implementos");

  // El "+" lo elige y pasa a la cantidad, con el foco en su "+"
  await panel
    .getByRole("button", { name: "Seleccionar Arriendo de pelota" })
    .click();
  const quantity = panel.getByRole("group", {
    name: "Cantidad de Arriendo de pelota",
  });
  await expect(quantity).toContainText("1");
  const more = quantity.getByRole("button", {
    name: "Uno más de Arriendo de pelota",
  });
  await expect(more).toBeFocused();
  await more.click();
  await expect(quantity).toContainText("2");
  await expect(panel).toContainText("2 × $2.000 = $4.000");
  // El botón de la categoría cuenta las unidades
  await expect(extras).toContainText("2 elegidos");

  // Solo productos: el resumen de abajo dice que falta un arriendo y no
  // ofrece horas
  const bar = page.locator("[data-fixed-bottom]");
  await expect(bar).toContainText("Arriendo de pelota × 2");
  await expect(bar).toContainText("Elige al menos un arriendo para reservar.");
  await expect(bar.getByRole("link", { name: "Ver horas" })).toHaveCount(0);
  // En canchas los productos van con el arriendo: no se piden solos
  await expect(bar.getByRole("button", { name: "Hacer pedido" })).toHaveCount(0);
  await expect(page.getByText("Día y hora")).toHaveCount(0);

  // Con un arriendo se sigue, y los productos quedan elegidos: el total los suma
  await main.getByRole("button", { name: "Canchas", exact: true }).click();
  await main
    .getByRole("button", { name: "Seleccionar Futbolito sintético" })
    .click();
  await expect(bar).toContainText(
    "Futbolito sintético + Arriendo de pelota × 2",
  );
  await expect(bar).toContainText("$34.000");
  await expect(bar.getByRole("link", { name: "Ver horas" })).toBeVisible();

  // Se quitan desde el detalle de la barra
  await bar.getByRole("button", { name: /^Lo que estás reservando/ }).click();
  const details = page.locator("#booking-details");
  await expect(details).toContainText("2 × $2.000 = $4.000");
  await details
    .getByRole("button", { name: "Quitar Arriendo de pelota" })
    .click();
  await expect(bar).not.toContainText("Arriendo de pelota");
  await expect(bar).toContainText("$30.000");
  await expect(extras).not.toContainText("elegido");
  await page.keyboard.press("Escape");
  await expect(details).toHaveCount(0);

  // En la tarjeta, el "−" con uno lo quita y el foco vuelve al "+"
  await extras.click();
  await panel
    .getByRole("button", { name: "Seleccionar Arriendo de petos" })
    .click();
  await panel.getByRole("button", { name: "Quitar Arriendo de petos" }).click();
  await expect(
    panel.getByRole("button", { name: "Seleccionar Arriendo de petos" }),
  ).toBeFocused();
  await expect(bar).not.toContainText("Arriendo de petos");
});

test("en una demo los productos llegan a sus máximos y muestran sus subcategorías", async ({
  page,
}) => {
  // Once productos distintos en la demo de canchas (el máximo por reserva es
  // 10), en Implementos y en dos subcategorías de Bebidas, más uno de Bebidas
  // sin subcategoría (va en "Otros", como un servicio)
  await page.route("**/api/public/demo-canchas", async (route) => {
    const response = await route.fetch();
    const business = await response.json();
    const extra = (i: number, category: string, subcategories: string[]) => ({
      ...business.products[0],
      id: `${business.products[0].id}-${i}`,
      name: `Bebida ${i}`,
      price: 1000,
      description: null,
      imageUrl: null,
      category,
      subcategories,
    });
    await route.fulfill({
      response,
      json: {
        ...business,
        products: [
          ...business.products,
          extra(1, "Bebidas", ["Frías"]),
          extra(2, "Bebidas", ["Frías"]),
          extra(3, "Bebidas", ["Calientes"]),
          extra(4, "Bebidas", ["Calientes"]),
          extra(5, "Bebidas", ["Calientes"]),
          extra(6, "Bebidas", []),
        ],
      },
    });
  });
  await page.goto("/demo-canchas");
  const main = page.locator("main");

  // Bebidas, con sus subcategorías como botones y el camino encima
  const drinks = main.getByRole("button", { name: /^Bebidas/ });
  await drinks.click();
  const panel = main.locator("#category--Bebidas");
  await expect(panel).toContainText("6 productos");
  for (const name of ["Frías", "Calientes", "Otros"])
    await expect(
      panel.getByRole("button", { name, exact: true }),
    ).toBeVisible();
  await panel.getByRole("button", { name: "Calientes", exact: true }).click();
  for (const i of [3, 4, 5])
    await panel.getByRole("button", { name: `Seleccionar Bebida ${i}` }).click();
  await expect(
    panel.getByRole("button", { name: /^Calientes/ }),
  ).toContainText("3 elegidos");
  await expect(drinks).toContainText("3 elegidos");
  await panel.getByRole("button", { name: /^Frías/ }).click();
  for (const i of [1, 2])
    await panel.getByRole("button", { name: `Seleccionar Bebida ${i}` }).click();
  await panel.getByRole("button", { name: /^Otros/ }).click();
  await panel.getByRole("button", { name: "Seleccionar Bebida 6" }).click();

  // Cuatro de Implementos completan diez: el quinto no se suma y dice por qué
  const extras = main.getByRole("button", { name: /^Implementos/ });
  await extras.click();
  const implementos = main.locator("#category--Implementos");
  for (const name of [
    "Arriendo de pelota",
    "Arriendo de petos",
    "Arriendo de canilleras",
    "Arriendo de guantes de arquero",
  ])
    await implementos
      .getByRole("button", { name: `Seleccionar ${name}` })
      .click();
  const last = implementos.getByRole("button", {
    name: "Seleccionar Pelota de fútbol",
  });
  await last.click();
  await expect(implementos).toContainText(
    "Ya elegiste el máximo de productos distintos por reserva.",
  );
  await expect(
    implementos.getByRole("group", { name: "Cantidad de Pelota de fútbol" }),
  ).toHaveCount(0);

  // Hasta 20 de cada uno (MAX_PRODUCT_QUANTITY): ahí el "+" ya no suma
  const MAX = 20;
  const more = implementos.getByRole("button", {
    name: "Uno más de Arriendo de pelota",
  });
  // de 1 a 20: diecinueve toques
  for (let i = 1; i < MAX; i++) await more.click();
  const quantity = implementos.getByRole("group", {
    name: "Cantidad de Arriendo de pelota",
  });
  await expect(quantity).toContainText("20");
  await expect(more).toHaveAttribute("aria-disabled", "true");
  await expect(implementos).toContainText("Máximo 20 por reserva.");
  await expect(implementos).toContainText("20 × $2.000 = $40.000");
});

test("una categoría de productos llamada igual que una de servicios va aparte", async ({
  page,
}) => {
  // Los implementos de la demo de canchas, en una categoría "Canchas" como la
  // de los arriendos: el árbol de la página (publicTree) los separa por su
  // camino, así cada botón abre lo suyo
  await page.route("**/api/public/demo-canchas", async (route) => {
    const response = await route.fetch();
    const business = await response.json();
    await route.fulfill({
      response,
      json: {
        ...business,
        products: business.products.map((p: object) => ({
          ...p,
          category: "Canchas",
        })),
      },
    });
  });
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.goto("/demo-canchas");
  const main = page.locator("main");
  const buttons = main.getByRole("button", { name: "Canchas", exact: true });
  await expect(buttons).toHaveCount(2);
  // La primera, la de los arriendos, parte abierta
  await expect(buttons.first()).toHaveAttribute("aria-expanded", "true");
  await expect(
    main.getByText("Futbolito sintético", { exact: true }),
  ).toBeVisible();
  await expect(main.getByText("Arriendo de pelota")).toHaveCount(0);

  await buttons.last().click();
  await expect(buttons.first()).toHaveAttribute("aria-expanded", "false");
  await expect(buttons.last()).toHaveAttribute("aria-expanded", "true");
  const panel = main.locator("#category--Canchas");
  await expect(panel).toContainText("5 productos");
  await expect(panel.getByText("Arriendo de pelota")).toBeVisible();
  await expect(main.getByText("Futbolito sintético")).toHaveCount(0);
  // Y sin errores en la consola
  expect(errors).toEqual([]);
});

test("la página pública de la demo deja probar la reserva sin guardarla", async ({
  page,
}) => {
  await page.goto(`/${DEMO_SLUG}`);
  await expect(page.getByText("Negocio de demostración.")).toBeVisible();

  // Con el estilo Vitrina, sin la franja de color arriba
  await expect(page.locator("[data-public-style]")).toHaveAttribute(
    "data-public-style",
    "showcase",
  );

  // Solo dos servicios, sin categorías: los dos a la vista
  const main = page.locator("main");
  await expect(
    main.getByRole("heading", { name: "Selecciona servicio(s)" }),
  ).toBeVisible();
  const select = main.getByRole("button", { name: /^Seleccionar / });
  await expect(select).toHaveCount(2);
  await expect(
    main.getByRole("button", { name: "Seleccionar Corte de pelo", exact: true }),
  ).toBeVisible();
  await expect(
    main.getByRole("button", { name: /^(Cortes|Pelo|Barba|Otros)/ }),
  ).toHaveCount(0);
  await main
    .getByRole("button", { name: "Seleccionar Perfilado de barba", exact: true })
    .click();
  // Una fecha lejos de hoy, para que haya horas libres a cualquier hora del día
  const date = new Date(Date.now() + 9 * 86_400_000);
  if (date.getDay() === 0) date.setDate(date.getDate() + 1);
  await page.getByLabel("Otra fecha").fill(date.toLocaleDateString("en-CA"));
  await page
    .getByRole("button", { name: /^\d{1,2}:\d{2}/ })
    .first()
    .click();
  await page.getByLabel("Nombre").fill("Visita de prueba");
  await page.getByLabel("Correo").fill("visita@ejemplo.cl");
  await page.getByRole("button", { name: "Confirmar reserva" }).click();

  await expect(
    page.getByText(/Es un negocio de demostración: la reserva no se guarda/),
  ).toBeVisible();
  await expect(page.getByText("¡Reserva confirmada!")).toHaveCount(0);
});

test("en una demo la reserva lleva los productos: el abono, lo que se envía y el comprobante", async ({
  page,
}) => {
  // La demo de canchas cobrando la mitad al reservar (no cobra: se simula)
  await page.route("**/api/public/demo-canchas", async (route) => {
    const response = await route.fetch();
    const business = await response.json();
    await route.fulfill({
      response,
      json: {
        ...business,
        deposit: {
          percent: 50,
          policy: "Si cancelas antes, te devolvemos el abono.",
        },
      },
    });
  });
  // Una demo no guarda la reserva (403 DEMO_READ_ONLY): se simula la
  // respuesta, sin cobro, para ver el comprobante, y se guarda lo enviado
  let sent: { products?: { productId: string; quantity: number }[] } | null =
    null;
  await page.route("**/api/public/demo-canchas/bookings", async (route) => {
    const body = route.request().postDataJSON();
    sent = body;
    const startsAt = new Date(body.startsAt);
    await route.fulfill({
      json: {
        id: "e2e-demo-productos",
        startsAt: startsAt.toISOString(),
        endsAt: new Date(startsAt.getTime() + 60 * 60_000).toISOString(),
        status: "CONFIRMED",
        manageToken: "e2e-demo-productos",
        products: [
          { name: "Arriendo de pelota", quantity: 2, unitPrice: 2000 },
        ],
        payment: null,
      },
    });
  });
  await page.goto("/demo-canchas");
  const main = page.locator("main");

  // Dos pelotas y una cancha
  await main.getByRole("button", { name: /^Implementos/ }).click();
  await main
    .getByRole("button", { name: "Seleccionar Arriendo de pelota" })
    .click();
  await main
    .getByRole("button", { name: "Uno más de Arriendo de pelota" })
    .click();
  await main.getByRole("button", { name: "Canchas", exact: true }).click();
  await main
    .getByRole("button", { name: "Seleccionar Futbolito sintético" })
    .click();

  // Una fecha lejos de hoy, para que haya horas libres a cualquier hora del día
  const date = new Date(Date.now() + 9 * 86_400_000);
  await page.getByLabel("Otra fecha").fill(date.toLocaleDateString("en-CA"));
  await page
    .getByRole("button", { name: /^\d{1,2}:\d{2}/ })
    .first()
    .click();

  // El resumen del formulario y el abono suman los productos: la mitad de
  // $30.000 + 2 × $2.000
  const form = page.locator("form");
  await expect(form).toContainText(
    "Futbolito sintético + Arriendo de pelota × 2",
  );
  await expect(form).toContainText("$34.000");
  const now = form.locator("div", { hasText: /^Ahora, con Mercado Pago/ });
  await expect(now).toContainText("$17.000");
  const later = form.locator("div", { hasText: /^En el local/ });
  await expect(later).toContainText("$17.000");

  await page.getByLabel("Nombre").fill("Visita de prueba");
  await page.getByLabel("Correo").fill("visita@ejemplo.cl");
  await page.getByRole("button", { name: "Pagar $17.000 y reservar" }).click();

  // La petición lleva los productos con su cantidad, y el comprobante los
  // muestra con el total
  await expect(page.getByText("¡Reserva confirmada!")).toBeVisible();
  expect(sent!.products).toHaveLength(1);
  expect(sent!.products![0].quantity).toBe(2);
  const receipt = page.locator("main dl");
  await expect(receipt).toContainText("Futbolito sintético");
  await expect(receipt).toContainText("Arriendo de pelota × 2");
  await expect(receipt).toContainText("$4.000");
  await expect(receipt).toContainText("Total");
  await expect(receipt).toContainText("$34.000");
});

test("una reserva sin productos se envía sin ellos", async ({ page }) => {
  let sent: Record<string, unknown> | null = null;
  await page.route("**/api/public/demo-canchas/bookings", async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({
      status: 403,
      json: {
        message: "Es un negocio de demostración: la reserva no se guarda",
      },
    });
  });
  await page.goto("/demo-canchas");
  await page
    .locator("main")
    .getByRole("button", { name: "Seleccionar Futbolito sintético" })
    .click();
  const date = new Date(Date.now() + 9 * 86_400_000);
  await page.getByLabel("Otra fecha").fill(date.toLocaleDateString("en-CA"));
  await page
    .getByRole("button", { name: /^\d{1,2}:\d{2}/ })
    .first()
    .click();
  await page.getByLabel("Nombre").fill("Visita de prueba");
  await page.getByLabel("Correo").fill("visita@ejemplo.cl");
  await page.getByRole("button", { name: "Confirmar reserva" }).click();
  await expect(
    page.getByText(/Es un negocio de demostración: la reserva no se guarda/),
  ).toBeVisible();
  // un backend anterior al 2a rechazaría el campo
  expect(sent).not.toHaveProperty("products");
});
