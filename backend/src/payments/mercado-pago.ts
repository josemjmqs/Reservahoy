import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

// Solo para las pruebas e2e: MP_API_URL y MP_AUTH_URL apuntan a un Mercado
// Pago simulado (frontend/e2e/fake-mercadopago.mjs). Se acepta solo una
// dirección http local: en producción, una variable mal puesta mandaría los
// tokens de los negocios a otro servidor, así que se ignora. Se lee al llamar
// (al cargar este archivo todavía no se leyó el .env)
export function localOverride(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    return url.protocol === 'http:' && local ? value.replace(/\/+$/, '') : null;
  } catch {
    return null;
  }
}
const apiUrl = () =>
  localOverride(process.env.MP_API_URL) ?? 'https://api.mercadopago.com';
const authorizeUrl = () =>
  localOverride(process.env.MP_AUTH_URL) ??
  'https://auth.mercadopago.cl/authorization';
const TIMEOUT_MS = 10_000;

export interface MercadoPagoApp {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export interface MercadoPagoTokens {
  userId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: Date;
  // Los permisos que Mercado Pago dice haber entregado (scope): no se eligen
  // al pedir la conexión, salen de la aplicación de Reservahoy en su panel.
  // Vacío si no los informó
  scopes: string[];
}

// Falla al hablar con Mercado Pago. Nunca lleva lo que respondió: puede traer
// tokens. `rejected`: dijo que no (un código o un token que ya no sirve) y
// reintentar no cambia nada; si no, es una falla pasajera o nuestra (sin
// respuesta, 5xx, credenciales de la aplicación)
export class MercadoPagoError extends Error {
  constructor(
    readonly status: number | null,
    readonly rejected: boolean,
    // Código de error de Mercado Pago (order_already_canceled...), sin datos
    readonly code: string | null = null,
  ) {
    super(`Mercado Pago no respondió bien (${status ?? 'sin respuesta'})`);
  }
}

// PKCE (S256): el código que vuelve en la dirección solo sirve con este
// verificador, que nunca sale del servidor
export const newVerifier = () => randomBytes(32).toString('base64url');

const challenge = (verifier: string) =>
  createHash('sha256').update(verifier).digest('base64url');

// La página de Mercado Pago donde el dueño autoriza la conexión
export function authorizationUrl(
  app: MercadoPagoApp,
  state: string,
  verifier: string,
): string {
  const query = new URLSearchParams({
    client_id: app.clientId,
    response_type: 'code',
    platform_id: 'mp',
    state,
    redirect_uri: app.redirectUri,
    code_challenge: challenge(verifier),
    code_challenge_method: 'S256',
  });
  return `${authorizeUrl()}?${query.toString()}`;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user_id?: number | string;
  scope?: unknown;
  error?: string;
}

// "offline_access read write" a ['offline_access', 'read', 'write'], sin
// repetir. Otra cosa que no sea texto cuenta como que no los informó
export const parseScopes = (scope: unknown): string[] =>
  typeof scope === 'string'
    ? [...new Set(scope.split(/[\s,]+/).filter(Boolean))]
    : [];

async function requestTokens(
  app: MercadoPagoApp,
  body: Record<string, string>,
  http: typeof fetch,
): Promise<MercadoPagoTokens> {
  let res: Response;
  let data: TokenResponse;
  try {
    res = await http(`${apiUrl()}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: app.clientId,
        client_secret: app.clientSecret,
        ...body,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    data = (await res.json()) as TokenResponse;
  } catch {
    throw new MercadoPagoError(null, false);
  }
  if (!res.ok) {
    // invalid_grant: el código o el token de renovación ya no sirve. Otro error
    // (invalid_client: nuestras credenciales) no es de la cuenta del negocio
    throw new MercadoPagoError(res.status, data.error === 'invalid_grant');
  }
  // Sin refresh_token (permiso "acceso offline") no se podría renovar
  const { access_token, refresh_token, expires_in, user_id, scope } = data;
  if (!access_token || !refresh_token || !expires_in || !user_id) {
    throw new MercadoPagoError(res.status, false);
  }
  return {
    userId: String(user_id),
    accessToken: access_token,
    refreshToken: refresh_token,
    expiresAt: new Date(Date.now() + expires_in * 1000),
    scopes: parseScopes(scope),
  };
}

export const exchangeCode = (
  app: MercadoPagoApp,
  code: string,
  verifier: string,
  http: typeof fetch,
) =>
  requestTokens(
    app,
    {
      grant_type: 'authorization_code',
      code,
      redirect_uri: app.redirectUri,
      code_verifier: verifier,
    },
    http,
  );

// Cambia los dos tokens: hay que guardar ambos
export const refreshTokens = (
  app: MercadoPagoApp,
  refreshToken: string,
  http: typeof fetch,
) =>
  requestTokens(
    app,
    { grant_type: 'refresh_token', refresh_token: refreshToken },
    http,
  );

// Lo que necesitamos de una order. Nada del comprador
export interface MercadoPagoOrder {
  id: string;
  // created, processed, action_required, canceled, expired...
  status: string;
  statusDetail: string | null;
  // La cuenta que cobra
  userId: string | null;
  reference: string | null;
  totalAmount: number | null;
  currency: string | null;
  checkoutUrl: string | null;
  // El pago aprobado, si lo hay
  paymentId: string | null;
  // Lo devuelto: la suma de las devoluciones hechas (transactions.refunds con
  // status processed). Una devolución total deja la order refunded; una
  // parcial, processed / partially_refunded. Un contracargo la deja
  // charged_back: in_process mientras se disputa, settled si el dinero volvió
  // al comprador y reimbursed si volvió al vendedor (statusDetail)
  refundedAmount: number;
}

// Lo que dura una order para pagarse (la reserva retiene la hora 20 minutos,
// HOLD_MS en ChargesService): una order creada hace más ya no se puede pagar
export const ORDER_TTL_MIN = 15;

export interface NewOrder {
  // external_reference: el id de nuestro Payment
  reference: string;
  amount: number;
  title: string;
  expiresInMin: number;
  returnUrl: string;
}

interface OrderResponse {
  id?: string;
  status?: string;
  status_detail?: string;
  user_id?: string | number;
  external_reference?: string;
  total_amount?: string | number;
  currency?: string;
  checkout_url?: string;
  transactions?: {
    payments?: { id?: string; status?: string }[];
    refunds?: { amount?: string | number; status?: string }[];
  };
  errors?: { code?: string }[];
}

function toOrder(data: OrderResponse): MercadoPagoOrder {
  const payments = data.transactions?.payments ?? [];
  const paid = payments.find((p) => p.status === 'processed');
  return {
    id: String(data.id),
    status: data.status ?? '',
    statusDetail: data.status_detail ?? null,
    userId: data.user_id != null ? String(data.user_id) : null,
    reference: data.external_reference ?? null,
    totalAmount: data.total_amount != null ? Number(data.total_amount) : null,
    currency: data.currency ?? null,
    checkoutUrl: data.checkout_url ?? null,
    paymentId: paid?.id ?? null,
    refundedAmount: (data.transactions?.refunds ?? [])
      .filter((r) => r.status === 'processed')
      .reduce((sum, r) => sum + (Number(r.amount) || 0), 0),
  };
}

// Llamada a la API de orders con el token del negocio. 401: Mercado Pago ya
// no acepta el token (se quitó el permiso), y reintentar no cambia nada. Lo
// mismo un 403 por la cuenta bloqueada, que según su documentación revoca las
// claves (otro 403, como uno de permisos, no se toma como rechazo)
const REVOKED = 'pa_unauthorized_result_from_policies';

async function orders(
  token: string,
  path: string,
  init: { method: string; body?: unknown; idempotencyKey?: string },
  http: typeof fetch,
): Promise<MercadoPagoOrder> {
  let res: Response;
  let data: OrderResponse;
  try {
    res = await http(`${apiUrl()}/v1/orders${path}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body !== undefined && { 'Content-Type': 'application/json' }),
        ...(init.idempotencyKey && {
          'X-Idempotency-Key': init.idempotencyKey,
        }),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    data = (await res.json()) as OrderResponse;
  } catch {
    throw new MercadoPagoError(null, false);
  }
  if (!res.ok || !data.id) {
    const code = data.errors?.[0]?.code ?? null;
    throw new MercadoPagoError(
      res.status,
      res.status === 401 || (res.status === 403 && code === REVOKED),
      code,
    );
  }
  return toOrder(data);
}

// Order de Checkout Pro: el cliente paga en la página de Mercado Pago. Solo el
// monto y un título con el negocio: nunca datos del cliente ni del servicio.
// Sin pagos en efectivo, que quedan pendientes por días
export const createOrder = (token: string, o: NewOrder, http: typeof fetch) =>
  orders(
    token,
    '',
    {
      method: 'POST',
      // Reintentar con la misma clave no crea otra order
      idempotencyKey: `create-${o.reference}`,
      body: {
        type: 'online',
        processing_mode: 'manual',
        total_amount: String(o.amount),
        external_reference: o.reference,
        expiration_time: `PT${o.expiresInMin}M`,
        items: [{ title: o.title, unit_price: String(o.amount), quantity: 1 }],
        config: {
          online: {
            success_url: o.returnUrl,
            failure_url: o.returnUrl,
            pending_url: o.returnUrl,
            auto_return: 'approved',
          },
          payment_method: { not_allowed_types: ['ticket', 'atm'] },
        },
      },
    },
    http,
  );

export const getOrder = (token: string, id: string, http: typeof fetch) =>
  orders(token, `/${encodeURIComponent(id)}`, { method: 'GET' }, http);

// Solo se puede cancelar una order sin pagar (created o action_required): con
// una pagada responde 409 cannot_cancel_order
export const cancelOrder = (token: string, id: string, http: typeof fetch) =>
  orders(
    token,
    `/${encodeURIComponent(id)}/cancel`,
    { method: 'POST', idempotencyKey: `cancel-${id}` },
    http,
  );

export interface WebhookSignature {
  // Cabecera x-signature: "ts=<segundos>,v1=<hmac en hexadecimal>"
  signature: string | undefined;
  // Cabecera x-request-id
  requestId: string | undefined;
  // data.id de la dirección del aviso (la order)
  dataId: string | undefined;
}

// Firma de un aviso de Mercado Pago, comprobada con uno real (plan-pagos.md):
// HMAC-SHA256 de "id:<data.id en minúsculas>;request-id:<x-request-id>;ts:<ts>;"
// con la clave secreta de los avisos. El data.id llega en mayúsculas y tal cual
// no coincide. Sin alguno de los datos no se acepta
export function verifyWebhook(secret: string, s: WebhookSignature): boolean {
  if (!s.signature || !s.requestId || !s.dataId) return false;
  const parts = new Map(
    s.signature.split(',').map((p) => {
      const [k, ...v] = p.split('=');
      return [k.trim(), v.join('=').trim()] as const;
    }),
  );
  const ts = parts.get('ts');
  const v1 = parts.get('v1');
  if (!ts || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) return false;
  const manifest = `id:${s.dataId.toLowerCase()};request-id:${s.requestId};ts:${ts};`;
  const expected = createHmac('sha256', secret).update(manifest).digest();
  return timingSafeEqual(expected, Buffer.from(v1, 'hex'));
}
