import { createHash, randomBytes } from 'crypto';

const AUTHORIZE_URL = 'https://auth.mercadopago.cl/authorization';
const TOKEN_URL = 'https://api.mercadopago.com/oauth/token';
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
}

// Falla al hablar con Mercado Pago. Nunca lleva lo que respondió: puede traer
// tokens. `rejected`: dijo que no (un código o un token que ya no sirve) y
// reintentar no cambia nada; si no, es una falla pasajera o nuestra (sin
// respuesta, 5xx, credenciales de la aplicación)
export class MercadoPagoError extends Error {
  constructor(
    readonly status: number | null,
    readonly rejected: boolean,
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
  return `${AUTHORIZE_URL}?${query.toString()}`;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user_id?: number | string;
  error?: string;
}

async function requestTokens(
  app: MercadoPagoApp,
  body: Record<string, string>,
  http: typeof fetch,
): Promise<MercadoPagoTokens> {
  let res: Response;
  let data: TokenResponse;
  try {
    res = await http(TOKEN_URL, {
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
  const { access_token, refresh_token, expires_in, user_id } = data;
  if (!access_token || !refresh_token || !expires_in || !user_id) {
    throw new MercadoPagoError(res.status, false);
  }
  return {
    userId: String(user_id),
    accessToken: access_token,
    refreshToken: refresh_token,
    expiresAt: new Date(Date.now() + expires_in * 1000),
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
