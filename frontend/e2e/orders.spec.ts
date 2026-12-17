import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { closeDb, deleteOrders } from "./db";
import { AUTH_FILE, DEMO, loginAsDemo, loginAsReception, loginAsStaff } from "./helpers";

// Pedidos en el panel (docs/plan-productos.md, 3c): la franja de la Agenda, la
// lista con sus botones (listo, volver a recibido, retirado y cancelar con
// diálogo) y las listas de retirados y cancelados. Los pedidos se crean con la
// API pública (3a-2), en el negocio demo, y se borran al final. Las reglas de
// cada cambio de estado y los avisos los prueban las de integración del backend

const run = Date.now().toString(36);
const created: string[] = [];
let api: APIRequestContext;

test.beforeAll(async ({ playwright }, testInfo) => {
  api = await playwright.request.newContext({
    baseURL: testInfo.project.use.baseURL,
    storageState: AUTH_FILE,
  });
});

test.afterAll(async () => {
  await deleteOrders(created);
  await closeDb();
  await api?.dispose();
});

// Un pedido de dos productos del seed (Shampoo × 2 y Cera mate × 1), como lo
// haría un cliente desde la página pública
async function order(name: string, extra: Record<string, string> = {}) {
  const business = await (await api.get(`/api/public/${DEMO.slug}`)).json();
  const product = (n: string) =>
    business.products.find((p: { name: string }) => p.name === n).id;
  const res = await api.post(`/api/public/${DEMO.slug}/orders`, {
    data: {
      products: [
        { productId: product("Shampoo sin sulfatos"), quantity: 2 },
        { productId: product("Cera mate"), quantity: 1 },
      ],
      name,
      email: `e2e-pedido-${name.split(" ")[1].toLowerCase()}-${run}@ejemplo.cl`,
      ...extra,
    },
  });
  expect(res.status()).toBe(201);
  const { id } = await res.json();
  created.push(id);
  return id as string;
}

const card = (page: Page, name: string) =>
  page.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });

