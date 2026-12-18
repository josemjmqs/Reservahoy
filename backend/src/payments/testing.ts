// Mercado Pago simulado para las pruebas de los cobros (reservas y pedidos):
// guarda las orders que se crearon y responde como su API de orders. `run`
// hace únicos los ids entre corridas, y `seller` es la cuenta del negocio
// (PaymentAccount.mpUserId es único: cada spec usa la suya, así corren a la
// vez)
export interface FakeOrder {
  id: string;
  status: string;
  reference: string;
  amount: number;
  userId: string;
  // Devoluciones hechas desde la cuenta del negocio
  refunds?: number[];
  // Cómo va un contracargo: in_process (por defecto), settled o reimbursed
  chargeback?: string;
}
export function fakeMercadoPago(run: string, seller: string) {
  const mp = {
    orders: new Map<string, FakeOrder>(),
    created: [] as Record<string, unknown>[],
    down: false,
    unauthorized: false,
    // Lo que pasa justo al cancelar (para simular un pago en ese momento)
    onCancel: null as ((o: FakeOrder) => void) | null,
  };
  const orderJson = (o: FakeOrder) => ({
    id: o.id,
    status: o.status,
    status_detail:
      o.status === 'processed'
        ? o.refunds?.length
          ? 'partially_refunded'
          : 'accredited'
        : o.status === 'charged_back'
          ? (o.chargeback ?? 'in_process')
          : null,
    user_id: o.userId,
    external_reference: o.reference,
    total_amount: String(o.amount),
    currency: 'CLP',
    checkout_url: `https://mp.test/checkout/${o.id}`,
    transactions: {
      payments:
        o.status === 'created' || o.status === 'canceled'
          ? []
          : [{ id: `PAY-${o.id}`, status: o.status }],
      refunds: (o.refunds ?? []).map((amount, i) => ({
        id: `REF${i}-${o.id}`,
        transaction_id: `PAY-${o.id}`,
        amount: amount.toFixed(2),
        status: 'processed',
      })),
    },
  });
  const mpError = (status: number, code: string) =>
    Response.json({ errors: [{ code }] }, { status });

  function fakeHttp(url: string, init?: RequestInit): Response {
    if (mp.down) throw new TypeError('fetch failed');
    if (mp.unauthorized) return mpError(401, 'invalid_credentials');
    const path = url.replace('https://api.mercadopago.com/v1/orders', '');
    const method = init?.method ?? 'GET';
    if (method === 'POST' && path === '') {
      const body = JSON.parse(init?.body as string) as {
        external_reference: string;
        total_amount: string;
      };
      mp.created.push(body);
      const o: FakeOrder = {
        id: `ORD${mp.orders.size + 1}-${run}`,
        status: 'created',
        reference: body.external_reference,
        amount: Number(body.total_amount),
        userId: seller,
      };
      mp.orders.set(o.id, o);
      return Response.json(orderJson(o), { status: 201 });
    }
    const [, id, action] = path.split('/');
    const o = mp.orders.get(id);
    if (!o) return mpError(404, 'order_not_found');
    if (action === 'cancel') {
      mp.onCancel?.(o);
      if (o.status === 'canceled')
        return mpError(409, 'order_already_canceled');
      if (o.status !== 'created') return mpError(409, 'cannot_cancel_order');
      o.status = 'canceled';
    }
    return Response.json(orderJson(o));
  }
  const http = (async (url: string, init?: RequestInit) =>
    fakeHttp(url, init)) as unknown as typeof fetch;
  return { mp, http };
}
