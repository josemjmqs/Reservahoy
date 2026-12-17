import type { OrderNoticesService } from './order-notices.service';

// Para las pruebas que crean OrdersService o PublicOrdersService sin probar
// los avisos
export const noOrderNotices = {
  received: () => Promise.resolve(),
  ready: () => Promise.resolve(),
  cancelledByBusiness: () => Promise.resolve(),
  cancelledByCustomer: () => Promise.resolve(),
} as unknown as OrderNoticesService;

// Anota qué aviso se pidió y para qué pedido (id, o el token al cancelar el
// cliente)
export function recordedOrderNotices() {
  const calls: [string, string][] = [];
  const record = (kind: string) => (ref: string) => {
    calls.push([kind, ref]);
    return Promise.resolve();
  };
  const notices = {
    received: record('received'),
    ready: record('ready'),
    cancelledByBusiness: record('cancelledByBusiness'),
    cancelledByCustomer: record('cancelledByCustomer'),
  } as unknown as OrderNoticesService;
  return { notices, calls };
}
