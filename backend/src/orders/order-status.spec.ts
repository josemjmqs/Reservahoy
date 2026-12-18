import { OrderStatus } from '@prisma/client';
import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListOrdersDto } from './dto/list-orders.dto';
import { UpdateOrderStatusDto } from './dto/update-order-status.dto';
import {
  canMoveOrder,
  CUSTOMER_CANCELLABLE_ORDER,
  OPEN_ORDER,
  orderMoveError,
  PANEL_ORDER_STATUSES,
} from './order-status';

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

  // Por pagar (docs/plan-cobro-pedidos.md): sale de ahí solo con el pago
  it('el negocio no mueve uno por pagar ni lo deja por pagar', () => {
    for (const other of ALL) {
      expect(canMoveOrder('PENDING', other)).toBe(false);
      expect(canMoveOrder(other, 'PENDING')).toBe(false);
    }
    expect(OPEN_ORDER).not.toContain('PENDING');
    expect(orderMoveError('PENDING', 'READY')).toBe(
      'El pedido está por pagar: no se puede marcar como listo para retirar',
    );
  });

  it('el panel no pide ni pone por pagar (400)', async () => {
    expect([...PANEL_ORDER_STATUSES].sort()).toEqual(
      ALL.filter((s) => s !== 'PENDING').sort(),
    );
    const errors = async (cls: typeof ListOrdersDto, status: string) =>
      (await validate(plainToInstance(cls, { status }))).length;
    expect(await errors(ListOrdersDto, 'PENDING')).toBe(1);
    expect(await errors(ListOrdersDto, 'CANCELLED')).toBe(0);
    expect(await errors(UpdateOrderStatusDto, 'PENDING')).toBe(1);
    expect(await errors(UpdateOrderStatusDto, 'READY')).toBe(0);
  });

  it('el cliente cancela con su enlace uno por pagar o recibido', () => {
    expect([...CUSTOMER_CANCELLABLE_ORDER].sort()).toEqual(['NEW', 'PENDING']);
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
