import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
import {
  MAX_PRODUCT_LINES,
  MAX_PRODUCT_QUANTITY,
} from '../../availability/booking-limits';
import { CreateBookingDto } from './create-booking.dto';

// Con las mismas opciones que el ValidationPipe de main.ts
const base = {
  serviceIds: ['s1'],
  startsAt: '2030-01-07T13:00:00.000Z',
  name: 'Cliente',
  email: 'cliente@test.local',
};

const messages = (errors: ValidationError[]): string[] =>
  errors.flatMap((e) => [
    ...Object.values(e.constraints ?? {}),
    ...messages(e.children ?? []),
  ]);

const parse = async (body: object) =>
  messages(
    await validate(plainToInstance(CreateBookingDto, body), {
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

const line = (quantity: unknown, productId: unknown = 'p1') => ({
  productId,
  quantity,
});

describe('CreateBookingDto: productos', () => {
  it('sin productos sigue igual, y acepta productos con su cantidad', async () => {
    expect(await parse(base)).toEqual([]);
    expect(
      await parse({
        ...base,
        products: [line(1), line(MAX_PRODUCT_QUANTITY, 'p2')],
      }),
    ).toEqual([]);
  });

  it('la cantidad es un entero de 1 al máximo', async () => {
    expect(await parse({ ...base, products: [line(0)] })).toEqual([
      'La cantidad debe ser al menos 1',
    ]);
    expect(
      await parse({ ...base, products: [line(MAX_PRODUCT_QUANTITY + 1)] }),
    ).toEqual([
      `Puedes pedir hasta ${MAX_PRODUCT_QUANTITY} unidades de cada producto`,
    ]);
    expect(await parse({ ...base, products: [line(1.5)] })).toEqual([
      'La cantidad debe ser un número entero',
    ]);
    expect(await parse({ ...base, products: [line('2')] })).not.toEqual([]);
  });

  it('cada línea lleva el producto y nada más', async () => {
    expect(await parse({ ...base, products: [line(1, 7)] })).not.toEqual([]);
    expect(
      await parse({ ...base, products: [{ ...line(1), unitPrice: 1 }] }),
    ).toEqual(['property unitPrice should not exist']);
    expect(await parse({ ...base, products: ['p1'] })).not.toEqual([]);
  });

  it('acepta hasta el máximo de productos distintos', async () => {
    const lines = (n: number) =>
      Array.from({ length: n }, (_, i) => line(1, `p${i}`));
    expect(
      await parse({ ...base, products: lines(MAX_PRODUCT_LINES) }),
    ).toEqual([]);
    expect(
      await parse({ ...base, products: lines(MAX_PRODUCT_LINES + 1) }),
    ).toEqual([
      `Puedes sumar hasta ${MAX_PRODUCT_LINES} productos distintos por reserva`,
    ]);
  });
});
