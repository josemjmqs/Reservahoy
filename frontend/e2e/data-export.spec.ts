import { readFileSync } from "fs";
import { expect, test, type Page } from "@playwright/test";
import { DEMO, loginAsDemo, loginAsStaff } from "./helpers";

// "Descargar mis datos" en Ajustes (docs/plan-borrado.md, PR 3b): el dueño
// descarga dos planillas CSV con sus clientes y sus reservas. El contenido
// completo (zona horaria, pago, escape de fórmulas) lo prueba
// business-export.service.int-spec.ts
async function download(page: Page, name: string) {
  const section = page.getByRole("region", { name: "Descargar mis datos" });
  const started = page.waitForEvent("download");
  await section.getByRole("link", { name }).click();
  const file = await started;
  const csv = readFileSync((await file.path())!, "utf8");
  return { filename: file.suggestedFilename(), csv };
}

test("el dueño descarga sus clientes, sus reservas y sus pedidos en CSV", async ({
  page,
}) => {
  await loginAsDemo(page);
  await page.goto("/dashboard/settings");

  const customers = await download(page, "Clientes (CSV)");
  expect(customers.filename).toMatch(
    new RegExp(`^clientes-${DEMO.slug}-\\d{4}-\\d{2}-\\d{2}\\.csv$`),
  );
  // Con BOM, para que Excel lea los acentos
  expect(customers.csv.startsWith("﻿")).toBe(true);
  const [header, ...rows] = customers.csv.slice(1).trimEnd().split("\r\n");
  expect(header).toBe("Nombre,Correo,Teléfono,Cliente desde,Reservas");
  // Los clientes del seed
  expect(
    rows.some((r) => r.startsWith("Valentina Muñoz,valentina@ejemplo.cl,")),
  ).toBe(true);

  const bookings = await download(page, "Reservas (CSV)");
  expect(bookings.filename).toMatch(
    new RegExp(`^reservas-${DEMO.slug}-\\d{4}-\\d{2}-\\d{2}\\.csv$`),
  );
  expect(bookings.csv.startsWith("﻿")).toBe(true);
  expect(bookings.csv.slice(1).split("\r\n")[0]).toBe(
    "Fecha,Inicio,Término,Servicios,Productos,Profesional,Estado,Cliente,Correo,Teléfono,Notas,Pago,Monto del pago,Total,Devuelto,Reservada el",
  );
  expect(bookings.csv).toContain("valentina@ejemplo.cl");

  // La demo local vende productos: también la de pedidos
  // (docs/plan-productos.md, 3c)
  const orders = await download(page, "Pedidos (CSV)");
  expect(orders.filename).toMatch(
    new RegExp(`^pedidos-${DEMO.slug}-\\d{4}-\\d{2}-\\d{2}\\.csv$`),
  );
  expect(orders.csv.slice(1).split("\r\n")[0]).toBe(
    "Pedido el,Productos,Total,Estado,Cliente,Correo,Teléfono,Notas,Listo el,Cerrado el,Motivo de cancelación",
  );
});

test("el profesional no ve la descarga", async ({ page }) => {
  await loginAsStaff(page);
  await page.goto("/dashboard/settings");
  await expect(page.getByRole("heading", { name: "Ajustes" })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Descargar mis datos" }),
  ).toHaveCount(0);
});

test("los términos dicen que la copia se descarga desde Ajustes", async ({
  page,
}) => {
  await page.goto("/terminos");
  await expect(page.locator("main")).toContainText(
    'descargar una copia de tus clientes y reservas desde tu panel (Ajustes, "Descargar mis datos")',
  );
});
