import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateServiceDto } from './create-service.dto';
import { UpdateServiceDto } from './update-service.dto';
import { RenameCategoryDto } from './rename-category.dto';

const base = { name: 'Corte de pelo', durationMin: 30 };

const parse = async (
  body: object,
  Dto: new () => object = CreateServiceDto,
) => {
  const dto = plainToInstance(Dto, body) as CreateServiceDto;
  const errors = await validate(dto);
  return {
    dto,
    errors: errors.map((e) => e.property),
    messages: errors.flatMap((e) => Object.values(e.constraints ?? {})),
  };
};

describe('CreateServiceDto', () => {
  it('quita los espacios sobrantes del nombre', async () => {
    const { dto, errors } = await parse({ ...base, name: '  Corte  ' });
    expect(errors).toEqual([]);
    expect(dto.name).toBe('Corte');
  });

  it.each(['  ', ' a ', 'a'])(
    'rechaza el nombre "%s" (menos de 2 caracteres sin espacios), en español',
    async (name) => {
      const { errors, messages } = await parse({ ...base, name });
      expect(errors).toEqual(['name']);
      expect(messages).toEqual(['El nombre debe tener al menos 2 caracteres']);
    },
  );

  it('acepta hasta 80 caracteres en el nombre y rechaza más', async () => {
    expect((await parse({ ...base, name: 'a'.repeat(80) })).errors).toEqual([]);
    const { errors, messages } = await parse({ ...base, name: 'a'.repeat(81) });
    expect(errors).toEqual(['name']);
    expect(messages).toEqual(['El nombre puede tener hasta 80 caracteres']);
  });

  it('acepta hasta 40 caracteres en la categoría y rechaza más', async () => {
    expect((await parse({ ...base, category: 'c'.repeat(40) })).errors).toEqual(
      [],
    );
    const { errors, messages } = await parse({
      ...base,
      category: 'c'.repeat(41),
    });
    expect(errors).toEqual(['category']);
    expect(messages).toEqual(['La categoría puede tener hasta 40 caracteres']);
  });

  it('las subcategorías quitan espacios y van hasta 4 niveles de 40 caracteres', async () => {
    const ok = await parse({
      ...base,
      category: 'Cortes',
      subcategories: [' Hombre ', 'Degradados', 'Con diseño', 'c'.repeat(40)],
    });
    expect(ok.errors).toEqual([]);
    expect(ok.dto.subcategories?.slice(0, 2)).toEqual(['Hombre', 'Degradados']);

    const tooDeep = await parse({
      ...base,
      subcategories: ['a', 'b', 'c', 'd', 'e'],
    });
    expect(tooDeep.messages).toEqual([
      'Puede haber hasta 4 niveles de subcategorías',
    ]);
    const tooLong = await parse({ ...base, subcategories: ['c'.repeat(41)] });
    expect(tooLong.messages).toEqual([
      'Cada subcategoría puede tener hasta 40 caracteres',
    ]);
    const blank = await parse({ ...base, subcategories: ['Hombre', '  '] });
    expect(blank.messages).toEqual([
      'Las subcategorías no pueden quedar vacías',
    ]);
    for (const subcategories of ['Hombre', [3]]) {
      expect((await parse({ ...base, subcategories })).errors).toEqual([
        'subcategories',
      ]);
    }
  });

  it('la duración total puede ser de hasta 30 días', async () => {
    expect((await parse({ ...base, totalMin: 43200 })).errors).toEqual([]);
    const { errors, messages } = await parse({ ...base, totalMin: 43201 });
    expect(errors).toEqual(['totalMin']);
    expect(messages).toEqual(['La duración total puede ser de hasta 30 días']);
  });

  it('el máximo de la duración total va de 5 minutos a 30 días, en enteros', async () => {
    for (const totalMaxMin of [5, 43200, null, undefined]) {
      expect((await parse({ ...base, totalMaxMin })).errors).toEqual([]);
    }
    for (const totalMaxMin of [4, 43201, 60.5, '60']) {
      expect((await parse({ ...base, totalMaxMin })).errors).toEqual([
        'totalMaxMin',
      ]);
    }
  });

  it('la atención va de 5 a 480 minutos, en enteros', async () => {
    for (const durationMin of [5, 480]) {
      expect((await parse({ ...base, durationMin })).errors).toEqual([]);
    }
    for (const durationMin of [4, 481, 30.5, '30']) {
      expect((await parse({ ...base, durationMin })).errors).toEqual([
        'durationMin',
      ]);
    }
    expect((await parse({ name: 'Corte' })).errors).toEqual(['durationMin']);
  });

  it('el precio es opcional, entero y desde 0', async () => {
    for (const price of [0, 15000, null, undefined]) {
      expect((await parse({ ...base, price })).errors).toEqual([]);
    }
    for (const price of [-1, 990.5, '15000']) {
      expect((await parse({ ...base, price })).errors).toEqual(['price']);
    }
  });

  it('la duración total parte en 5 minutos', async () => {
    expect((await parse({ ...base, totalMin: 5 })).errors).toEqual([]);
    expect((await parse({ ...base, totalMin: 4 })).errors).toEqual([
      'totalMin',
    ]);
  });

  it('acepta hasta 300 caracteres en la descripción y rechaza más', async () => {
    expect(
      (await parse({ ...base, description: 'd'.repeat(300) })).errors,
    ).toEqual([]);
    const { errors, messages } = await parse({
      ...base,
      description: 'd'.repeat(301),
    });
    expect(errors).toEqual(['description']);
    expect(messages).toEqual([
      'La descripción puede tener hasta 300 caracteres',
    ]);
  });

  it('al editar todo es opcional y "active" debe ser booleano', async () => {
    expect((await parse({}, UpdateServiceDto)).errors).toEqual([]);
    expect((await parse({ active: false }, UpdateServiceDto)).errors).toEqual(
      [],
    );
    expect((await parse({ active: 'false' }, UpdateServiceDto)).errors).toEqual(
      ['active'],
    );
  });

  it('al editar también quita espacios y exige el mínimo del nombre', async () => {
    const ok = await parse({ name: ' Barba ' }, UpdateServiceDto);
    expect(ok.errors).toEqual([]);
    expect(ok.dto.name).toBe('Barba');
    expect((await parse({ name: '   ' }, UpdateServiceDto)).errors).toEqual([
      'name',
    ]);
  });
});

