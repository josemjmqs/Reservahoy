import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateBusinessDto } from './update-business.dto';

const parse = async (body: object) => {
  const dto = plainToInstance(UpdateBusinessDto, body);
  return { dto, errors: (await validate(dto)).map((e) => e.property) };
};

describe('UpdateBusinessDto', () => {
  it.each(['+56 9 1234 5678', '22 345 6789', '(2) 2345-6789', '912345678'])(
    'acepta el teléfono "%s"',
    async (phone) => {
      expect((await parse({ phone })).errors).toEqual([]);
    },
  );

  it.each(['hola', '1234', '+56 9 1234 5678 ext 2', '<b>912345678</b>'])(
    'rechaza el teléfono "%s"',
    async (phone) => {
      expect((await parse({ phone })).errors).toEqual(['phone']);
    },
  );

  it('un teléfono vacío se guarda como null (lo borra)', async () => {
    const { dto, errors } = await parse({ phone: '   ' });
    expect(errors).toEqual([]);
    expect(dto.phone).toBeNull();
  });

  it('acepta una dirección con tildes, números y signos, sin espacios de sobra', async () => {
    const { dto, errors } = await parse({
      address: '  Av. Irarrázaval 2401, depto. 3-B, Ñuñoa #2 ',
    });
    expect(errors).toEqual([]);
    expect(dto.address).toBe('Av. Irarrázaval 2401, depto. 3-B, Ñuñoa #2');
  });

  it.each([
    'Av.',
    'a'.repeat(151),
    'Calle 1\nSantiago',
    'Calle <b>1</b>, Santiago',
    42,
  ])('rechaza la dirección %p', async (address) => {
    expect((await parse({ address })).errors).toEqual(['address']);
  });

  it('una dirección vacía o null se guarda como null (la borra)', async () => {
    expect((await parse({ address: '  ' })).dto.address).toBeNull();
    const { dto, errors } = await parse({ address: null });
    expect(errors).toEqual([]);
    expect(dto.address).toBeNull();
  });

  it.each([
    ['peluqueria.demo', 'peluqueria.demo'],
    ['@Peluqueria_Demo', 'peluqueria_demo'],
    [' @barberia.sur ', 'barberia.sur'],
    ['https://www.instagram.com/Barberia.Sur/', 'barberia.sur'],
    ['https://www.instagram.com/barberia.sur?igsh=MTN4dGZ1', 'barberia.sur'],
    ['instagram.com/barberia_sur', 'barberia_sur'],
    ['http://m.instagram.com/barberia', 'barberia'],
  ])('acepta el Instagram %p y guarda solo el usuario', async (value, handle) => {
    const { dto, errors } = await parse({ instagram: value });
    expect(errors).toEqual([]);
    expect(dto.instagram).toBe(handle);
  });

  it.each([
    'barbería',
    'barberia sur',
    '.barberia',
    'barberia.',
    'barberia..sur',
    'a'.repeat(31),
    '@',
    'https://www.instagram.com/p/C1abc/',
    'https://www.facebook.com/barberia',
    '<b>barberia</b>',
    42,
  ])('rechaza el Instagram %p', async (instagram) => {
    expect((await parse({ instagram })).errors).toEqual(['instagram']);
  });

  it('un Instagram vacío o null se guarda como null (lo borra)', async () => {
    expect((await parse({ instagram: ' ' })).dto.instagram).toBeNull();
    const { dto, errors } = await parse({ instagram: null });
    expect(errors).toEqual([]);
    expect(dto.instagram).toBeNull();
  });

  it('acepta un color #RRGGBB y lo guarda en minúsculas', async () => {
    const { dto, errors } = await parse({ brandColor: ' #0F766E ' });
    expect(errors).toEqual([]);
    expect(dto.brandColor).toBe('#0f766e');
  });

  it.each(['0f766e', '#0f7', '#0f766e00', 'red', 'rgb(0,0,0)', '#gggggg', 7])(
    'rechaza el color %p',
    async (brandColor) => {
      expect((await parse({ brandColor })).errors).toEqual(['brandColor']);
    },
  );

  it('un color vacío o null vuelve al de Reservahoy (null)', async () => {
    expect((await parse({ brandColor: '' })).dto.brandColor).toBeNull();
    const { dto, errors } = await parse({ brandColor: null });
    expect(errors).toEqual([]);
    expect(dto.brandColor).toBeNull();
  });

  it.each(['CLASSIC', 'SHOWCASE', 'COVER'])('acepta el estilo %p', async (publicStyle) => {
    const { dto, errors } = await parse({ publicStyle });
    expect(errors).toEqual([]);
    expect(dto.publicStyle).toBe(publicStyle);
  });

  it.each(['showcase', 'cover', 'MODERN', '', null, 1])(
    'rechaza el estilo %p',
    async (publicStyle) => {
      expect((await parse({ publicStyle })).errors).toEqual(['publicStyle']);
    },
  );

  it.each(['DENTAL', 'COURTS', 'OTHER'])('acepta el rubro %p', async (kind) => {
    const { dto, errors } = await parse({ kind });
    expect(errors).toEqual([]);
    expect(dto.kind).toBe(kind);
  });

  // FOOD llega con los pedidos, no antes
  it.each(['dental', 'FOOD', '', null, 1])(
    'rechaza el rubro %p',
    async (kind) => {
      expect((await parse({ kind })).errors).toEqual(['kind']);
    },
  );

  it('quita espacios al nombre y exige al menos 2 letras', async () => {
    expect((await parse({ name: '  Taller Pérez ' })).dto.name).toBe(
      'Taller Pérez',
    );
    expect((await parse({ name: ' a ' })).errors).toEqual(['name']);
  });

  // El plazo para cancelar con el enlace (docs/plan-cancelacion.md)
  it.each([0, 120, 720, 1440, 2880, null])(
    'acepta el plazo para cancelar %p',
    async (cancelNoticeMinutes) => {
      const { dto, errors } = await parse({ cancelNoticeMinutes });
      expect(errors).toEqual([]);
      expect(dto.cancelNoticeMinutes).toBe(cancelNoticeMinutes);
    },
  );

  it.each([60, -120, 121, 99999, '120', 1.5])(
    'rechaza el plazo para cancelar %p',
    async (cancelNoticeMinutes) => {
      expect((await parse({ cancelNoticeMinutes })).errors).toEqual([
        'cancelNoticeMinutes',
      ]);
    },
  );
});
