import { expect, test } from "@playwright/test";
import { DEMO, loginAsDemo } from "./helpers";

// Como lo deja el seed
const ORIGINAL = {
  name: "Peluquería Demo",
  phone: "+56 9 1234 5678",
  address: "Av. Providencia 1234, Providencia",
};

// El dueño cambia el nombre, el teléfono y la dirección de su negocio en
// Ajustes: el encabezado del panel se actualiza y el teléfono y la dirección
// (con su enlace a Google Maps) aparecen en su página pública
test("el dueño edita nombre, teléfono y dirección y se ven en el panel y en su página", async ({
  page,
}) => {
  await loginAsDemo(page);
  // Parte de los datos del seed aunque una corrida anterior los haya dejado
  // distintos (la base local no se reinicia entre corridas)
  await page.request.patch("/api/business", { data: ORIGINAL });
  await page.goto("/dashboard/settings");
  const name = page.getByLabel("Nombre del negocio");
  // Desde el inicio: en Ajustes también está "Correo o teléfono del cliente"
  // (y exact no sirve, la etiqueta incluye su ayuda)
  const phone = page.getByLabel(/^Teléfono/);
  const address = page.getByLabel("Dirección");
  await expect(name).toHaveValue(ORIGINAL.name);
  await expect(address).toHaveValue(ORIGINAL.address);

  try {
    await name.fill("Peluquería Demo Centro");
    await phone.fill("+56 9 5555 0000");
    await address.fill("Av. Irarrázaval 2401, local 3, Ñuñoa");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Guardado." }),
    ).toBeVisible();
    await expect(
      page.getByText("Peluquería Demo Centro").first(),
    ).toBeVisible();

    // Un teléfono con letras se rechaza con un mensaje claro
    await phone.fill("llámame");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(
      page.getByText("El teléfono solo puede tener números"),
    ).toBeVisible();

    await page.goto(`/${DEMO.slug}`);
    await expect(
      page.getByRole("heading", { name: "Peluquería Demo Centro" }),
    ).toBeVisible();
    // Un celular abre WhatsApp, en otra pestaña
    const whatsapp = page.getByRole("link", { name: "WhatsApp +56 9 5555 0000" });
    await expect(whatsapp).toHaveAttribute("href", "https://wa.me/56955550000");
    await expect(whatsapp).toHaveAttribute("target", "_blank");
    const maps = page.getByRole("link", {
      name: "Av. Irarrázaval 2401, local 3, Ñuñoa",
    });
    await expect(maps).toHaveAttribute(
      "href",
      "https://www.google.com/maps/search/?api=1&query=Av.%20Irarr%C3%A1zaval%202401%2C%20local%203%2C%20%C3%91u%C3%B1oa",
    );
    await expect(maps).toHaveAttribute("target", "_blank");

    // Sin dirección, la página no muestra el enlace. Un fijo (sin WhatsApp)
    // llama, y sin código de país se asume Chile
    await page.request.patch("/api/business", {
      data: { address: "", phone: "22 123 4567" },
    });
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Peluquería Demo Centro" }),
    ).toBeVisible();
    await expect(page.locator('a[href*="google.com/maps"]')).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "22 123 4567" }),
    ).toHaveAttribute("href", "tel:221234567");
    await page.request.patch("/api/business", { data: { phone: "9 8765 4321" } });
    await page.reload();
    await expect(
      page.getByRole("link", { name: "WhatsApp 9 8765 4321" }),
    ).toHaveAttribute("href", "https://wa.me/56987654321");
  } finally {
    // Deja el negocio demo como estaba
    await page.request.patch("/api/business", { data: ORIGINAL });
  }
});

