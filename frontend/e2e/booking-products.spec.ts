import { expect, test } from "@playwright/test";
import { DEMO, loginAsDemo, loginAsStaff, STAFF, workdayFrom } from "./helpers";

// Los productos de una reserva (docs/plan-productos.md, PR 2c): la reserva se
// crea por la API (la página pública todavía no ofrece productos, PR 2d), y se
// ven en la Agenda de la dueña y del profesional que la atiende y en
// /reserva/[token], con el total. Los correos los prueban
// notifications.service.spec.ts y las de integración
const run = Date.now().toString(36);
const customer = `Productos E2E ${run}`;
const price = (n: number) => `$${n.toLocaleString("es-CL")}`;

test("la Agenda y el enlace de la reserva muestran los productos sumados", async ({
  page,
}) => {
  const business = await (
    await page.request.get(`/api/public/${DEMO.slug}`)
  ).json();
  const diego = business.members.find((m: { displayName: string }) =>
    m.displayName.startsWith(STAFF.name),
  );
  // Un servicio con precio que hace Diego, para que el total lo sume
  const service = business.services.find(
    (s: { id: string; price: number | null }) =>
      s.price !== null &&
      diego.services.some((d: { serviceId: string }) => d.serviceId === s.id),
  );
  const product = (name: string) =>
    business.products.find((p: { name: string }) => p.name === name);
  const shampoo = product("Shampoo sin sulfatos");
  const wax = product("Cera mate");

  // Un día al azar: en local quedan las reservas de otras corridas
  let booking: {
    manageToken: string;
    products: { name: string; quantity: number; unitPrice: number }[];
  } | null = null;
  let date = "";
  for (let days = 60 + Math.floor(Math.random() * 120); !booking; days++) {
    date = workdayFrom(days);
    const { slots } = await (
      await page.request.get(
        `/api/public/${DEMO.slug}/availability?serviceId=${service.id}&date=${date}&memberId=${diego.id}`,
      )
    ).json();
    if (!slots.length) continue;
    const res = await page.request.post(`/api/public/${DEMO.slug}/bookings`, {
      data: {
        serviceId: service.id,
        memberId: diego.id,
        startsAt: slots[0],
        name: customer,
        email: `e2e-productos-${run}@ejemplo.cl`,
        phone: "+56933335555",
        products: [
          { productId: shampoo.id, quantity: 2 },
          { productId: wax.id, quantity: 1 },
        ],
      },
    });
    expect(res.status()).toBe(201);
    booking = await res.json();
  }
  // Lo que responde crear la reserva, para el comprobante (PR 2e)
  expect(booking.products).toEqual([
    { name: "Shampoo sin sulfatos", quantity: 2, unitPrice: shampoo.price },
    { name: "Cera mate", quantity: 1, unitPrice: wax.price },
  ]);

  // La dueña, en la Agenda: bajo el servicio, cada producto con su cantidad
  await loginAsDemo(page);
  await page.goto(`/dashboard/agenda?date=${date}`);
  const card = page.getByRole("listitem").filter({ hasText: customer });
  await expect(card).toContainText(service.name);
  await expect(card.getByText("+ Shampoo sin sulfatos × 2")).toBeVisible();
  await expect(card.getByText("+ Cera mate × 1")).toBeVisible();

  // El profesional, en las suyas, también
  await page.context().clearCookies();
  await loginAsStaff(page);
  await page.goto(`/dashboard/agenda?date=${date}`);
  const own = page.getByRole("listitem").filter({ hasText: customer });
  await expect(own.getByText("+ Shampoo sin sulfatos × 2")).toBeVisible();
  await expect(own.getByText("+ Cera mate × 1")).toBeVisible();

  // El cliente, en su enlace: cada producto con lo que suma y el total, que
  // incluye el servicio
  await page.context().clearCookies();
  await page.goto(`/reserva/${booking.manageToken}`);
  await expect(page.getByRole("heading", { name: "Tu reserva" })).toBeVisible();
  const products = page.getByRole("definition");
  await expect(page.getByText("Sumaste a tu reserva")).toBeVisible();
  await expect(page.getByText("Shampoo sin sulfatos × 2")).toBeVisible();
  await expect(products.getByText(price(2 * shampoo.price))).toBeVisible();
  await expect(page.getByText("Cera mate × 1")).toBeVisible();
  await expect(products.getByText(price(wax.price))).toBeVisible();
  await expect(
    page.getByRole("term").filter({ hasText: /^Total$/ }),
  ).toBeVisible();
  await expect(
    products.getByText(price(service.price + 2 * shampoo.price + wax.price)),
  ).toBeVisible();
});

test("una reserva sin productos no muestra la sección ni el total", async ({
  page,
}) => {
  const business = await (
    await page.request.get(`/api/public/${DEMO.slug}`)
  ).json();
  const service = business.services.find(
    (s: { price: number | null }) => s.price !== null,
  );
  let token = "";
  for (let days = 60 + Math.floor(Math.random() * 120); !token; days++) {
    const date = workdayFrom(days);
    const { slots } = await (
      await page.request.get(
        `/api/public/${DEMO.slug}/availability?serviceId=${service.id}&date=${date}`,
      )
    ).json();
    if (!slots.length) continue;
    const res = await page.request.post(`/api/public/${DEMO.slug}/bookings`, {
      data: {
        serviceId: service.id,
        startsAt: slots[0],
        name: `Sin productos E2E ${run}`,
        email: `e2e-sin-productos-${run}@ejemplo.cl`,
        phone: "+56933336666",
      },
    });
    expect(res.status()).toBe(201);
    token = (await res.json()).manageToken;
  }
  await page.goto(`/reserva/${token}`);
  await expect(page.getByText(service.name)).toBeVisible();
  await expect(page.getByText("Sumaste a tu reserva")).toHaveCount(0);
  await expect(page.getByText(/^Total$/)).toHaveCount(0);
});

test("con un servicio sin precio no muestra el total, sino que se paga en el local", async ({
  page,
}) => {
  const business = await (
    await page.request.get(`/api/public/${DEMO.slug}`)
  ).json();
  const service = business.services[0];
  const cera = business.products.find(
    (p: { name: string }) => p.name === "Cera mate",
  );
  let token = "";
  for (let days = 60 + Math.floor(Math.random() * 120); !token; days++) {
    const date = workdayFrom(days);
    const { slots } = await (
      await page.request.get(
        `/api/public/${DEMO.slug}/availability?serviceId=${service.id}&date=${date}`,
      )
    ).json();
    if (!slots.length) continue;
    const res = await page.request.post(`/api/public/${DEMO.slug}/bookings`, {
      data: {
        serviceId: service.id,
        startsAt: slots[0],
        name: `Sin precio E2E ${run}`,
        email: `e2e-sin-precio-${run}@ejemplo.cl`,
        phone: "+56933337777",
        products: [{ productId: cera.id, quantity: 1 }],
      },
    });
    expect(res.status()).toBe(201);
    token = (await res.json()).manageToken;
  }
  // La demo no tiene servicios sin precio: el backend responde total null en
  // ese caso (manage.service.int-spec.ts), aquí se simula su respuesta
  await page.route(`**/api/public/bookings/${token}`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), total: null },
    });
  });
  await page.goto(`/reserva/${token}`);
  await expect(page.getByText("Cera mate × 1")).toBeVisible();
  await expect(
    page.getByText("Los servicios sin precio se pagan en el local."),
  ).toBeVisible();
  await expect(page.getByText(/^Total$/)).toHaveCount(0);
});
