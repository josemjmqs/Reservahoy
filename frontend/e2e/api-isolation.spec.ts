import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import {
  closeDb,
  createOrder,
  deleteOrders,
  deleteProduct,
  deletePushSubscriptionsByEmail,
  deleteSupportRequestsByEmail,
} from "./db";
import {
  expect,
  request,
  test,
  type APIRequestContext,
  type APIResponse,
} from "@playwright/test";

// Aislamiento entre negocios en TODA la API, con peticiones HTTP reales:
// - sin sesión, cada ruta del panel responde 401
// - con la sesión de otro negocio, nunca se ve ni se cambia nada ajeno (404 / 400)
// - con la sesión de un profesional (STAFF) del negocio A, solo ve y cambia lo
//   suyo: lo de otro profesional responde 404 y lo que es solo del dueño, 403
// - con la sesión de recepción (RECEPTION) del negocio A, ve y cambia la agenda
//   y los bloqueos de todos, y lo que es solo del dueño responde 403
// Negocio A = demo del seed (dueña Camila, profesional Diego y recepción Rita,
// los tres con cuenta).
// Negocio B = uno nuevo registrado por la prueba.

const API = process.env.E2E_API_URL ?? "http://localhost:3000";
const run = Date.now().toString(36);
// El teléfono del cliente de la reserva de recepción, otro en cada corrida
const customerPhone = `+569${String(Date.now()).slice(-8)}`;

// Cada contexto usa su propia IP (X-Forwarded-For; el backend confía en un proxy)
// para no chocar con el límite de 60 peticiones por minuto por IP
const context = (ip: string) =>
  request.newContext({
    baseURL: API,
    extraHTTPHeaders: { "X-Forwarded-For": ip },
  });

const dateIn = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", {
    timeZone: "America/Santiago",
  });
const range = `from=${dateIn(-7)}&to=${dateIn(14)}`;

const OWNER_EMAIL = "demo@reservahoy.local";
// Equipo con avisos push de la dueña: los demás no lo pueden renovar ni borrar
const ownerEndpoint = `https://fcm.googleapis.com/fcm/send/e2e-owner-${run}`;
const STAFF_EMAIL = "diego@reservahoy.local";
const RECEPTION_EMAIL = "recepcion@reservahoy.local";

interface Ids {
  member: string;
  service: string;
  product: string;
  order: string; // un pedido recibido (NEW), con `product`
  booking: string;
  bookingDate: string; // el día de `booking`, en la zona del negocio
  block: string; // bloqueo de todo el negocio
  ownerBlock: string; // bloqueo solo de la dueña
  customer: string; // un cliente del negocio A (el de la reserva de recepción)
  customerEmail: string;
  customerPhone: string;
}
type Call = (ctx: APIRequestContext, a: Ids) => Promise<APIResponse>;
// Estado esperado (o varios aceptables) o una revisión propia de la respuesta
type Outcome =
  | number
  | number[]
  | ((res: APIResponse, a: Ids) => Promise<void>);

async function expectOutcome(res: APIResponse, expected: Outcome, a: Ids) {
  if (typeof expected === "function") {
    expect(res.status()).toBe(200);
    await expected(res, a);
  } else {
    expect([expected].flat()).toContain(res.status());
  }
}

// Rutas que no requieren sesión (públicas o de autenticación)
const PUBLIC_ROUTES = [
  "GET /",
  "GET /health",
  "GET /health/live",
  "POST /auth/register",
  "POST /auth/login",
  "POST /auth/demo",
  "POST /auth/logout",
  "POST /auth/forgot-password",
  "POST /auth/reset-password",
  "POST /auth/verify-email",
  "GET /public/:slug",
  "GET /public/:slug/availability",
  "POST /public/:slug/bookings",
  "GET /public/bookings/:token",
  "POST /public/bookings/:token/payment",
  "POST /public/bookings/:token/cancel",
  "POST /public/:slug/orders",
  "GET /public/orders/:token",
  "POST /public/orders/:token/payment",
  "POST /public/orders/:token/cancel",
  "POST /payments/webhook",
  "GET /invitations/:token",
  "POST /invitations/:token/accept",
];

// Rutas del panel: cómo llamarlas apuntando a recursos de la dueña del negocio A
// y qué debe responder cada sesión: `other` (dueño del negocio B), `staff`
// (profesional del negocio A) y `reception` (recepción del negocio A). Los tres
// son obligatorios en cada ruta nueva. Recepción sí puede cambiar la agenda y
// los bloqueos de otros: sus llamadas apuntan a una reserva y un bloqueo propios
// de la prueba (`forReception`), así la reserva y el bloqueo que se revisan al
// final siguen intactos
const PANEL_ROUTES: Record<
  string,
  { call: Call; other: Outcome; staff: Outcome; reception: Outcome }
