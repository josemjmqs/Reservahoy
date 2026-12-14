// Mercado Pago simulado para las pruebas e2e del cobro al reservar
// (docs/plan-pagos.md). El backend lo usa con MP_API_URL y MP_AUTH_URL, que
// solo aceptan direcciones locales (localOverride en mercado-pago.ts). Responde
// lo que el backend usa, con las formas vistas en la API real:
// - GET  /authorization: vuelve enseguida al panel con un código, como cuando
//   el vendedor ya autorizó la aplicación
// - POST /oauth/token: el código o el token de renovación por tokens. Cada
//   conexión es una cuenta distinta (mpUserId es único en la base)
// - POST /v1/orders, GET /v1/orders/:id, POST /v1/orders/:id/cancel
// - GET  /checkout/:id: la página de pago, con "Pagar" (vuelve a success_url,
//   como auto_return) y "Volver sin pagar"
// - Atajos de las pruebas, para lo que en la API real hace el vendedor desde
//   su cuenta o el banco del comprador: POST /checkout/:id/refund (entera, o
//   parcial con ?amount=) y POST /checkout/:id/chargeback (en disputa, o con
//   ?result=settled si el dinero volvió al comprador o ?result=reimbursed si
//   el negocio ganó). La order queda como la deja Mercado Pago (refunded,
//   processed / partially_refunded o charged_back, con transactions.refunds
//   y transactions.chargebacks)
// Sin dependencias, para levantarlo antes de instalar nada:
//   node e2e/fake-mercadopago.mjs   (puerto FAKE_MP_PORT, 3999 por defecto)
import { createServer } from "node:http";

const PORT = Number(process.env.FAKE_MP_PORT) || 3999;
const BASE = `http://localhost:${PORT}`;

const orders = new Map(); // id -> order
const byIdempotencyKey = new Map(); // clave -> id de la order
let seq = 0;

// El token lleva la cuenta: así una order sabe a quién cobra aunque el
// simulador se haya reiniciado
const accessToken = (userId) => `fake-access-${userId}-${++seq}`;
const userOfToken = (auth) =>
  /^Bearer fake-access-(\d+)-\d+$/.exec(auth ?? "")?.[1] ?? null;

function orderJson(o) {
  return {
    id: o.id,
    type: "online",
    processing_mode: "manual",
    status: o.status,
    status_detail:
      o.status === "processed"
        ? o.refunds.length
          ? "partially_refunded"
          : "accredited"
        : o.status === "charged_back"
          ? o.chargeback
          : o.status,
    user_id: o.userId,
    external_reference: o.reference,
    total_amount: o.amount,
    currency: "CLP",
    checkout_url: `${BASE}/checkout/${o.id}`,
    transactions: {
      payments:
        o.status === "created" || o.status === "canceled"
          ? []
          : [{ id: `PAY${o.id.slice(3)}`, status: o.status }],
      refunds: o.refunds.map((amount, i) => ({
        id: `REF${i}${o.id.slice(3)}`,
        transaction_id: `PAY${o.id.slice(3)}`,
        amount: amount.toFixed(2),
        status: "processed",
      })),
      chargebacks: o.chargeback
        ? [
            {
              id: `CBK${o.id.slice(3)}`,
              transaction_id: `PAY${o.id.slice(3)}`,
              status: o.chargeback,
            },
          ]
        : [],
    },
  };
}

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const error = (res, status, code) =>
  json(res, status, { errors: [{ code, message: code }] });

async function readBody(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const type = req.headers["content-type"] ?? "";
  if (type.includes("application/json")) return raw ? JSON.parse(raw) : {};
  return Object.fromEntries(new URLSearchParams(raw));
}

const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );

