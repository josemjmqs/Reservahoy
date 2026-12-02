import { createHash, randomBytes } from 'crypto';
import {
  authorizationUrl,
  exchangeCode,
  MercadoPagoError,
  newVerifier,
  refreshTokens,
} from './mercado-pago';
import { decryptToken, encryptToken, parseEncryptionKey } from './token-cipher';

const key = randomBytes(32);
const app = {
  clientId: '123',
  clientSecret: 'secreto',
  redirectUri: 'https://reservahoy.cl/dashboard/settings/mercadopago',
};

// Mercado Pago simulado: responde lo que se le pida y anota lo que recibió
function fakeHttp(status: number, body: unknown) {
  const sent: Record<string, string>[] = [];
  const http = ((_url: string, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string) as Record<string, string>);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  }) as unknown as typeof fetch;
  return { http, sent };
}

describe('cifrado de los tokens', () => {
  it('descifra lo que cifró, y dos veces el mismo texto queda distinto', () => {
    const a = encryptToken(key, 'APP_USR-token');
    const b = encryptToken(key, 'APP_USR-token');
    expect(a).not.toBe(b);
    expect(a).not.toContain('APP_USR');
    expect(decryptToken(key, a)).toBe('APP_USR-token');
  });

  it('con otra clave o con el texto alterado, lanza', () => {
    const stored = encryptToken(key, 'APP_USR-token');
    expect(() => decryptToken(randomBytes(32), stored)).toThrow();
    const [v, iv, tag, data] = stored.split('.');
    const flipped = Buffer.from(data, 'base64url');
    flipped[0] ^= 1;
    expect(() =>
      decryptToken(key, [v, iv, tag, flipped.toString('base64url')].join('.')),
    ).toThrow();
    expect(() => decryptToken(key, 'APP_USR-sin-cifrar')).toThrow();
  });

  it('la clave son 32 bytes en base64; otra cosa no sirve', () => {
    expect(parseEncryptionKey(key.toString('base64'))).toEqual(key);
    expect(parseEncryptionKey(undefined)).toBeNull();
    expect(parseEncryptionKey('corta')).toBeNull();
  });
});

describe('Mercado Pago', () => {
  it('la dirección de autorización lleva el reto de PKCE, nunca el verificador ni el secreto', () => {
    const verifier = newVerifier();
    const url = new URL(authorizationUrl(app, 'estado', verifier));
    expect(url.origin + url.pathname).toBe(
      'https://auth.mercadopago.cl/authorization',
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: '123',
      response_type: 'code',
      platform_id: 'mp',
      state: 'estado',
      redirect_uri: app.redirectUri,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
    expect(url.href).not.toContain(verifier);
    expect(url.href).not.toContain('secreto');
  });

  it('cambia el código por los tokens y calcula cuándo vencen', async () => {
    const { http, sent } = fakeHttp(200, {
      access_token: 'a',
      refresh_token: 'r',
      expires_in: 15_552_000,
      user_id: 42,
    });
    const tokens = await exchangeCode(app, 'TG-1', 'verificador', http);
    expect(tokens).toMatchObject({
      userId: '42',
      accessToken: 'a',
      refreshToken: 'r',
    });
    const days = (tokens.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(180);
    expect(sent[0]).toEqual({
      client_id: '123',
      client_secret: 'secreto',
      grant_type: 'authorization_code',
      code: 'TG-1',
      redirect_uri: app.redirectUri,
      code_verifier: 'verificador',
    });
  });

  it('distingue un rechazo (invalid_grant) de una falla pasajera o nuestra', async () => {
    const failure = async (http: typeof fetch) =>
      (await refreshTokens(app, 'r', http).catch(
        (e: unknown) => e,
      )) as MercadoPagoError;
    expect(
      await failure(fakeHttp(400, { error: 'invalid_grant' }).http),
    ).toMatchObject({ status: 400, rejected: true });
    expect(
      await failure(fakeHttp(400, { error: 'invalid_client' }).http),
    ).toMatchObject({ status: 400, rejected: false });
    expect(await failure(fakeHttp(500, {}).http)).toMatchObject({
      status: 500,
      rejected: false,
    });
    expect(
      await failure(() => Promise.reject(new Error('sin red'))),
    ).toMatchObject({ status: null, rejected: false });
  });

  it('sin refresh_token no hay conexión, y el error no lleva lo que respondió', async () => {
    const e = (await exchangeCode(
      app,
      'TG-1',
      'v',
      fakeHttp(200, { access_token: 'APP_USR-x', expires_in: 1, user_id: 1 })
        .http,
    ).catch((x: unknown) => x)) as MercadoPagoError;
    expect(e).toBeInstanceOf(MercadoPagoError);
    expect(JSON.stringify(e) + e.message).not.toContain('APP_USR');
  });
});