> = {
  "GET /auth/me": {
    call: (c) => c.get("/auth/me"),
    other: async (res) => {
      expect((await res.json()).email).not.toBe("demo@reservahoy.local");
    },
    staff: async (res) => {
      const me = await res.json();
      expect(me.email).toBe(STAFF_EMAIL);
      expect(me.membership.role).toBe("STAFF");
    },
    reception: async (res) => {
      const me = await res.json();
      expect(me.email).toBe(RECEPTION_EMAIL);
      expect(me.membership.role).toBe("RECEPTION");
    },
  },
  "POST /auth/resend-verification": {
    // B reenvía su propio correo: no toca nada de A
    call: (c) => c.post("/auth/resend-verification"),
    other: [200, 429],
    staff: [200, 429],
    reception: [200, 429],
  },
  "GET /agenda": {
    call: (c, a) => c.get(`/agenda?${range}&memberId=${a.member}`),
    other: 404,
    staff: 404, // la agenda de otro profesional
    // la agenda de otro miembro (la dueña tiene reservas en el rango)
    reception: async (res, a) => {
      const members = (await res.json()).map(
        (b: { member: { id: string } }) => b.member.id,
      );
      expect(members.length).toBeGreaterThan(0);
      expect(new Set(members)).toEqual(new Set([a.member]));
    },
  },
  "GET /agenda/grid": {
    call: (c, a) => c.get(`/agenda/grid?date=${a.bookingDate}`),
    // Su propio negocio: ninguna columna ni reserva de A
    other: async (res, a) => {
      const grid = await res.json();
      const members = grid.members.map((m: { id: string }) => m.id);
      expect(members).not.toContain(a.member);
      expect(grid.bookings.map((b: { id: string }) => b.id)).not.toContain(
        a.booking,
      );
    },
    // Solo su columna y sus reservas, nunca las de la dueña
    staff: async (res, a) => {
      const grid = await res.json();
      expect(grid.members).toHaveLength(1);
      const own = grid.members[0].id;
      expect(own).not.toBe(a.member);
      for (const b of grid.bookings as { member: { id: string } }[]) {
        expect(b.member.id).toBe(own);
      }
    },
    // Todas las agendas, también la de la dueña con sus reservas de ese día
    reception: async (res, a) => {
      const grid = await res.json();
      const members = grid.members.map((m: { id: string }) => m.id);
      expect(members).toContain(a.member);
      expect(members.length).toBeGreaterThan(1);
      expect(
        grid.bookings.some(
          (b: { member: { id: string } }) => b.member.id === a.member,
        ),
      ).toBe(true);
    },
  },
  "GET /agenda/day-starts": {
    // Solo horas (dónde empieza cada día), de los horarios de su propio
    // negocio: no recibe un id de A
    call: (c) => c.get("/agenda/day-starts"),
    other: async (res) => {
      expect((await res.json()).dayStarts).toHaveLength(7);
    },
    staff: 200,
    reception: 200,
  },
  "GET /agenda/next": {
    call: (c, a) => c.get(`/agenda/next?memberId=${a.member}`),
    other: 404,
    staff: 404,
    reception: 200,
  },
  "POST /agenda/bookings": {
    // Una reserva anotada en la agenda de la dueña, ayer: la hora ya pasó
    call: (c, a) =>
      c.post("/agenda/bookings", {
        data: {
          serviceIds: [a.service],
          memberId: a.member,
          startsAt: `${dateIn(-1)}T14:00:00.000Z`,
          name: "Cliente por teléfono",
        },
      }),
    other: 404,
    staff: 404, // la agenda de otro profesional
    // Puede anotar en la agenda de cualquiera: llega hasta la hora, que no
    // está libre (así no se suma una reserva a la demo)
    reception: 409,
  },
  "PATCH /agenda/:id/status": {
    call: (c, a) =>
      c.patch(`/agenda/${a.booking}/status`, { data: { status: "CANCELLED" } }),
    other: 404,
    staff: 404, // una reserva de la dueña
    reception: async (res) => {
      expect((await res.json()).status).toBe("CANCELLED");
    },
  },
  "POST /agenda/:id/complete": {
    call: (c, a) => c.post(`/agenda/${a.booking}/complete`),
    other: 404,
    staff: 404, // una reserva de la dueña
    reception: 201, // la reserva de la prueba, ya cancelada: queda sin aviso
  },
  "GET /agenda/unmatched": {
    // Los pagos sin reserva de su propio negocio (ninguno): nada de A
    call: (c) => c.get("/agenda/unmatched"),
    other: async (res) => {
      expect(await res.json()).toEqual([]);
    },
    staff: 403, // solo los dueños: traen datos de clientes de todo el negocio
    reception: 403, // como el profesional: solo los dueños
  },
  "POST /agenda/unmatched/:id/resolve": {
    call: (c, a) => c.post(`/agenda/unmatched/${a.booking}/resolve`),
    other: 404,
    staff: 403,
    reception: 403,
  },
  "GET /services": {
    call: (c) => c.get("/services"),
    other: async (res, a) => {
      const ids = (await res.json()).map((s: { id: string }) => s.id);
      expect(ids).not.toContain(a.service);
    },
    staff: async (res, a) => {
      const ids = (await res.json()).map((s: { id: string }) => s.id);
      expect(ids).toContain(a.service);
    },
    reception: async (res, a) => {
      const ids = (await res.json()).map((s: { id: string }) => s.id);
      expect(ids).toContain(a.service);
    },
  },
  "POST /services": {
    // crea un servicio en B; no hay id de A que apuntar
    call: (c) =>
      c.post("/services", { data: { name: "Servicio B", durationMin: 30 } }),
    other: 201,
    staff: 403,
    reception: 403,
  },
  "PUT /services/order": {
    // ordenar los servicios de B con uno de A
    call: (c, a) => c.put("/services/order", { data: { ids: [a.service] } }),
    other: 404,
    staff: 403,
    reception: 403,
  },
  "PATCH /services/:id": {
    call: (c, a) =>
      c.patch(`/services/${a.service}`, { data: { name: "Hackeado" } }),
    other: 404,
    staff: 403,
    reception: 403,
  },
  "POST /services/:id/image": {
    // sin R2 configurado responde 503 antes de mirar el dueño; nunca 2xx
    call: (c, a) => c.post(`/services/${a.service}/image`),
    other: [404, 503],
    staff: 403, // el rol se revisa antes que R2
    reception: 403,
  },
  "DELETE /services/:id/image": {
    call: (c, a) => c.delete(`/services/${a.service}/image`),
    other: 404,
    staff: 403,
    reception: 403,
  },
  "DELETE /services/:id": {
    call: (c, a) => c.delete(`/services/${a.service}`),
    other: 404,
    staff: 403,
    reception: 403,
  },
  "GET /products": {
    call: (c) => c.get("/products"),
    other: async (res, a) => {
      const ids = (await res.json()).map((p: { id: string }) => p.id);
      expect(ids).not.toContain(a.product);
    },
    staff: async (res, a) => {
      // El profesional los ve, en solo lectura
      const ids = (await res.json()).map((p: { id: string }) => p.id);
      expect(ids).toContain(a.product);
    },
    reception: async (res, a) => {
      const ids = (await res.json()).map((p: { id: string }) => p.id);
      expect(ids).toContain(a.product);
    },
  },
  "POST /products": {
    // crea un producto en B; no hay id de A que apuntar
    call: (c) =>
      c.post("/products", { data: { name: "Producto B", price: 1000 } }),
    other: 201,
    staff: 403,
    reception: 403,
  },
  "PUT /products/order": {
    // ordenar los productos de B con uno de A
    call: (c, a) => c.put("/products/order", { data: { ids: [a.product] } }),
    other: 404,
    staff: 403,
    reception: 403,
  },
  "PATCH /products/:id": {
    call: (c, a) =>
      c.patch(`/products/${a.product}`, {
        data: { name: "Hackeado", active: false },
      }),
    other: 404,
    staff: 403,
    reception: 403,
  },
  "POST /products/:id/image": {
    // sin R2 configurado responde 503 antes de mirar el dueño; nunca 2xx
    call: (c, a) => c.post(`/products/${a.product}/image`),
    other: [404, 503],
    staff: 403, // el rol se revisa antes que R2
    reception: 403,
  },
  "DELETE /products/:id/image": {
    call: (c, a) => c.delete(`/products/${a.product}/image`),
    other: 404,
    staff: 403,
    reception: 403,
  },
  "GET /orders": {
    call: (c) => c.get("/orders"),
    other: async (res, a) => {
      const ids = (await res.json()).map((o: { id: string }) => o.id);
      expect(ids).not.toContain(a.order);
    },
    staff: 403, // los pedidos no son de ningún profesional
    reception: async (res, a) => {
      const ids = (await res.json()).map((o: { id: string }) => o.id);
      expect(ids).toContain(a.order);
    },
  },
  "PATCH /orders/:id/status": {
    call: (c, a) =>
      c.patch(`/orders/${a.order}/status`, { data: { status: "READY" } }),
    other: 404,
    staff: 403,
    // El pedido propio de la prueba (forReception.order)
    reception: async (res, a) => {
      expect(await res.json()).toMatchObject({ id: a.order, status: "READY" });
    },
  },
  "GET /members": {
    call: (c) => c.get("/members"),
    other: async (res, a) => {
      const ids = (await res.json()).map((m: { id: string }) => m.id);
      expect(ids).not.toContain(a.member);
    },
    staff: async (res, a) => {
      const ids = (await res.json()).map((m: { id: string }) => m.id);
      expect(ids).toContain(a.member);
    },
    reception: async (res, a) => {
      const ids = (await res.json()).map((m: { id: string }) => m.id);
      expect(ids).toContain(a.member);
    },
  },
  "POST /members": {
    // asignarle a un profesional de B un servicio de A
    call: (c, a) =>
      c.post("/members", {
        data: { displayName: "Intruso", serviceIds: [a.service] },
      }),
    other: 400,
    staff: 403,
    reception: 403,
  },
  "PATCH /members/:id": {
    call: (c, a) =>
      c.patch(`/members/${a.member}`, { data: { active: false } }),
    other: 404,
    staff: 403,
    reception: 403,
  },
  "POST /members/:id/image": {
    // sin R2 configurado responde 503 antes de mirar el miembro; nunca 2xx
    call: (c, a) => c.post(`/members/${a.member}/image`),
    other: [404, 503],
    staff: 403, // el rol se revisa antes que R2
    reception: 403,
  },
  "DELETE /members/:id/image": {
    call: (c, a) => c.delete(`/members/${a.member}/image`),
    other: 404,
    staff: 403,
    reception: 403,
  },
  "POST /members/:id/invitation": {
    // invitar a un miembro de A: solo su dueño puede (no sale ningún correo)
    call: (c, a) =>
      c.post(`/members/${a.member}/invitation`, {
        data: { email: `e2e-invite-${run}@test.local` },
      }),
    other: 404,
    staff: 403,
    reception: 403,
  },
  "DELETE /members/:id/invitation": {
    call: (c, a) => c.delete(`/members/${a.member}/invitation`),
    other: 404,
    staff: 403,
    reception: 403,
  },
  "GET /working-hours": {
    call: (c, a) => c.get(`/working-hours?memberId=${a.member}`),
    other: 404,
    staff: 404, // el horario de otro profesional
    reception: 200, // ve el horario de todos, sin cambiarlo
  },
  "PUT /working-hours": {
    call: (c, a) =>
      c.put("/working-hours", {
        data: {
          memberId: a.member,
          days: [{ weekday: 1, opensAt: "10:00", closesAt: "11:00" }],
        },
      }),
    other: 404,
    staff: 403, // el horario lo cambia solo el dueño
    reception: 403,
  },
  "GET /time-blocks": {
    call: (c) => c.get("/time-blocks"),
    other: async (res, a) => {
      const ids = (await res.json()).blocks.map((b: { id: string }) => b.id);
      expect(ids).not.toContain(a.block);
      expect(ids).not.toContain(a.ownerBlock);
    },
    // ve los bloqueos de todo el negocio, no los de otro profesional
    staff: async (res, a) => {
      const ids = (await res.json()).blocks.map((b: { id: string }) => b.id);
      expect(ids).toContain(a.block);
      expect(ids).not.toContain(a.ownerBlock);
    },
    // todos: los del negocio y los de cada miembro
    reception: async (res, a) => {
      const ids = (await res.json()).blocks.map((b: { id: string }) => b.id);
      expect(ids).toContain(a.block);
      expect(ids).toContain(a.ownerBlock);
    },
  },
  "POST /time-blocks": {
    call: (c, a) =>
      c.post("/time-blocks", {
        data: {
          startDate: "2033-02-01",
          endDate: "2033-02-01",
          allDay: true,
          memberId: a.member,
        },
      }),
    other: 404,
    staff: 403, // solo bloquea su propio horario
    reception: 201, // bloquea a otro miembro; afterAll lo borra
  },
  "DELETE /time-blocks/:id": {
    call: (c, a) => c.delete(`/time-blocks/${a.block}`),
    other: 404,
    staff: 404, // un bloqueo de todo el negocio
    reception: 200, // el bloqueo de todo el negocio de la prueba
  },
  "GET /business": {
    call: (c) => c.get("/business"),
    other: async (res) => {
      expect((await res.json()).name).not.toBe("Peluquería Demo");
    },
    staff: async (res) => {
      expect((await res.json()).name).toBe("Peluquería Demo");
    },
    reception: async (res) => {
      expect((await res.json()).name).toBe("Peluquería Demo");
    },
  },
  "PATCH /business": {
    // B cambia su propio negocio; al final se revisa que el de A siga igual
    call: (c) =>
      c.patch("/business", {
        data: {
          name: "Negocio B editado",
          phone: "22 222 2222",
          kind: "COURTS",
        },
      }),
    other: 200,
    staff: 403,
    reception: 403,
  },
  "POST /business/logo": {
    // B sube a su propio negocio: sin R2 responde 503 y con R2, sin archivo, 400
    call: (c) => c.post("/business/logo"),
    other: [400, 503],
    staff: 403, // el rol se revisa antes que R2
    reception: 403,
  },
  "DELETE /business/logo": {
    // B quita su propio logo; el de A no tiene cómo apuntarse
    call: (c) => c.delete("/business/logo"),
    other: 200,
    staff: 403,
    reception: 403,
  },
  "GET /settings": {
    call: (c) => c.get("/settings"),
    other: async (res) => {
      expect((await res.json()).email).not.toBe("demo@reservahoy.local");
    },
    staff: async (res) => {
      expect((await res.json()).email).toBe(STAFF_EMAIL);
    },
    reception: async (res) => {
      expect((await res.json()).email).toBe(RECEPTION_EMAIL);
    },
  },
  "PATCH /settings": {
    // B cambia sus propios ajustes; al final se revisa que los de A sigan igual
    call: (c) => c.patch("/settings", { data: { newBookings: "NONE" } }),
    other: 200,
    staff: 200, // sus propios ajustes; afterAll los deja como estaban
    reception: 200, // afterAll los deja como estaban
  },
  "GET /customers/lookup": {
    call: (c, a) =>
      c.get("/customers/lookup", { params: { email: a.customerEmail } }),
    other: 404, // busca solo en su negocio
    staff: 403, // los datos de un cliente son solo de los dueños
    reception: 403,
  },
  "GET /customers/lookup-by-phone": {
    call: (c, a) =>
      c.get("/customers/lookup-by-phone", {
        params: { phone: a.customerPhone },
      }),
    // Busca solo en su negocio: ninguno con ese teléfono
    other: async (res) => {
      expect(res.status()).toBe(200);
      expect(await res.json()).toEqual([]);
    },
    staff: 403,
    reception: 403,
  },
  "POST /customers/:id/erase": {
    call: (c, a) => c.post(`/customers/${a.customer}/erase`),
    other: 404,
    staff: 403,
    reception: 403,
  },
  "GET /business/export/customers.csv": {
    // B descarga los clientes de su propio negocio: ninguno de A
    call: (c) => c.get("/business/export/customers.csv"),
    other: async (res, a) => {
      const csv = await res.text();
      expect(csv).toContain("Nombre,Correo,Teléfono");
      expect(csv).not.toContain(a.customerEmail);
    },
    staff: 403, // los datos de todo el negocio son solo de los dueños
    reception: 403,
  },
  "GET /business/export/bookings.csv": {
    call: (c) => c.get("/business/export/bookings.csv"),
    other: async (res, a) => {
      const csv = await res.text();
      expect(csv).toContain("Fecha,Inicio,Término");
      expect(csv).not.toContain(a.customerEmail);
    },
    staff: 403,
    reception: 403,
  },
  "GET /business/export/orders.csv": {
    call: (c) => c.get("/business/export/orders.csv"),
    other: async (res, a) => {
      const csv = await res.text();
      expect(csv).toContain("Pedido el,Productos,Total");
      expect(csv).not.toContain(a.customerEmail);
    },
    staff: 403,
    reception: 403,
  },
  "POST /support": {
    // Cada miembro escribe por su cuenta (dueño o profesional): el negocio
    // sale de su membresía y no puede apuntar a otro
    call: (c) =>
      c.post("/support", {
        data: { kind: "QUESTION", message: "Prueba de aislamiento" },
      }),
    other: 201,
    staff: 201, // afterAll borra su mensaje
    reception: 201, // afterAll borra su mensaje
  },
  // Avisos push: cada miembro activa y quita los de sus propios equipos. El
  // negocio sale de su membresía; un endpoint de otro no se puede tomar sin
  // activarlo (renew responde active: false) ni borrar
  "GET /push/key": {
    call: (c) => c.get("/push/key"),
    other: 200,
    staff: 200,
    reception: 200,
  },
  "POST /push/subscriptions": {
    call: (c) =>
      c.post("/push/subscriptions", {
        data: {
          endpoint: `https://fcm.googleapis.com/fcm/send/e2e-iso-${run}-${Math.random()}`,
          p256dh: "BPub_e2e",
          auth: "auth_e2e",
        },
      }),
    other: 200,
    staff: 200, // afterAll borra los suyos
    reception: 200, // afterAll borra los suyos
  },
  "POST /push/subscriptions/renew": {
    call: (c) =>
      c.post("/push/subscriptions/renew", {
        data: { endpoint: ownerEndpoint },
      }),
    other: async (res) => {
      expect(await res.json()).toEqual({ active: false });
    },
    staff: async (res) => {
      expect(await res.json()).toEqual({ active: false });
    },
    reception: async (res) => {
      expect(await res.json()).toEqual({ active: false });
    },
  },
  "DELETE /push/subscriptions": {
    call: (c) =>
      c.delete("/push/subscriptions", { data: { endpoint: ownerEndpoint } }),
    other: 200,
    staff: 200, // responde igual, pero el de la dueña sigue (afterAll lo revisa)
    reception: 200, // el de la dueña sigue (afterAll lo revisa)
  },
  // Cuenta de Mercado Pago: solo un dueño, y siempre la de su propio negocio
  // (no hay id que apuntar; los cruces, en payments.service.int-spec.ts). Sin
  // las claves MP_* conectar responde 503, después de mirar el rol
  "GET /payments/account": {
    call: (c) => c.get("/payments/account"),
    other: async (res) => {
      expect((await res.json()).account).toBeNull();
    },
    staff: 403,
    reception: 403,
  },
  "POST /payments/connect/start": {
    call: (c) => c.post("/payments/connect/start"),
    other: [200, 503],
    staff: 403,
    reception: 403,
  },
  "POST /payments/connect": {
    call: (c) =>
      c.post("/payments/connect", {
        data: { code: "TG-x", state: "a".repeat(64) },
      }),
    other: [400, 503],
    staff: 403,
    reception: 403,
  },
  "DELETE /payments/account": {
    call: (c) => c.delete("/payments/account"),
    other: 200,
    staff: 403,
    reception: 403,
  },
};

