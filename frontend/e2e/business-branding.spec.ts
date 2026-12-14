import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  DEMO,
  loginAsDemo,
  loginAsStaff,
  openSlots,
  workdayFrom,
} from "./helpers";

// Logo y color de marca del negocio: el dueño los elige en Ajustes y la página
// pública los usa. En CI no hay R2, así que la subida real del logo responde
// 503: la vista previa y la página pública con logo se prueban simulando la
// respuesta de la API (la subida y sus permisos los cubren las pruebas de integración)

const TEAL = "#0f766e"; // texto blanco
const YELLOW = "#fde047"; // claro: texto oscuro
const rgb = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
};
// Botón de la grilla de días ("lunes, 17 de noviembre"), no el del servicio
const DAY = /^\S+,? \d{1,2} de \S+$/;
const WHITE = "rgb(255, 255, 255)";
const DARK = rgb("#16152b");

// PNG de 1x1 válido: el navegador lo reduce antes de subirlo
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

// Colores de un elemento, esperando a que termine la transición de color
const expectColors = (el: Locator, expected: { bg?: string; fg?: string }) =>
  expect
    .poll(() =>
      el.evaluate((node) => {
        const s = getComputedStyle(node);
        return { bg: s.backgroundColor, fg: s.color };
      }),
    )
    .toMatchObject(expected);

const pressed = (page: Page, name: RegExp) =>
  page.getByRole("button", { name, pressed: true }).first();
const TIME = /^\d{1,2}:\d{2}/;

test("el color de marca reemplaza al índigo en la página pública, con texto legible", async ({
  page,
}) => {
  await loginAsDemo(page);
  await page.goto("/dashboard/settings");
  // El código queda escondido hasta pedirlo
  const color = page.getByLabel("Código del color");
  await expect(color).toBeHidden();
  await page.getByText("Ya tengo el código de mi color").click();
  await expect(color).toHaveValue("");

  // Un color sugerido llena el código y queda marcado (sin guardar)
  const sage = page.getByRole("button", { name: "Salvia" });
  await sage.click();
  await expect(color).toHaveValue("#5b7560");
  await expect(sage).toHaveAttribute("aria-pressed", "true");

  // "Otro color" abre directo tono, saturación y brillo, partiendo del color
  // elegido; Cancelar no cambia nada y Listo deja de marcar el sugerido
  const other = page.getByRole("button", { name: "Otro color" });
  const picker = page.getByRole("dialog", { name: "Otro color" });
  await other.click();
  await expect(picker.getByLabel("Saturación")).toHaveValue("22"); // Salvia
  await picker.getByLabel("Tono").fill("0");
  await picker.getByRole("button", { name: "Cancelar" }).click();
  await expect(picker).toHaveCount(0);
  await expect(color).toHaveValue("#5b7560");
  // Listo sin mover nada deja el color exacto (sin redondeos)
  await other.click();
  await picker.getByRole("button", { name: "Listo" }).click();
  await expect(color).toHaveValue("#5b7560");

  await other.click();
  await picker.getByLabel("Tono").fill("210");
  await picker.getByLabel("Saturación").fill("100");
  await picker.getByLabel("Brillo").fill("50");
  await picker.getByRole("button", { name: "Listo" }).click();
  await expect(color).toHaveValue("#004080");
  await expect(sage).toHaveAttribute("aria-pressed", "false");

  try {
    await color.fill(TEAL.toUpperCase());
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Guardado." }),
    ).toBeVisible();
    await expect(color).toHaveValue(TEAL); // se guarda en minúsculas

    // dentro de las dos semanas de la grilla de días; no reserva nada
    const date = workdayFrom(5);
    await openSlots(page, { category: ["Cortes", "Otros"], service: "Corte de pelo", date });
    await expectColors(pressed(page, DAY), { bg: rgb(TEAL), fg: WHITE });
    await expectColors(page.getByRole("link", { name: "Ver horas" }), {
      bg: rgb(TEAL),
      fg: WHITE,
    });

    await page.getByRole("button", { name: TIME }).first().click();
    await expectColors(pressed(page, TIME), { bg: rgb(TEAL), fg: WHITE });
    await expectColors(
      page.getByRole("button", { name: "Confirmar reserva" }),
      {
        bg: rgb(TEAL),
        fg: WHITE,
      },
    );

    // Un color claro lleva texto oscuro
    await page.request.patch("/api/business", {
      data: { brandColor: YELLOW },
    });
    await openSlots(page, { category: ["Cortes", "Otros"], service: "Corte de pelo", date });
    await expectColors(pressed(page, DAY), { bg: rgb(YELLOW), fg: DARK });

    // Volver al color de Reservahoy (índigo)
    await page.goto("/dashboard/settings");
    await page.getByRole("button", { name: "Usar el de Reservahoy" }).click();
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Guardado." }),
    ).toBeVisible();
    await openSlots(page, { category: ["Cortes", "Otros"], service: "Corte de pelo", date });
    await expectColors(pressed(page, DAY), { bg: rgb("#4f39f6"), fg: WHITE });
  } finally {
    // Deja el negocio demo como estaba
    await page.request.patch("/api/business", { data: { brandColor: null } });
  }
});