function checkoutPage(o) {
  const amount = Number(o.amount).toLocaleString("es-CL");
  const body =
    o.status === "created"
      ? `<p>${escape(o.title)}</p>
         <p>Total: <strong>$${amount}</strong></p>
         <form method="post" action="/checkout/${o.id}/pay">
           <button type="submit">Pagar</button>
         </form>
         <p><a href="${escape(o.failureUrl)}">Volver sin pagar</a></p>`
      : `<p>No se puede continuar con este pago.</p>
         <p><a href="${escape(o.failureUrl)}">Volver a la tienda</a></p>`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Mercado Pago (simulado)</title></head>
    <body><h1>Mercado Pago (simulado)</h1>${body}</body></html>`;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", BASE);
    const path = url.pathname;

    if (req.method === "GET" && path === "/health")
      return json(res, 200, { ok: true });

    if (req.method === "GET" && path === "/authorization") {
      const back = new URL(url.searchParams.get("redirect_uri") ?? "");
      back.searchParams.set("code", `TG-fake-${++seq}`);
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }

    if (req.method === "POST" && path === "/oauth/token") {
      const body = await readBody(req);
      if (!body.client_id || !body.client_secret) {
        return json(res, 401, { error: "invalid_client" });
      }
      let userId;
      if (body.grant_type === "authorization_code") {
        if (!String(body.code ?? "").startsWith("TG-")) {
          return json(res, 400, { error: "invalid_grant" });
        }
        // Distinta en cada conexión y entre reinicios del simulador, sin cero
        // adelante (llega como número)
        userId = `${100000 + ++seq}${String(Date.now() % 1e6).padStart(6, "0")}`;
      } else if (body.grant_type === "refresh_token") {
        userId = /^fake-refresh-(\d+)$/.exec(body.refresh_token ?? "")?.[1];
        if (!userId) return json(res, 400, { error: "invalid_grant" });
      } else {
        return json(res, 400, { error: "unsupported_grant_type" });
      }
      return json(res, 200, {
        access_token: accessToken(userId),
        refresh_token: `fake-refresh-${userId}`,
        token_type: "Bearer",
        expires_in: 15552000, // 180 días
        user_id: Number(userId),
        scope: "offline_access read write",
        live_mode: false,
      });
    }

    if (path.startsWith("/v1/orders")) {
      const userId = userOfToken(req.headers.authorization);
      if (!userId) return error(res, 401, "invalid_credentials");
      const [, id, action] = path.slice("/v1/orders".length).split("/");

      if (req.method === "POST" && !id) {
        const key = req.headers["x-idempotency-key"];
        if (!key) return error(res, 400, "idempotency_key_required");
        const existing = byIdempotencyKey.get(key);
        if (existing) return json(res, 201, orderJson(orders.get(existing)));
        const body = await readBody(req);
        if (!body.external_reference || typeof body.total_amount !== "string") {
          return error(res, 400, "invalid_body");
        }
        const o = {
          id: `ORDTST${String(++seq).padStart(6, "0")}`,
          status: "created",
          userId,
          reference: body.external_reference,
          amount: body.total_amount,
          title: body.items?.[0]?.title ?? "",
          refunds: [],
          successUrl: body.config?.online?.success_url ?? BASE,
          failureUrl: body.config?.online?.failure_url ?? BASE,
        };
        orders.set(o.id, o);
        byIdempotencyKey.set(key, o.id);
        return json(res, 201, orderJson(o));
      }

      const o = orders.get(id);
      if (!o || o.userId !== userId) return error(res, 404, "order_not_found");
      if (req.method === "GET" && !action) return json(res, 200, orderJson(o));
      if (req.method === "POST" && action === "cancel") {
        if (o.status === "canceled")
          return error(res, 409, "order_already_canceled");
        if (o.status !== "created")
          return error(res, 409, "cannot_cancel_order");
        o.status = "canceled";
        return json(res, 200, orderJson(o));
      }
      return error(res, 404, "not_found");
    }

    const checkout = /^\/checkout\/([^/]+)(\/(?:pay|refund|chargeback))?$/.exec(
      path,
    );
    if (checkout && orders.has(checkout[1])) {
      const o = orders.get(checkout[1]);
      if (req.method === "GET" && !checkout[2]) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(checkoutPage(o));
      }
      if (req.method === "POST" && checkout[2] === "/refund") {
        if (o.status !== "processed")
          return error(res, 409, "cannot_refund_order");
        const left = Number(o.amount) - o.refunds.reduce((a, b) => a + b, 0);
        const amount = Number(url.searchParams.get("amount")) || left;
        if (amount > left) return error(res, 400, "refund_amount_exceeds");
        o.refunds.push(amount);
        if (amount === left) o.status = "refunded";
        return json(res, 201, orderJson(o));
      }
      if (req.method === "POST" && checkout[2] === "/chargeback") {
        if (o.status !== "processed" && o.status !== "charged_back")
          return error(res, 409, "cannot_charge_back");
        const result = url.searchParams.get("result") ?? "in_process";
        if (!["in_process", "settled", "reimbursed"].includes(result))
          return error(res, 400, "invalid_result");
        o.status = "charged_back";
        o.chargeback = result;
        return json(res, 201, orderJson(o));
      }
      if (req.method === "POST" && checkout[2] === "/pay") {
        if (o.status !== "created") return error(res, 409, "cannot_pay");
        o.status = "processed";
        res.writeHead(303, { location: o.successUrl });
        return res.end();
      }
    }

    error(res, 404, "not_found");
  } catch (e) {
    console.error(e);
    error(res, 500, "internal_error");
  }
});

server.listen(PORT, () => {
  console.log(`Mercado Pago simulado en ${BASE}`);
});