// El dueño pone el Instagram del negocio en Ajustes (pegando el enlace de su
// perfil, como lo copia la app) y sus clientes lo ven en la página pública, en
// los dos estilos, con un enlace a su perfil
test("el dueño pone su Instagram y se ve en su página, en cada estilo", async ({
  page,
}) => {
  await loginAsDemo(page);
  await page.request.patch("/api/business", {
    data: { instagram: null, publicStyle: "CLASSIC" },
  });
  await page.goto("/dashboard/settings");
  const instagram = page.getByLabel("Instagram");
  await expect(instagram).toHaveValue("");

  try {
    await instagram.fill(
      "https://www.instagram.com/Peluqueria.Demo.Providencia_CL/?igsh=abc123",
    );
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Guardado." }),
    ).toBeVisible();
    // Queda solo el usuario, en minúsculas
    await expect(instagram).toHaveValue("@peluqueria.demo.providencia_cl");

    // Algo que no es un usuario se rechaza con un mensaje claro
    await instagram.fill("peluquería demo");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(
      page.getByText("Escribe tu usuario de Instagram"),
    ).toBeVisible();

    for (const style of ["CLASSIC", "SHOWCASE", "COVER"]) {
      await page.request.patch("/api/business", { data: { publicStyle: style } });
      await page.goto(`/${DEMO.slug}`);
      const link = page.getByRole("link", {
        name: "Instagram @peluqueria.demo.providencia_cl",
      });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute(
        "href",
        "https://www.instagram.com/peluqueria.demo.providencia_cl/",
      );
      await expect(link).toHaveAttribute("target", "_blank");
      // Un usuario largo (30, el máximo de Instagram) cabe en la pantalla más
      // angosta sin desplazamiento lateral
      await page.setViewportSize({ width: 280, height: 640 });
      await expect(link).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(280);
      await page.setViewportSize({ width: 1280, height: 720 });
    }

    // Sin Instagram, la página no muestra el enlace
    await page.request.patch("/api/business", { data: { instagram: "" } });
    await page.reload();
    await expect(
      page.getByRole("heading", { name: ORIGINAL.name }),
    ).toBeVisible();
    await expect(page.locator('a[href*="instagram.com"]')).toHaveCount(0);
  } finally {
    await page.request.patch("/api/business", {
      data: { instagram: null, publicStyle: "CLASSIC" },
    });
  }
});

// El dueño cambia el rubro en Ajustes: se guarda, el panel sigue funcionando y
// solo se manda si cambió (un backend anterior no lo conocería)
test("el dueño cambia el rubro de su negocio en Ajustes", async ({ page }) => {
  await loginAsDemo(page);
  await page.request.patch("/api/business", { data: { kind: "HAIR" } });
  await page.goto("/dashboard/settings");
  const kind = page.getByRole("combobox", { name: "Rubro" });
  await expect(kind).toHaveValue("HAIR");
  // Están todos los rubros, con sus nombres
  await expect(kind.getByRole("option")).toHaveText([
    "Barbería y peluquería",
    "Estética",
    "Dentista",
    "Mecánico",
    "Canchas",
    "Otro",
  ]);

  try {
    // Sin cambiar el rubro, no se manda
    const unchanged = page.waitForRequest(
      (r) => r.url().endsWith("/api/business") && r.method() === "PATCH",
    );
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    expect((await unchanged).postDataJSON()).not.toHaveProperty("kind");
    await expect(
      page.getByRole("status").filter({ hasText: "Guardado." }),
    ).toBeVisible();

    await kind.selectOption({ label: "Dentista" });
    const changed = page.waitForRequest(
      (r) => r.url().endsWith("/api/business") && r.method() === "PATCH",
    );
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    expect((await changed).postDataJSON()).toMatchObject({ kind: "DENTAL" });
    await expect(
      page.getByRole("status").filter({ hasText: "Guardado." }),
    ).toBeVisible();

    await page.reload();
    await expect(kind).toHaveValue("DENTAL");
    expect(
      (await (await page.request.get("/api/auth/me")).json()).membership
        .business.kind,
    ).toBe("DENTAL");
  } finally {
    await page.request.patch("/api/business", { data: { kind: "HAIR" } });
  }
});