// Todas las rutas declaradas en los controladores del backend
function backendRoutes(): string[] {
  const root = join(process.cwd(), "../backend/src");
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(
    (f) => f.endsWith(".controller.ts"),
  );
  return files.flatMap((f) => {
    const src = readFileSync(join(root, f), "utf8");
    const prefix = src.match(/@Controller\((?:'([^']*)')?\)/)?.[1] ?? "";
    return [
      ...src.matchAll(/@(Get|Post|Patch|Put|Delete)\((?:'([^']*)')?\)/g),
    ].map(
      ([, method, path]) =>
        `${method.toUpperCase()} /${[prefix, path].filter(Boolean).join("/")}`,
    );
  });
}

let anon: APIRequestContext;
let ownerA: APIRequestContext;
let ownerB: APIRequestContext;
let staffA: APIRequestContext;
let receptionA: APIRequestContext;
const a = {} as Ids;
// Los recursos de A con una reserva y un bloqueo de todo el negocio propios,
// que recepción sí puede cancelar y borrar
const forReception = {} as Ids;
let bookingStatus: string;

test.beforeAll(async () => {
  [anon, ownerA, ownerB, staffA, receptionA] = await Promise.all([
    context("203.0.113.10"),
    context("203.0.113.11"),
    context("203.0.113.12"),
    context("203.0.113.13"),
    context("203.0.113.14"),
  ]);

  for (const [ctx, email] of [
    [ownerA, OWNER_EMAIL],
    [staffA, STAFF_EMAIL],
    [receptionA, RECEPTION_EMAIL],
  ] as const) {
    const login = await ctx.post("/auth/login", {
      data: { email, password: "demo1234" },
    });
    expect(
      login.ok(),
      `¿Corriste el seed? (npx prisma db seed) · ${email}`,
    ).toBeTruthy();
  }

  const register = await ownerB.post("/auth/register", {
    data: {
      name: "Dueño B",
      email: `e2e-${run}@test.local`,
      password: "password123",
      businessName: "Negocio B",
      slug: `e2e-${run}`,
    },
  });
  expect(register.ok()).toBeTruthy();

  // Un equipo de la dueña con avisos push (el backend necesita VAPID_*)
  const subscribed = await ownerA.post("/push/subscriptions", {
    data: { endpoint: ownerEndpoint, p256dh: "BPub_e2e", auth: "auth_e2e" },
  });
  expect(
    subscribed.ok(),
    "¿El backend tiene VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY?",
  ).toBeTruthy();

  // Recursos de la dueña: para el profesional son "de otro"
  const members = await (await ownerA.get("/members")).json();
  a.member = members.find((m: { role: string }) => m.role === "OWNER").id;
  a.service = (await (await ownerA.get("/services")).json())[0].id;
  // Uno propio, que nadie más toca: la prueba lo crea y lo borra al final
  const product = await ownerA.post("/products", {
    data: { name: `Producto e2e ${run}`, price: 8990 },
  });
  expect(product.status()).toBe(201);
  a.product = (await product.json()).id;
  const agenda = await (await ownerA.get(`/agenda?${range}`)).json();
  expect(
    agenda.length,
    "el seed debe dejar reservas en el negocio demo",
  ).toBeGreaterThan(0);
  const booking = agenda.find(
    (b: { member: { id: string } }) => b.member.id === a.member,
  );
  a.booking = booking.id;
  a.bookingDate = new Date(booking.startsAt).toLocaleDateString("en-CA", {
    timeZone: "America/Santiago",
  });
  // Para revisar al final que nadie la canceló ni la completó
  bookingStatus = booking.status;
  a.block = (
    await (
      await ownerA.post("/time-blocks", {
        data: {
          startDate: "2033-01-10",
          endDate: "2033-01-10",
          allDay: true,
          reason: "e2e",
        },
      })
    ).json()
  ).id;
  a.ownerBlock = (
    await (
      await ownerA.post("/time-blocks", {
        data: {
          startDate: "2033-01-11",
          endDate: "2033-01-11",
          allDay: true,
          memberId: a.member,
          reason: "e2e dueña",
        },
      })
    ).json()
  ).id;

  // Para recepción: una reserva nueva, lejos de las del seed, y otro bloqueo
  // de todo el negocio
  Object.assign(forReception, a);
  for (
    let day = 30;
    !forReception.booking || forReception.booking === a.booking;
    day++
  ) {
    expect(
      day,
      "no hay horas libres para la reserva de recepción",
    ).toBeLessThan(45);
    const { slots } = await (
      await anon.get(`/public/demo-peluqueria/availability`, {
        params: { serviceId: a.service, date: dateIn(day) },
      })
    ).json();
    if (!slots?.length) continue;
    const booked = await anon.post("/public/demo-peluqueria/bookings", {
      data: {
        serviceIds: [a.service],
        startsAt: slots[0],
        name: "Cliente e2e recepción",
        email: `e2e-recepcion-${run}@test.local`,
        phone: customerPhone,
      },
    });
    expect(booked.status()).toBe(201);
    forReception.booking = (await booked.json()).id;
  }
  // Su cliente: nadie más que la dueña lo puede buscar ni borrar
  const found = await ownerA.get("/customers/lookup", {
    params: { email: `e2e-recepcion-${run}@test.local` },
  });
  expect(found.status()).toBe(200);
  a.customer = forReception.customer = (await found.json()).id;
  a.customerEmail =
    forReception.customerEmail = `e2e-recepcion-${run}@test.local`;
  a.customerPhone = forReception.customerPhone = customerPhone;
  // Pedidos de ese cliente: uno que nadie más que la dueña puede cambiar y
  // otro para recepción
  a.order = await createOrder(a.product, a.customer);
  forReception.order = await createOrder(a.product, a.customer);
  forReception.block = (
    await (
      await ownerA.post("/time-blocks", {
        data: {
          startDate: "2033-01-12",
          endDate: "2033-01-12",
          allDay: true,
          reason: "e2e recepción",
        },
      })
    ).json()
  ).id;
});

test.afterAll(async () => {
  await ownerA?.delete(`/time-blocks/${a.block}`);
  await ownerA?.delete(`/time-blocks/${a.ownerBlock}`);
  // Recepción ya lo borró; si su prueba falló, queda aquí
  if (forReception.block) {
    await ownerA?.delete(`/time-blocks/${forReception.block}`);
  }
  // El que creó recepción para la dueña (POST /time-blocks)
  if (ownerA) {
    const { blocks } = await (await ownerA.get("/time-blocks")).json();
    for (const b of blocks as { id: string; startsAt: string }[]) {
      if (b.startsAt.startsWith("2033-02-01")) {
        await ownerA.delete(`/time-blocks/${b.id}`);
      }
    }
  }
  await deleteOrders([a.order, forReception.order].filter(Boolean));
  if (a.product) await deleteProduct(a.product);
  // PATCH /settings del profesional cambió sus propios avisos: se restauran
  await staffA?.patch("/settings", { data: { newBookings: "OWN" } });
  await receptionA?.patch("/settings", { data: { newBookings: "ALL" } });
  // POST /support del profesional y de recepción dejó un mensaje (cuenta para
  // su máximo por hora)
  await deleteSupportRequestsByEmail(STAFF_EMAIL);
  await deleteSupportRequestsByEmail(RECEPTION_EMAIL);
  // El equipo de la dueña sigue con sus avisos: nadie más lo renovó ni lo borró
  const renewed = await ownerA?.post("/push/subscriptions/renew", {
    data: { endpoint: ownerEndpoint },
  });
  expect(await renewed?.json()).toEqual({ active: true });
  // Los equipos de prueba no deben recibir los avisos de reservas futuras
  for (const email of [
    OWNER_EMAIL,
    STAFF_EMAIL,
    RECEPTION_EMAIL,
    `e2e-${run}@test.local`,
  ]) {
    await deletePushSubscriptionsByEmail(email);
  }
  await closeDb();
  await Promise.all(
    [anon, ownerA, ownerB, staffA, receptionA].map((c) => c?.dispose()),
  );
});

test("cada ruta del backend está clasificada como pública o del panel", () => {
  const known = new Set([...PUBLIC_ROUTES, ...Object.keys(PANEL_ROUTES)]);
  const missing = backendRoutes().filter((r) => !known.has(r));
  expect(
    missing,
    "Ruta nueva sin cubrir: agrégala a PANEL_ROUTES (con su prueba de aislamiento) o a PUBLIC_ROUTES",
  ).toEqual([]);
});

for (const [route, { call }] of Object.entries(PANEL_ROUTES)) {
  test(`sin sesión: ${route} responde 401`, async () => {
    const fake = {
      member: "x",
      service: "x",
      product: "x",
      order: "x",
      booking: "x",
      bookingDate: "2032-01-01",
      block: "x",
      ownerBlock: "x",
      customer: "x",
      customerEmail: "x@test.local",
      customerPhone: "+56912345678",
    };
    expect((await call(anon, fake)).status()).toBe(401);
  });
}

for (const [route, { call, other }] of Object.entries(PANEL_ROUTES)) {
  test(`otro negocio: ${route} no ve ni cambia nada ajeno`, async () => {
    await expectOutcome(await call(ownerB, a), other, a);
  });
}

for (const [route, { call, staff }] of Object.entries(PANEL_ROUTES)) {
  test(`profesional: ${route} solo ve y cambia lo suyo`, async () => {
    await expectOutcome(await call(staffA, a), staff, a);
  });
}

for (const [route, { call, reception }] of Object.entries(PANEL_ROUTES)) {
  test(`recepción: ${route} ve todo el negocio y no cambia lo del dueño`, async () => {
    await expectOutcome(
      await call(receptionA, forReception),
      reception,
      forReception,
    );
  });
}

// Un parámetro repetido llega como lista: es una consulta mal hecha (400), no
// un profesional que no existe (sin DTO respondía 404)
test("un memberId repetido en GET /working-hours responde 400", async () => {
  const res = await ownerA.get(
    `/working-hours?memberId=${a.member}&memberId=${a.member}`,
  );
  expect(res.status()).toBe(400);
  // Con uno solo sigue respondiendo su horario
  expect(
    (await ownerA.get(`/working-hours?memberId=${a.member}`)).status(),
  ).toBe(200);
});

// Se revisa después de los intentos del otro negocio, del profesional y de
// recepción
test("los datos del negocio A siguen intactos", async () => {
  const agenda = await (await ownerA.get(`/agenda?${range}`)).json();
  // Ni cancelada ni completada por el otro negocio, el profesional o recepción
  expect(agenda.find((b: { id: string }) => b.id === a.booking).status).toBe(
    bookingStatus,
  );
  const services = await (await ownerA.get("/services")).json();
  const service = services.find((s: { id: string }) => s.id === a.service);
  expect(service.name).not.toBe("Hackeado");
  expect(service.active).toBe(true);
  const products = await (await ownerA.get("/products")).json();
  expect(
    products.find((p: { id: string }) => p.id === a.product),
  ).toMatchObject({ name: `Producto e2e ${run}`, active: true, price: 8990 });
  // Ni el otro negocio ni el profesional cambiaron su pedido
  const orders = await (await ownerA.get("/orders")).json();
  expect(orders.find((o: { id: string }) => o.id === a.order)).toMatchObject({
    status: "NEW",
    total: 8990,
  });
  const members = await (await ownerA.get("/members")).json();
  expect(members.find((m: { id: string }) => m.id === a.member).active).toBe(
    true,
  );
  expect((await (await ownerA.get("/settings")).json()).newBookings).toBe(
    "ALL",
  );
  expect(await (await ownerA.get("/business")).json()).toMatchObject({
    name: "Peluquería Demo",
    phone: "+56 9 1234 5678",
    kind: "HAIR",
  });
  const blocks = (await (await ownerA.get("/time-blocks")).json()).blocks;
  expect(blocks.map((b: { id: string }) => b.id)).toContain(a.block);
  // Nadie más borró los datos de su cliente
  const customer = await ownerA.get("/customers/lookup", {
    params: { email: a.customerEmail },
  });
  expect(await customer.json()).toMatchObject({
    id: a.customer,
    name: "Cliente e2e recepción",
  });
  // Y por su teléfono, escrito de otra forma
  const byPhone = await ownerA.get("/customers/lookup-by-phone", {
    params: { phone: a.customerPhone.replace("+56", "") },
  });
  expect((await byPhone.json()).map((c: { id: string }) => c.id)).toEqual([
    a.customer,
  ]);
  // La dueña sí lo ve en la planilla que descarga
  const exported = await ownerA.get("/business/export/customers.csv");
  expect(exported.headers()["content-type"]).toContain("text/csv");
  expect(exported.headers()["content-disposition"]).toMatch(
    /^attachment; filename="clientes-demo-peluqueria-\d{4}-\d{2}-\d{2}\.csv"$/,
  );
  expect(await exported.text()).toContain(a.customerEmail);
  // Y su pedido en la de pedidos
  const exportedOrders = await ownerA.get("/business/export/orders.csv");
  expect(exportedOrders.headers()["content-disposition"]).toMatch(
    /^attachment; filename="pedidos-demo-peluqueria-\d{4}-\d{2}-\d{2}\.csv"$/,
  );
  expect(await exportedOrders.text()).toContain(a.customerEmail);
});
