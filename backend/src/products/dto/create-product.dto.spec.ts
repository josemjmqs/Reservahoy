import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateProductDto, PRODUCT_PRICE_MAX } from './create-product.dto';
import { UpdateProductDto } from './update-product.dto';

const base = { name: 'Filtro de aceite', price: 8990 };

const parse = async (
  body: object,
  Dto: new () => object = CreateProductDto,
) => {
  const dto = plainToInstance(Dto, body) as CreateProductDto;
  const errors = await validate(dto);
  return {
    dto,
    errors: errors.map((e) => e.property),
    messages: errors.flatMap((e) => Object.values(e.constraints ?? {})),
  };
};

describe('CreateProductDto', () => {
  it('acepta un producto con nombre y precio, sin duración', async () => {
    expect((await parse(base)).errors).toEqual([]);
  });

  it('quita los espacios sobrantes del nombre y rechaza uno de menos de 2 caracteres', async () => {
    const { dto, errors } = await parse({ ...base, name: '  Filtro  ' });
    expect(errors).toEqual([]);
    expect(dto.name).toBe('Filtro');
    const short = await parse({ ...base, name: ' a ' });
    expect(short.errors).toEqual(['name']);
    expect(short.messages).toEqual([
      'El nombre debe tener al menos 2 caracteres',
    ]);
  });

  it('acepta hasta 80 caracteres en el nombre y rechaza más', async () => {
    expect((await parse({ ...base, name: 'a'.repeat(80) })).errors).toEqual([]);
    expect((await parse({ ...base, name: 'a'.repeat(81) })).errors).toEqual([
      'name',
    ]);
  });

  it('el precio es obligatorio', async () => {
    const { errors, messages } = await parse({ name: 'Filtro' });
    expect(errors).toEqual(['price']);
    expect(messages).toContain('El precio debe ser mayor que $0');
    expect((await parse({ ...base, price: null })).errors).toEqual(['price']);
  });

  it('el precio es un entero de pesos mayor que 0 y bajo el máximo', async () => {
    for (const price of [1, PRODUCT_PRICE_MAX]) {
      expect((await parse({ ...base, price })).errors).toEqual([]);
    }
    for (const price of [0, -100, 10.5, '8990', PRODUCT_PRICE_MAX + 1]) {
      expect((await parse({ ...base, price })).errors).toEqual(['price']);
    }
  });

  it('acepta hasta 300 caracteres de descripción y rechaza más', async () => {
    expect(
      (await parse({ ...base, description: 'a'.repeat(300) })).errors,
    ).toEqual([]);
    expect(
      (await parse({ ...base, description: 'a'.repeat(301) })).errors,
    ).toEqual(['description']);
  });

  it('subcategorías: sin espacios sobrantes, hasta 4 niveles y ninguna vacía', async () => {
    const { dto, errors } = await parse({
      ...base,
      category: 'Repuestos',
      subcategories: ['  Filtros ', 'Aceite'],
    });
    expect(errors).toEqual([]);
    expect(dto.subcategories).toEqual(['Filtros', 'Aceite']);
    expect(
      (
        await parse({
          ...base,
          category: 'Repuestos',
          subcategories: ['a', 'b', 'c', 'd', 'e'],
        })
      ).errors,
    ).toEqual(['subcategories']);
    expect(
      (await parse({ ...base, category: 'Repuestos', subcategories: ['  '] }))
        .errors,
    ).toEqual(['subcategories']);
    expect((await parse({ ...base, category: 'a'.repeat(41) })).errors).toEqual(
      ['category'],
    );
  });

  it('rechaza los campos de un servicio, como la duración', async () => {
    const dto = plainToInstance(CreateProductDto, { ...base, durationMin: 30 });
    // Con las mismas opciones que la ValidationPipe global de main.ts
    const errors = await validate(dto, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });
    expect(errors.map((e) => e.property)).toEqual(['durationMin']);
  });
});

describe('UpdateProductDto', () => {
  it('todo es opcional, y active debe ser booleano', async () => {
    expect((await parse({}, UpdateProductDto)).errors).toEqual([]);
    expect((await parse({ active: false }, UpdateProductDto)).errors).toEqual(
      [],
    );
    expect((await parse({ active: 'no' }, UpdateProductDto)).errors).toEqual([
      'active',
    ]);
  });

  it('al editar, el precio y el nombre no aceptan null ni valores inválidos', async () => {
    for (const body of [{ price: 0 }, { price: null }]) {
      expect((await parse(body, UpdateProductDto)).errors).toEqual(['price']);
    }
    for (const body of [{ name: null }, { name: ' a ' }]) {
      expect((await parse(body, UpdateProductDto)).errors).toEqual(['name']);
    }
    expect((await parse({ name: null }, UpdateProductDto)).messages).toContain(
      'El nombre es obligatorio',
    );
    const { dto } = await parse({ name: '  Filtro ' }, UpdateProductDto);
    expect(dto.name).toBe('Filtro');
  });
});