test("el dueño elige la Vitrina en Ajustes y la página pública la usa; el clásico queda como estaba", async ({
  page,
}) => {
  await loginAsDemo(page);
  await page.goto("/dashboard/settings");
  const classic = page.getByRole("radio", { name: /Clásico/ });
  const showcase = page.getByRole("radio", { name: /Vitrina/ });
  await expect(classic).toBeChecked();
  const frame = page.locator("[data-public-style]");
  const save = async () => {
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Guardado." }),
    ).toBeVisible();
  };

  try {
    // El input es invisible (sr-only): se elige tocando su tarjeta
    await page.locator("label").filter({ has: showcase }).click();
    await expect(showcase).toBeChecked();
    await save();

    await page.goto(`/${DEMO.slug}`);
    await expect(
      page.getByRole("heading", { name: "Peluquería Demo" }),
    ).toBeVisible();
    await expect(frame).toHaveAttribute("data-public-style", "showcase");
    // El fondo de toda la página lleva el tono del negocio (no el gris de siempre)
    expect(
      await frame.evaluate((n) => getComputedStyle(n).backgroundColor),
    ).not.toBe("rgba(0, 0, 0, 0)");
    // Cabe sin desplazamiento lateral en la pantalla más angosta
    await page.setViewportSize({ width: 280, height: 700 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBeLessThanOrEqual(0);

    // Con logo (simulado: en CI no hay R2), la página abre con el original
    // (no el recorte circular), con su proporción y sin el círculo, de borde a
    // borde: tan ancho como el <body> (en escritorio la barra de
    // desplazamiento reserva su espacio al lado)
    const logoUrl = `data:image/png;base64,${PNG.toString("base64")}`;
    const image = (w: number, h: number) =>
      page.evaluate(
        ([w, h]) => {
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          canvas.getContext("2d")!.fillRect(0, 0, w, h);
          return canvas.toDataURL("image/png");
        },
        [w, h],
      );
    // Más ancho que la pantalla (280 px): la llena
    let logoFullUrl = await image(800, 400);
    await page.route(`**/api/public/${DEMO.slug}`, async (route) => {
      const res = await route.fetch();
      await route.fulfill({
        response: res,
        json: { ...(await res.json()), logoUrl, logoFullUrl },
      });
    });
    await page.reload();
    const logo = page.getByAltText("Logo de Peluquería Demo");
    await expect(logo).toBeVisible();
    await expect(logo).toHaveAttribute("src", logoFullUrl);
    const box = await logo.evaluate((img) => {
      const r = img.getBoundingClientRect();
      return {
        left: r.left,
        width: Math.round(r.width),
        height: Math.round(r.height),
        body: Math.round(document.body.getBoundingClientRect().width),
        radius: getComputedStyle(img).borderRadius,
      };
    });
    expect(box).toMatchObject({ left: 0, width: box.body, radius: "0px" });
    // Su proporción (2:1), pegado arriba
    expect(Math.abs(box.height - box.width / 2)).toBeLessThanOrEqual(1);

    // Uno más chico que la pantalla se agranda hasta llenar el ancho
    logoFullUrl = await image(100, 50);
    await page.reload();
    await expect(logo).toHaveAttribute("src", logoFullUrl);
    const small = await logo.evaluate((img) => {
      const r = img.getBoundingClientRect();
      return {
        width: Math.round(r.width),
        height: Math.round(r.height),
        body: Math.round(document.body.getBoundingClientRect().width),
      };
    });
    expect(small.width).toBe(small.body);
    expect(Math.abs(small.height - small.width / 2)).toBeLessThanOrEqual(1);

    // Uno cuadrado en el computador llega al 75% del alto, entero (sin
    // estirarse ni recortarse), con el fondo de la página a los lados
    await page.setViewportSize({ width: 1280, height: 800 });
    logoFullUrl = await image(200, 200);
    await page.reload();
    await expect(logo).toHaveAttribute("src", logoFullUrl);
    const square = await logo.evaluate((img) => ({
      height: Math.round(img.getBoundingClientRect().height),
      fit: getComputedStyle(img).objectFit,
    }));
    expect(square).toEqual({ height: 600, fit: "contain" });
    await page.unroute(`**/api/public/${DEMO.slug}`);

    // De vuelta al clásico desde Ajustes: sin el atributo
    await page.goto("/dashboard/settings");
    await page.locator("label").filter({ has: classic }).click();
    await save();
    await page.goto(`/${DEMO.slug}`);
    await expect(
      page.getByRole("heading", { name: "Peluquería Demo" }),
    ).toBeVisible();
    await expect(frame).toHaveCount(0);
  } finally {
    // Deja el negocio demo como estaba
    await page.request.patch("/api/business", {
      data: { publicStyle: "CLASSIC" },
    });
  }
});

test("el dueño elige la Portada: el logo cubre la pantalla del computador con los datos del negocio centrados encima", async ({
  page,
}) => {
  await loginAsDemo(page);
  await page.goto("/dashboard/settings");
  const cover = page.getByRole("radio", { name: /Portada/ });
  const frame = page.locator("[data-public-style]");

  try {
    await page.locator("label").filter({ has: cover }).click();
    await expect(cover).toBeChecked();
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Guardado." }),
    ).toBeVisible();

    // Sin logo: el encabezado de la Vitrina, con el mismo tono
    await page.goto(`/${DEMO.slug}`);
    const heading = page.getByRole("heading", { name: "Peluquería Demo" });
    await expect(heading).toBeVisible();
    await expect(frame).toHaveAttribute("data-public-style", "showcase");
    await expect(page.locator("section img")).toHaveCount(0);

    // Con logo (simulado: en CI no hay R2) apaisado
    const logoFullUrl = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 800;
      canvas.height = 400;
      canvas.getContext("2d")!.fillRect(0, 0, 800, 400);
      return canvas.toDataURL("image/png");
    });
    await page.route(`**/api/public/${DEMO.slug}`, async (route) => {
      const res = await route.fetch();
      await route.fulfill({
        response: res,
        json: {
          ...(await res.json()),
          logoUrl: `data:image/png;base64,${PNG.toString("base64")}`,
          logoFullUrl,
        },
      });
    });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.reload();
    const hero = page.locator("section").filter({ has: heading });
    const image = hero.locator("img");
    await expect(image).toHaveAttribute("src", logoFullUrl);
    // El original (no el recorte), sin el logo del clásico ni el de la Vitrina
    await expect(page.getByAltText("Logo de Peluquería Demo")).toHaveCount(0);

    const box = (l: Locator) =>
      l.evaluate((n) => {
        const r = n.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      });
    // Cubre toda la pantalla, de borde a borde, recortando la imagen
    const section = await box(hero);
    const body = await page.evaluate(
      () => document.body.getBoundingClientRect().width,
    );
    expect(section).toMatchObject({ x: 0, y: 0, h: 800 });
    expect(Math.round(section.w)).toBe(Math.round(body));
    expect(await box(image)).toEqual(section);
    expect(await image.evaluate((n) => getComputedStyle(n).objectFit)).toBe(
      "cover",
    );
    // El nombre, el horario y el contacto, centrados en la imagen y en blanco
    const center = (b: { x: number; y: number; w: number; h: number }) => ({
      x: b.x + b.w / 2,
      y: b.y + b.h / 2,
    });
    const header = hero.locator("header");
    const headerCenter = center(await box(header));
    expect(Math.abs(headerCenter.x - center(section).x)).toBeLessThanOrEqual(2);
    expect(Math.abs(headerCenter.y - center(section).y)).toBeLessThanOrEqual(
      40,
    );
    expect(await heading.evaluate((n) => getComputedStyle(n).color)).toBe(
      WHITE,
    );
    await expect(header.getByText(/^Hoy/)).toBeVisible();
    for (const link of [
      header.getByRole("link", { name: /\+56/ }),
      header.getByRole("link", { name: /Google Maps|,/ }).last(),
    ]) {
      await expect(link).toBeVisible();
      const c = center(await box(link));
      expect(Math.abs(c.x - center(section).x)).toBeLessThanOrEqual(
        section.w / 2,
      );
    }

    // "Reservar" baja a los servicios
    await hero.getByRole("link", { name: "Reservar" }).click();
    await expect(page.locator("#reservar")).toBeInViewport();

    // En el teléfono deja ver que la página sigue y cabe sin desplazamiento
    // lateral en la pantalla más angosta
    await page.setViewportSize({ width: 280, height: 640 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const phone = await box(hero);
    expect(phone.h).toBeGreaterThanOrEqual(640 * 0.7 - 1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await page.unroute(`**/api/public/${DEMO.slug}`);
  } finally {
    // Deja el negocio demo como estaba
    await page.request.patch("/api/business", {
      data: { publicStyle: "CLASSIC" },
    });
  }
});

test("un estilo desconocido se rechaza", async ({ page }) => {
  await loginAsDemo(page);
  const res = await page.request.patch("/api/business", {
    data: { publicStyle: "MODERN" },
  });
  expect(res.status()).toBe(400);
});

test("un color con otro formato se rechaza con un mensaje claro", async ({
  page,
}) => {
  await loginAsDemo(page);
  const res = await page.request.patch("/api/business", {
    data: { brandColor: "red" },
  });
  expect(res.status()).toBe(400);
  expect(JSON.stringify(await res.json())).toContain("#RRGGBB");
});

test("el profesional no ve el logo ni el color, y la API no lo deja cambiarlos", async ({
  page,
}) => {
  await loginAsStaff(page);
  await page.goto("/dashboard/settings");
  await expect(page.getByText("Notificaciones")).toBeVisible();
  await expect(page.getByRole("button", { name: /logo/ })).toHaveCount(0);
  await expect(page.getByText("Color de tu página")).toHaveCount(0);
  await expect(page.getByText("Estilo de tu página")).toHaveCount(0);

  const upload = await page.request.post("/api/business/logo", {
    multipart: {
      logo: { name: "logo.png", mimeType: "image/png", buffer: PNG },
    },
  });
  expect(upload.status()).toBe(403);
  expect((await page.request.delete("/api/business/logo")).status()).toBe(403);
  expect(
    (
      await page.request.patch("/api/business", {
        data: { brandColor: TEAL },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await page.request.patch("/api/business", {
        data: { publicStyle: "SHOWCASE" },
      })
    ).status(),
  ).toBe(403);
});

test("el dueño sube y quita el logo, y la página pública lo muestra solo si hay uno", async ({
  page,
}) => {
  await loginAsDemo(page);
  const logoUrl = `data:image/png;base64,${PNG.toString("base64")}`;
  const requests: string[] = [];
  // Sin R2 la API respondería 503: se simula la respuesta del bucket. Solo
  // importa logoUrl; el negocio demo no cambia
  await page.route("**/api/business/logo", async (route) => {
    const method = route.request().method();
    requests.push(method);
    await route.fulfill({
      json: { logoUrl: method === "POST" ? logoUrl : null },
    });
  });

  await page.goto("/dashboard/settings");
  await expect(page.getByText("Sin logo")).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  // Antes de subirlo se encuadra en el círculo; cancelar no sube nada
  const cropper = page.getByRole("dialog", { name: "Ajustar logo" });
  await expect(
    cropper.getByText("Así se verá en el estilo Clásico"),
  ).toBeVisible();
  await cropper.getByRole("button", { name: "Cancelar" }).click();
  await expect(cropper).toBeHidden();
  await expect(page.getByText("Sin logo")).toBeVisible();
  expect(requests).toEqual([]);

  await page.locator('input[type="file"]').setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  await cropper.getByRole("button", { name: "Guardar logo" }).click();
  await expect(cropper).toBeHidden();
  await expect(
    page.getByRole("img", { name: "Logo del negocio" }),
  ).toHaveAttribute("src", logoUrl);
  await page.getByRole("button", { name: "Quitar" }).click();
  await expect(page.getByText("Sin logo")).toBeVisible();
  expect(requests).toEqual(["POST", "DELETE"]);

  // Sin logo, la página pública muestra solo el nombre (ni imagen ni
  // iniciales); con logo, la imagen junto al nombre
  await page.goto(`/${DEMO.slug}`);
  const header = page.locator("header").filter({
    has: page.getByRole("heading", { name: "Peluquería Demo" }),
  });
  await expect(header).toBeVisible();
  await expect(header.getByRole("img")).toHaveCount(0);
  await expect(header.getByText("PD", { exact: true })).toHaveCount(0);
  await page.route(`**/api/public/${DEMO.slug}`, async (route) => {
    const res = await route.fetch();
    await route.fulfill({
      response: res,
      json: { ...(await res.json()), logoUrl },
    });
  });
  await page.reload();
  await expect(
    page.getByRole("img", { name: "Logo de Peluquería Demo" }),
  ).toBeVisible();
});

test("el logo se encuadra en el círculo con los dos estilos, y la vista previa del estilo elegido va primero", async ({
  page,
}) => {
  await loginAsDemo(page);
  await page.goto("/dashboard/settings");
  const cropper = page.getByRole("dialog", { name: "Ajustar logo" });
  const pickLogo = () =>
    page.locator('input[type="file"]').setInputFiles({
      name: "logo.png",
      mimeType: "image/png",
      buffer: PNG,
    });
  // La vista previa de la Vitrina, ¿arriba de la del clásico?
  const showcaseFirst = async () => {
    const vitrina = await cropper.getByText("Así se verá en la Vitrina").boundingBox();
    const clasico = await cropper
      .getByText("Así se verá en el estilo Clásico")
      .boundingBox();
    return vitrina!.y < clasico!.y;
  };

  // Sin guardar: basta con elegir el estilo
  const showcase = page.getByRole("radio", { name: /Vitrina/ });
  await page.locator("label").filter({ has: showcase }).click();
  await expect(page.getByText(/Vitrina aparece completo, con su forma/)).toBeVisible();
  await pickLogo();
  await expect(cropper.getByText(/dentro del círculo/)).toBeVisible();
  expect(await showcaseFirst()).toBe(true);
  await cropper.getByRole("button", { name: "Cancelar" }).click();
  await expect(cropper).toBeHidden();

  const classic = page.getByRole("radio", { name: /Clásico/ });
  await page.locator("label").filter({ has: classic }).click();
  await pickLogo();
  await expect(cropper.getByText(/dentro del círculo/)).toBeVisible();
  expect(await showcaseFirst()).toBe(false);
  await cropper.getByRole("button", { name: "Cancelar" }).click();
  // No se guardó nada: el negocio demo sigue en el clásico
  await page.reload();
  await expect(classic).toBeChecked();
});

test("el logo se sube recortado tal como se encuadró en el círculo", async ({
  page,
}) => {
  await loginAsDemo(page);
  await page.goto("/dashboard/settings");
  await expect(page.getByText("Sin logo")).toBeVisible();

  // Imagen apaisada (200 × 100): mitad izquierda roja, derecha azul
  const wide = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 200;
    canvas.height = 100;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ff0000";
    ctx.fillRect(0, 0, 100, 100);
    ctx.fillStyle = "#0000ff";
    ctx.fillRect(100, 0, 100, 100);
    return canvas.toDataURL("image/png").split(",")[1];
  });

  // Responde como logoUrl la imagen que se subió, para medirla en la página
  await page.route("**/api/business/logo", async (route) => {
    const req = route.request();
    const body = req.postDataBuffer()!;
    const boundary = `--${/boundary=(.+)$/.exec(req.headers()["content-type"])![1]}`;
    const start = body.indexOf("\r\n\r\n") + 4;
    const end = body.indexOf(`\r\n${boundary}`, start);
    const type = /Content-Type: (\S+)/i.exec(body.subarray(0, start).toString())![1];
    await route.fulfill({
      json: {
        logoUrl: `data:${type};base64,${body.subarray(start, end).toString("base64")}`,
      },
    });
  });

  await page.locator('input[type="file"]').setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: Buffer.from(wide, "base64"),
  });
  const cropper = page.getByRole("dialog", { name: "Ajustar logo" });
  const area = cropper.getByRole("group", { name: /Encuadre del logo/ });
  await expect(area.locator("img")).toBeVisible();
  // Arrastrar a la derecha deja a la vista solo la mitad izquierda (roja)
  const box = (await area.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  await cropper.getByRole("button", { name: "Guardar logo" }).click();

  // Cuadrado de 512 px, rojo de un borde al otro
  const logo = page.getByRole("img", { name: "Logo del negocio" });
  await expect(logo).toHaveAttribute("src", /^data:image\//);
  const pixels = await logo.evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const at = (x: number) => [...ctx.getImageData(x, 256, 1, 1).data.slice(0, 3)];
    return { w: img.naturalWidth, h: img.naturalHeight, left: at(10), right: at(500) };
  });
  expect(pixels.w).toBe(512);
  expect(pixels.h).toBe(512);
  for (const [r, g, b] of [pixels.left, pixels.right]) {
    expect(r).toBeGreaterThan(200);
    expect(g + b).toBeLessThan(60);
  }
});