test("el dueño ve la franja en la Agenda, marca un pedido listo, lo vuelve a recibido y lo entrega", async ({
  page,
}) => {
  const name = `Pedido Ana ${run}`;
  await order(name, { phone: "+56 9 5555 1234", notes: "Lo retira su hermano" });

  await loginAsDemo(page);
  // La franja cuenta todos los abiertos del negocio (otras pruebas pueden
  // tener los suyos) y lleva a Pedidos
  await page.getByRole("link", { name: /^\d+ pedidos? por retirar/ }).click();
  await expect(page).toHaveURL(/\/dashboard\/orders$/);
  await expect(page.getByRole("heading", { name: "Pedidos", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Pedidos", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );

  const ana = card(page, name);
  await expect(ana).toContainText("Recibido");
  await expect(ana).toContainText(`e2e-pedido-ana-${run}@ejemplo.cl · +56 9 5555 1234`);
  await expect(ana).toContainText("Shampoo sin sulfatos × 2$25.980");
  await expect(ana).toContainText("Cera mate × 1$8.990");
  await expect(ana).toContainText("Total$34.970");
  await expect(ana).toContainText("Nota: Lo retira su hermano");
  await expect(ana).toContainText(/Pedido (recién|hace \d+ min)/);
  await expect(ana.getByRole("button", { name: "Volver a recibido" })).toHaveCount(0);

  // Listo: le avisa por correo
  await ana.getByRole("button", { name: "Listo para retirar" }).click();
  await expect(page.getByRole("status")).toHaveText(
    `Le avisamos a ${name} por correo que su pedido está listo para retirar.`,
  );
  await expect(ana).toContainText("Listo para retirar");
  await expect(ana).toContainText(/· listo (recién|hace \d+ min)/);
  await expect(ana.getByRole("button", { name: "Listo para retirar" })).toHaveCount(0);

  // Por si se marcó por error
  await ana.getByRole("button", { name: "Volver a recibido" }).click();
  await expect(ana.getByRole("button", { name: "Listo para retirar" })).toBeVisible();
  await expect(ana.getByText("Recibido", { exact: true })).toBeVisible();

  // Retirado: sale de los abiertos y queda en Retirados
  await ana.getByRole("button", { name: "Retirado" }).click();
  await expect(ana).toHaveCount(0);
  await page.getByRole("button", { name: "Retirados" }).click();
  await expect(page.getByRole("button", { name: "Retirados" })).toHaveAttribute("aria-pressed", "true");
  await expect(card(page, name)).toContainText(/Retirado el \w+ \d+ de \w+ a las \d{2}:\d{2}/);
  await expect(card(page, name).getByRole("button")).toHaveCount(0);
});

test("cancelar pide confirmación, le escribe al cliente con el motivo y queda en Cancelados", async ({
  page,
}) => {
  const name = `Pedido Bea ${run}`;
  await order(name);

  await loginAsDemo(page);
  await page.goto("/dashboard/orders");
  const bea = card(page, name);
  await bea.getByRole("button", { name: "Cancelar" }).click();
  const dialog = page.getByRole("dialog", { name: "¿Cancelar este pedido?" });
  await expect(dialog).toContainText(`${name} · Shampoo sin sulfatos × 2, Cera mate × 1`);
  await expect(dialog).toContainText("Total $34.970");
  await expect(dialog).toContainText(`Le enviaremos un correo a e2e-pedido-bea-${run}@ejemplo.cl`);

  // Volver no lo cancela
  await dialog.getByRole("button", { name: "Volver" }).click();
  await expect(dialog).toBeHidden();
  await expect(bea).toContainText("Recibido");

  await bea.getByRole("button", { name: "Cancelar" }).click();
  await dialog.getByLabel("Motivo (opcional)").fill("Se nos acabó la cera");
  await dialog.getByRole("button", { name: "Sí, cancelar" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("status")).toHaveText(
    `Le avisamos a ${name} por correo que cancelaste su pedido.`,
  );
  await expect(bea).toHaveCount(0);

  await page.getByRole("button", { name: "Cancelados" }).click();
  await expect(card(page, name)).toContainText(/Cancelado el /);
  await expect(card(page, name)).toContainText("Motivo: Se nos acabó la cera");
});

test("recepción maneja los pedidos; el profesional no los ve", async ({ page }) => {
  const name = `Pedido Caro ${run}`;
  await order(name);

  await loginAsReception(page);
  await page.getByRole("navigation", { name: "Secciones del panel" }).getByRole("link", { name: "Pedidos" }).click();
  const caro = card(page, name);
  await caro.getByRole("button", { name: "Listo para retirar" }).click();
  await expect(caro).toContainText("Listo para retirar");

  await page.context().clearCookies();
  await loginAsStaff(page);
  await expect(page.getByRole("link", { name: /pedidos? por retirar/ })).toHaveCount(0);
  await expect(
    page.getByRole("navigation", { name: "Secciones del panel" }).getByRole("link", { name: "Pedidos" }),
  ).toHaveCount(0);
  await page.goto("/dashboard/orders");
  await expect(page).toHaveURL(/\/dashboard\/agenda$/);
});

test("otra persona lo cambió mientras tanto: dice por qué y muestra cómo quedó", async ({ page }) => {
  const name = `Pedido Dani ${run}`;
  const id = await order(name);

  await loginAsDemo(page);
  await page.goto("/dashboard/orders");
  const dani = card(page, name);
  await expect(dani).toContainText("Recibido");
  // Lo entregan desde otro equipo
  const res = await api.patch(`/api/orders/${id}/status`, { data: { status: "PICKED_UP" } });
  expect(res.status()).toBe(200);

  await dani.getByRole("button", { name: "Listo para retirar" }).click();
  await expect(page.getByText("El pedido está retirado: no se puede marcar como listo para retirar")).toBeVisible();
  await expect(dani).toHaveCount(0);
});