describe('RenameCategoryDto', () => {
  it('quita los espacios de cada nivel', async () => {
    const { dto, errors } = await parse(
      { path: [' Cortes ', 'Hombre'], newPath: ['Cortes', ' Caballero '] },
      RenameCategoryDto,
    );
    expect(errors).toEqual([]);
    expect(dto).toMatchObject({
      path: ['Cortes', 'Hombre'],
      newPath: ['Cortes', 'Caballero'],
    });
  });

  it('cada camino va de 1 a 5 niveles de 1 a 40 caracteres', async () => {
    const check = async (newPath: unknown) =>
      (await parse({ path: ['Cortes'], newPath }, RenameCategoryDto)).messages;
    expect(await check(['a', 'b', 'c', 'd', 'c'.repeat(40)])).toEqual([]);
    expect(await check([])).toEqual(['Falta la categoría']);
    expect(await check(['a', 'b', 'c', 'd', 'e', 'f'])).toEqual([
      'Una categoría puede tener hasta 5 niveles',
    ]);
    expect(await check(['Cortes', '  '])).toEqual([
      'El nombre de la categoría no puede quedar vacío',
    ]);
    expect(await check(['c'.repeat(41)])).toEqual([
      'La categoría puede tener hasta 40 caracteres',
    ]);
    expect(
      (await parse({ newPath: ['Cortes'] }, RenameCategoryDto)).errors,
    ).toEqual(['path']);
  });
});
