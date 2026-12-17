import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate, type ValidationError } from 'class-validator';
import {
  MAX_PRODUCT_LINES,
  MAX_PRODUCT_QUANTITY,
} from '../../availability/booking-limits';
import { CreateOrderDto } from './create-order.dto';

// Con las mismas opciones que el ValidationPipe de main.ts
const base = {
  products: [{ productId: 'p1', quantity: 2 }],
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
    await validate(plainToInstance(CreateOrderDto, body), {
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );

describe('CreateOrderDto', () => {
  it('acepta productos con su cantidad, teléfono y notas', async () => {
    expect(await parse(base)).toEqual([]);
    expect(
      await parse({
        ...base,
        phone: '+56912345678',
        notes: 'Lo retiro el lunes',
      }),
    ).toEqual([]);
  });

  it('pide al menos un producto', async () => {
    expect(await parse({ ...base, products: [] })).toContain(
      'Elige al menos un producto',
    );
    expect(await parse({ ...base, products: undefined })).not.toEqual([]);
  });

  it(`hasta ${MAX_PRODUCT_LINES} productos distintos y ${MAX_PRODUCT_QUANTITY} unidades de cada uno`, async () => {
    const lines = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        productId: `p${i}`,
        quantity: 1,
      }));
    expect(
      await parse({ ...base, products: lines(MAX_PRODUCT_LINES) }),
    ).toEqual([]);
    expect(
      await parse({ ...base, products: lines(MAX_PRODUCT_LINES + 1) }),
    ).toContain(`Puedes pedir hasta ${MAX_PRODUCT_LINES} productos distintos`);
    expect(
      await parse({
        ...base,
        products: [{ productId: 'p1', quantity: MAX_PRODUCT_QUANTITY + 1 }],
      }),
    ).toContain(
      `Puedes pedir hasta ${MAX_PRODUCT_QUANTITY} unidades de cada producto`,
    );
    expect(
      await parse({ ...base, products: [{ productId: 'p1', quantity: 0 }] }),
    ).toContain('La cantidad debe ser al menos 1');
  });

  it('el correo se normaliza y debe ser válido; el nombre, de dos letras', async () => {
    const dto = plainToInstance(CreateOrderDto, {
      ...base,
      email: '  Cliente@Test.LOCAL ',
    });
    expect(dto.email).toBe('cliente@test.local');
    expect(await parse({ ...base, email: 'no-es-correo' })).not.toEqual([]);
    expect(await parse({ ...base, name: 'A' })).not.toEqual([]);
  });

  it('no acepta hora ni servicios: un pedido no los lleva', async () => {
    expect(
      await parse({ ...base, startsAt: '2030-01-07T13:00:00.000Z' }),
    ).not.toEqual([]);
    expect(await parse({ ...base, serviceIds: ['s1'] })).not.toEqual([]);
  });
});
