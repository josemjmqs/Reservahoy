import { OrderStatus } from '@prisma/client';
import { canMoveOrder, OPEN_ORDER, orderMoveError } from './order-status';

const ALL = Object.values(OrderStatus);

describe('cambios de estado de un pedido', () => {
  it('permite justo los del plan', () => {
    const allowed = ALL.flatMap((from) =>
      ALL.filter((to) => canMoveOrder(from, to)).map((to) => `${from}→${to}`),
    );
    expect(allowed.sort()).toEqual(
      [
        'NEW→READY',
        'NEW→PICKED_UP',
        'NEW→CANCELLED',
        'READY→NEW',
        'READY→PICKED_UP',
        'READY→CANCELLED',
      ].sort(),
    );
  });

  it('uno retirado o cancelado ya no cambia', () => {
    for (const from of ['PICKED_UP', 'CANCELLED'] as const) {
      for (const to of ALL) expect(canMoveOrder(from, to)).toBe(false);
    }
  });

  it('los abiertos son los que puede mover el negocio', () => {
    expect([...OPEN_ORDER].sort()).toEqual(
      ALL.filter((from) => ALL.some((to) => canMoveOrder(from, to))).sort(),
    );
  });

  it('el mensaje dice en qué estado quedó', () => {
    expect(orderMoveError('READY', 'READY')).toBe(
      'El pedido ya está listo para retirar',
    );
    expect(orderMoveError('PICKED_UP', 'CANCELLED')).toBe(
      'El pedido está retirado: no se puede marcar como cancelado',
    );
  });
});