test("el logo se sube en dos versiones: el recorte circular y el original con su proporción", async ({
  page,
}) => {
  await loginAsDemo(page);
  await page.goto("/dashboard/settings");
  await expect(page.getByText("Sin logo")).toBeVisible();

  // Imagen apaisada (200 × 100)
  const wide = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 200;
    canvas.height = 100;
    canvas.getContext("2d")!.fillRect(0, 0, 200, 100);
    return canvas.toDataURL("image/png").split(",")[1];
  });

  // Responde con las dos partes que se subieron, como logoUrl y logoFullUrl
  await page.route("**/api/business/logo", async (route) => {
    const req = route.request();
    const body = req.postDataBuffer()!;
    const boundary = `--${/boundary=(.+)$/.exec(req.headers()["content-type"])![1]}`;
    const parts: Record<string, string> = {};
    let at = body.indexOf(boundary);
    while (at >= 0) {
      const head = body.indexOf("\r\n\r\n", at);
      const next = body.indexOf(`\r\n${boundary}`, head);
      if (head < 0 || next < 0) break;
      const headers = body.subarray(at, head).toString();
      const name = /name="([^"]+)"/.exec(headers)![1];
      const type = /Content-Type: (\S+)/i.exec(headers)![1];
      parts[name] = `data:${type};base64,${body.subarray(head + 4, next).toString("base64")}`;
      at = body.indexOf(boundary, next + 2);
    }
    await route.fulfill({
      json: { logoUrl: parts.logo, logoFullUrl: parts.logoFull },
    });
  });

  await page.locator('input[type="file"]').setInputFiles({
    name: "logo.png",
    mimeType: "image/png",
    buffer: Buffer.from(wide, "base64"),
  });
  const cropper = page.getByRole("dialog", { name: "Ajustar logo" });
  await expect(
    cropper.getByRole("group", { name: /Encuadre del logo/ }).locator("img"),
  ).toBeVisible();
  await cropper.getByRole("button", { name: "Guardar logo" }).click();

  const preview = page.getByRole("img", { name: "Logo del negocio" });
  const size = () =>
    preview.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      return [img.naturalWidth, img.naturalHeight];
    });
  // En el clásico, la miniatura es el recorte: 512 × 512
  await expect(preview).toHaveAttribute("src", /^data:image\//);
  expect(await size()).toEqual([512, 512]);
  // Con la Vitrina elegida (sin guardar), el original: 200 × 100, sin agrandar
  const showcase = page.getByRole("radio", { name: /Vitrina/ });
  await page.locator("label").filter({ has: showcase }).click();
  await expect.poll(size).toEqual([200, 100]);
  // No se guardó el estilo: el negocio demo sigue en el clásico
  await page.reload();
  await expect(page.getByRole("radio", { name: /Clásico/ })).toBeChecked();
});
