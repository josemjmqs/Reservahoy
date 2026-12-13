import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  DayHoursDto,
  dayHoursError,
  weekHoursError,
} from './set-working-hours.dto';

const errors = async (body: object) =>
  (await validate(plainToInstance(DayHoursDto, body))).map((e) => e.property);

const base = { weekday: 1, opensAt: '09:00', closesAt: '19:00' };

describe('DayHoursDto: almuerzo', () => {
  it('es opcional: ausente o con los dos en null', async () => {
    expect(await errors(base)).toEqual([]);
    expect(
      await errors({ ...base, breakStartsAt: null, breakEndsAt: null }),
    ).toEqual([]);
  });

  it('acepta las dos horas en formato HH:MM', async () => {
    expect(
      await errors({ ...base, breakStartsAt: '13:00', breakEndsAt: '14:00' }),
    ).toEqual([]);
  });

  it('con una hora exige la otra', async () => {
    expect(await errors({ ...base, breakStartsAt: '13:00' })).toEqual([
      'breakEndsAt',
    ]);
    expect(
      await errors({ ...base, breakStartsAt: null, breakEndsAt: '14:00' }),
    ).toEqual(['breakStartsAt']);
  });

  it.each(['13', '1:00', '24:00', '13:60', ''])(
    'rechaza la hora "%s"',
    async (time) => {
      expect(
        await errors({ ...base, breakStartsAt: time, breakEndsAt: '14:00' }),
      ).toEqual(['breakStartsAt']);
    },
  );
});

describe('dayHoursError', () => {
  const day = (breakStartsAt?: string | null, breakEndsAt?: string | null) =>
    Object.assign(new DayHoursDto(), { ...base, breakStartsAt, breakEndsAt });

  it('acepta un almuerzo dentro del horario', () => {
    expect(dayHoursError(day('13:00', '14:00'))).toBeNull();
    expect(dayHoursError(day('09:30', '18:30'))).toBeNull();
    expect(dayHoursError(day())).toBeNull();
  });

  it.each([
    ['09:00', '10:00'], // mañana vacía
    ['18:00', '19:00'], // tarde vacía
    ['08:00', '10:00'],
    ['18:00', '20:00'],
    ['14:00', '13:00'],
    ['13:00', '13:00'],
  ])('rechaza el almuerzo %s–%s', (start, end) => {
    expect(dayHoursError(day(start, end))).toMatch(/almuerzo/);
  });
});

describe('dayHoursError: horario pasada la medianoche', () => {
  const day = (
    opensAt: string,
    closesAt: string,
    lunch: [string, string] | [] = [],
  ) =>
    Object.assign(new DayHoursDto(), {
      weekday: 1,
      opensAt,
      closesAt,
      breakStartsAt: lunch[0] ?? null,
      breakEndsAt: lunch[1] ?? null,
    });

  it.each([
    ['18:00', '00:00'],
    ['18:00', '01:00'],
    ['20:00', '06:00'],
    ['00:00', '00:00'], // 24 horas
    ['05:00', '05:00'],
  ])('acepta de %s a %s del día siguiente', (open, close) => {
    expect(dayHoursError(day(open, close))).toBeNull();
  });

  it.each([
    ['20:00', '06:05'],
    ['10:00', '09:00'],
    ['18:00', '18:00'],
  ])('rechaza de %s a %s: pasa las 06:00', (open, close) => {
    expect(dayHoursError(day(open, close))).toBe(
      'El cierre debe ser después de la apertura o, si es del día siguiente, hasta las 06:00',
    );
  });

  it('acepta un almuerzo después de la medianoche o que la cruza', () => {
    expect(dayHoursError(day('18:00', '04:00', ['00:30', '01:00']))).toBeNull();
    expect(dayHoursError(day('18:00', '04:00', ['23:30', '00:30']))).toBeNull();
  });

  it.each([
    [['17:00', '19:00']], // empieza antes de abrir
    [['01:30', '02:30']], // termina después del cierre
    [['18:00', '19:00']], // mañana vacía
    [['01:00', '02:00']], // tarde vacía
  ] as [[string, string]][])('rechaza el almuerzo %s', (lunch) => {
    expect(dayHoursError(day('18:00', '02:00', lunch))).toMatch(
      /almuerzo debe quedar dentro/,
    );
  });
});

describe('weekHoursError', () => {
  const d = (weekday: number, opensAt: string, closesAt: string) => ({
    weekday,
    opensAt,
    closesAt,
  });

  it('acepta un cierre de madrugada antes o justo cuando abre el día siguiente', () => {
    expect(
      weekHoursError([d(1, '18:00', '02:00'), d(2, '09:00', '18:00')]),
    ).toBeNull();
    expect(
      weekHoursError([d(1, '18:00', '02:00'), d(2, '02:00', '18:00')]),
    ).toBeNull();
    expect(weekHoursError([d(1, '18:00', '05:00')])).toBeNull();
  });

  it('rechaza un cierre de madrugada después de que abre el día siguiente', () => {
    expect(
      weekHoursError([d(1, '18:00', '05:00'), d(2, '04:00', '18:00')]),
    ).toBe(
      'El lunes cierra a las 05:00 del día siguiente, después de que abre el martes',
    );
  });
});
