import { createHash, randomBytes } from 'crypto';
import {
  authorizationUrl,
  cancelOrder,
  createOrder,
  getOrder,
  exchangeCode,
  localOverride,
  MercadoPagoError,
  newVerifier,
  parseScopes,
  refreshTokens,
  verifyWebhook,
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
      scope: 'offline_access read write',
    });
    const tokens = await exchangeCode(app, 'TG-1', 'verificador', http);
    expect(tokens).toMatchObject({
      userId: '42',
      accessToken: 'a',
      refreshToken: 'r',
      scopes: ['offline_access', 'read', 'write'],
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

  it('lee los permisos que informa Mercado Pago, y sin ellos quedan vacíos', async () => {
    expect(parseScopes('offline_access  read write read')).toEqual([
      'offline_access',
      'read',
      'write',
    ]);
    expect(parseScopes('read,write urn:global:admin:oauth')).toEqual([
      'read',
      'write',
      'urn:global:admin:oauth',
    ]);
    for (const nothing of [undefined, null, '', '  ', ['read'], 7]) {
      expect(parseScopes(nothing)).toEqual([]);
    }
    const tokens = await refreshTokens(
      app,
      'r',
      fakeHttp(200, {
        access_token: 'a',
        refresh_token: 'r2',
        expires_in: 1,
        user_id: 1,
      }).http,
    );
    expect(tokens.scopes).toEqual([]);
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

describe('Mercado Pago simulado (solo en las pruebas e2e)', () => {
  it('acepta solo una dirección http local', () => {
    expect(localOverride('http://localhost:3999')).toBe(
      'http://localhost:3999',
    );
    expect(localOverride('http://127.0.0.1:3999/')).toBe(
      'http://127.0.0.1:3999',
    );
    expect(localOverride('http://localhost:3999/authorization')).toBe(
      'http://localhost:3999/authorization',
    );
    for (const value of [
      undefined,
      '',
      'no es una dirección',
      'https://localhost:3999',
      'http://mercadopago.example.com',
      'http://localhost.example.com',
      'http://10.0.0.5:3999',
    ]) {
      expect(localOverride(value)).toBeNull();
    }
  });
});

describe('orders de Mercado Pago', () => {
  // Anota url, método y cabeceras; responde lo que se le pida
  function ordersHttp(status: number, body: unknown) {
    const calls: { url: string; init: RequestInit }[] = [];
    const http = ((url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(new Response(JSON.stringify(body), { status }));
    }) as unknown as typeof fetch;
    return { http, calls };
  }
  const order = {
    id: 'ORD01',
    status: 'processed',
    status_detail: 'accredited',
    user_id: 777,
    external_reference: 'pago-1',
    total_amount: '6000',
    currency: 'CLP',
    checkout_url: 'https://mp/checkout',
    transactions: { payments: [{ id: 'PAY01', status: 'processed' }] },
    payer: { email: 'no-se-usa@test.local' },
  };

  it('crea la order con el token del negocio y una clave de idempotencia por pago', async () => {
    const { http, calls } = ordersHttp(201, { ...order, status: 'created' });
    const created = await createOrder(
      'token-negocio',
      {
        reference: 'pago-1',
        amount: 6000,
        title: 'Reserva en Sol',
        expiresInMin: 15,
        returnUrl: 'https://reservahoy.cl/pago',
      },
      http,
    );
    const headers = calls[0].init.headers as Record<string, string>;
    expect(calls[0].init.method).toBe('POST');
    expect(headers.Authorization).toBe('Bearer token-negocio');
    expect(headers['X-Idempotency-Key']).toBe('create-pago-1');
    expect(created).toMatchObject({
      id: 'ORD01',
      checkoutUrl: 'https://mp/checkout',
    });
  });

  it('de la order lee solo lo que se usa, nada del comprador', async () => {
    const { http, calls } = ordersHttp(200, order);
    const read = await getOrder('t', 'ORD01', http);
    expect(calls[0].url).toBe('https://api.mercadopago.com/v1/orders/ORD01');
    expect(read).toEqual({
      id: 'ORD01',
      status: 'processed',
      statusDetail: 'accredited',
      userId: '777',
      reference: 'pago-1',
      totalAmount: 6000,
      currency: 'CLP',
      checkoutUrl: 'https://mp/checkout',
      paymentId: 'PAY01',
      refundedAmount: 0,
    });
  });

  it('suma solo las devoluciones hechas (la API manda los montos como texto)', async () => {
    const { http } = ordersHttp(200, {
      ...order,
      status_detail: 'partially_refunded',
      transactions: {
        payments: [{ id: 'PAY01', status: 'processed' }],
        refunds: [
          { id: 'REF1', amount: '1000.00', status: 'processed' },
          { id: 'REF2', amount: '500', status: 'processed' },
          { id: 'REF3', amount: '2000', status: 'in_process' },
        ],
      },
    });
    expect((await getOrder('t', 'ORD01', http)).refundedAmount).toBe(1500);
  });

  it('un error lleva el código de Mercado Pago; 401 y la cuenta bloqueada son un token rechazado', async () => {
    const conflict = ordersHttp(409, {
      errors: [{ code: 'cannot_cancel_order' }],
    });
    const e = await cancelOrder('t', 'ORD01', conflict.http).catch(
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(MercadoPagoError);
    expect(e).toMatchObject({
      status: 409,
      rejected: false,
      code: 'cannot_cancel_order',
    });
    expect(conflict.calls[0].url).toMatch(/\/v1\/orders\/ORD01\/cancel$/);

    const denied = ordersHttp(401, {
      errors: [{ code: 'invalid_credentials' }],
    });
    await expect(getOrder('t', 'ORD01', denied.http)).rejects.toMatchObject({
      rejected: true,
    });

    // 403: solo la cuenta bloqueada (claves revocadas) es un rechazo
    const blocked = ordersHttp(403, {
      errors: [{ code: 'pa_unauthorized_result_from_policies' }],
    });
    await expect(getOrder('t', 'ORD01', blocked.http)).rejects.toMatchObject({
      status: 403,
      rejected: true,
    });
    const forbidden = ordersHttp(403, { errors: [{ code: 'forbidden' }] });
    await expect(getOrder('t', 'ORD01', forbidden.http)).rejects.toMatchObject({
      status: 403,
      rejected: false,
      code: 'forbidden',
    });
  });
});

describe('firma de los avisos de Mercado Pago', () => {
  // HMAC-SHA256 de "id:ord01jq4s4kyz;request-id:2066b3d0-9e4f-4c3b-8a37;ts:1764800000;"
  // con "clave-de-prueba", calculado aparte
  const v1 = '64ef4e8d81ad844c13429f73930c272929d47d08372ecf3d224d0ef50cc29591';
  const signed = {
    signature: `ts=1764800000,v1=${v1}`,
    requestId: '2066b3d0-9e4f-4c3b-8a37',
    // Llega en mayúsculas y se firma en minúsculas
    dataId: 'ORD01JQ4S4KYZ',
  };

  it('acepta la firma, con el data.id en minúsculas', () => {
    expect(verifyWebhook('clave-de-prueba', signed)).toBe(true);
    // Con espacios después de la coma, como en algunos ejemplos
    expect(
      verifyWebhook('clave-de-prueba', {
        ...signed,
        signature: `ts=1764800000, v1=${v1}`,
      }),
    ).toBe(true);
  });

  it('rechaza otra clave, otra order, otro request-id u otro ts', () => {
    expect(verifyWebhook('otra-clave', signed)).toBe(false);
    expect(
      verifyWebhook('clave-de-prueba', { ...signed, dataId: 'ORD02' }),
    ).toBe(false);
    expect(
      verifyWebhook('clave-de-prueba', { ...signed, requestId: 'x' }),
    ).toBe(false);
    expect(
      verifyWebhook('clave-de-prueba', {
        ...signed,
        signature: `ts=1764800001,v1=${v1}`,
      }),
    ).toBe(false);
  });

  it('rechaza un aviso sin firma o con la firma mal formada, sin lanzar', () => {
    for (const signature of [
      undefined,
      '',
      `v1=${v1}`,
      'ts=1764800000',
      'ts=1764800000,v1=abc',
      `ts=1764800000,v1=${v1.slice(0, 62)}zz`,
    ]) {
      expect(verifyWebhook('clave-de-prueba', { ...signed, signature })).toBe(
        false,
      );
    }
    expect(
      verifyWebhook('clave-de-prueba', { ...signed, requestId: undefined }),
    ).toBe(false);
    expect(
      verifyWebhook('clave-de-prueba', { ...signed, dataId: undefined }),
    ).toBe(false);
  });
});
