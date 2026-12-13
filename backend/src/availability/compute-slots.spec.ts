import { DateTime } from 'luxon';
import { computeSlots } from './compute-slots';

const base = {
  date: '2026-11-02',
  timezone: 'America/Santiago',
  opensAt: '09:00',
  closesAt: '12:00',
  durationMin: 60,
  busy: [],
  now: new Date('2026-10-01T00:00:00Z'),
};

describe('computeSlots', () => {
  it('genera todos los espacios de un día libre', () => {
    expect(computeSlots(base)).toHaveLength(3); // 9, 10, 11
  });

  it('descarta espacios que se solapan con una reserva', () => {
    // En noviembre Santiago es UTC-3: 10:00 local = 13:00 UTC
    const slots = computeSlots({
      ...base,
      busy: [
        {
          startsAt: new Date('2026-11-02T13:00:00Z'),
          endsAt: new Date('2026-11-02T14:00:00Z'),
        },
      ],
    });
    expect(slots).toHaveLength(2);
  });

  it('una reserva que termina justo al inicio no bloquea', () => {
    const slots = computeSlots({
      ...base,
      busy: [
        {
          startsAt: new Date('2026-11-02T12:00:00Z'), // 09:00 local
          endsAt: new Date('2026-11-02T13:00:00Z'), // 10:00 local
        },
      ],
    });
    expect(slots).toHaveLength(2); // solo se pierde el de las 9
  });

  it('no ofrece horas pasadas', () => {
    const slots = computeSlots({
      ...base,
      now: new Date('2026-11-02T13:30:00Z'), // 10:30 local
    });
    expect(slots).toHaveLength(1); // solo 11:00
  });

  it('no ofrece un servicio que no cabe antes del cierre', () => {
    const slots = computeSlots({ ...base, durationMin: 90, stepMin: 60 });
    // 9:00-10:30, 10:00-11:30; 11:00-12:30 ya no cabe
    expect(slots).toHaveLength(2);
  });

  describe('con almuerzo', () => {
    // 09:00–18:00 con almuerzo de 13:00 a 14:00 (UTC-3 en noviembre)
    const lunch = {
      ...base,
      closesAt: '18:00',
      breakStartsAt: '13:00',
      breakEndsAt: '14:00',
    };
    const local = (slots: Date[]) =>
      slots.map((s) => `${s.getUTCHours() - 3}:${s.getUTCMinutes()}`);

    it('no ofrece horas que crucen el almuerzo', () => {
      const slots = local(computeSlots(lunch));
      expect(slots).toContain('12:0');
      expect(slots).not.toContain('13:0');
      expect(slots).toContain('14:0');
      expect(slots).toHaveLength(8); // 4 en la mañana y 4 en la tarde
    });

    it('la tarde parte al terminar el almuerzo aunque no calce con la grilla', () => {
      // 45 min: la mañana 9:00, 9:45, 10:30, 11:15, 12:00; la tarde desde 14:00
      const slots = local(computeSlots({ ...lunch, durationMin: 45 }));
      expect(slots).toContain('12:0');
      expect(slots).not.toContain('12:45');
      expect(slots[5]).toBe('14:0');
    });

    it('sin las dos horas del almuerzo se ignora', () => {
      expect(computeSlots({ ...lunch, breakEndsAt: null })).toHaveLength(9);
    });
  });

  it('respeta la zona horaria: 09:00 local es 12:00 UTC en noviembre', () => {
    const [first] = computeSlots(base);
    expect(first.toISOString()).toBe('2026-11-02T12:00:00.000Z');
  });
});

describe('computeSlots y horario de verano', () => {
  const common = {
    timezone: 'America/Santiago',
    opensAt: '09:00',
    closesAt: '12:00',
    durationMin: 60,
    busy: [],
    now: new Date('2026-01-01T00:00:00Z'),
  };

  const WINTER_DATE = '2026-07-06'; // UTC-4
  const SUMMER_DATE = '2026-11-02'; // UTC-3

  it('en invierno 09:00 local equivale a 13:00 UTC', () => {
    const [first] = computeSlots({ ...common, date: WINTER_DATE });
    expect(first.toISOString()).toBe('2026-07-06T13:00:00.000Z');
  });

  it('en verano 09:00 local equivale a 12:00 UTC', () => {
    const [first] = computeSlots({ ...common, date: SUMMER_DATE });
    expect(first.toISOString()).toBe('2026-11-02T12:00:00.000Z');
  });

  it('la hora local es la misma (09:00) en ambas estaciones', () => {
    const local = (d: Date) =>
      d.toLocaleTimeString('en-GB', {
        timeZone: 'America/Santiago',
        hour: '2-digit',
        minute: '2-digit',
      });
    const w = computeSlots({ ...common, date: WINTER_DATE });
    const s = computeSlots({ ...common, date: SUMMER_DATE });
    expect(local(w[0])).toBe('09:00');
    expect(local(s[0])).toBe('09:00');
  });

  it('la hora local no se corre alrededor del cambio de horario', () => {
    const casos: [string, string][] = [
      ['2026-04-03', '2026-04-03T12:00:00.000Z'], // antes del cambio a invierno
      ['2026-04-06', '2026-04-06T13:00:00.000Z'], // después
      ['2026-09-04', '2026-09-04T13:00:00.000Z'], // antes del cambio a verano
      ['2026-09-07', '2026-09-07T12:00:00.000Z'], // después
    ];
    for (const [date, esperado] of casos) {
      const [first] = computeSlots({ ...common, date });
      expect(first.toISOString()).toBe(esperado);
    }
  });

  // El día exacto del cambio: en Chile ocurre a medianoche, así que ese día
  // dura 25 h (abril) o 23 h (septiembre); el horario del local no debe moverse
  it.each([
    ['2026-04-05', 'vuelta al horario de invierno (día de 25 h)', '13'],
    ['2026-09-06', 'cambio al horario de verano (día de 23 h)', '12'],
  ])(
    'el %s (%s) ofrece 09:00, 10:00 y 11:00 hora local',
    (date, _, utcHour) => {
      const slots = computeSlots({ ...common, date });
      expect(slots).toHaveLength(3);
      expect(slots[0].toISOString()).toBe(`${date}T${utcHour}:00:00.000Z`);
      const local = slots.map((d) =>
        d.toLocaleTimeString('en-GB', {
          timeZone: 'America/Santiago',
          hour: '2-digit',
          minute: '2-digit',
        }),
      );
      expect(local).toEqual(['09:00', '10:00', '11:00']);
    },
  );
});

describe('computeSlots: horario pasada la medianoche', () => {
  const tz = 'America/Santiago';
  const night = {
    date: '2026-11-02', // lunes, UTC-3
    timezone: tz,
    opensAt: '21:00',
    closesAt: '01:00',
    durationMin: 60,
    busy: [],
    now: new Date('2026-10-01T00:00:00Z'),
  };
  const local = (slots: Date[]) =>
    slots.map((d) =>
      DateTime.fromJSDate(d, { zone: tz }).toFormat('ccc HH:mm', {
        locale: 'en',
      }),
    );

  it('la jornada sigue hasta el cierre del día siguiente', () => {
    expect(local(computeSlots(night))).toEqual([
      'Mon 21:00',
      'Mon 22:00',
      'Mon 23:00',
      'Tue 00:00',
    ]);
  });

  it('cerrar a las 00:00 deja la última hora de 23:00 a 00:00', () => {
    expect(local(computeSlots({ ...night, closesAt: '00:00' }))).toEqual([
      'Mon 21:00',
      'Mon 22:00',
      'Mon 23:00',
    ]);
  });

  it('una reserva de madrugada ocupa su hora', () => {
    const slots = computeSlots({
      ...night,
      busy: [
        {
          startsAt: new Date('2026-11-03T03:00:00Z'), // martes 00:00
          endsAt: new Date('2026-11-03T04:00:00Z'),
        },
      ],
    });
    expect(local(slots)).not.toContain('Tue 00:00');
    expect(slots).toHaveLength(3);
  });

  it('con almuerzo después de la medianoche', () => {
    const slots = computeSlots({
      ...night,
      closesAt: '03:00',
      breakStartsAt: '00:00',
      breakEndsAt: '01:00',
    });
    expect(local(slots)).toEqual([
      'Mon 21:00',
      'Mon 22:00',
      'Mon 23:00',
      'Tue 01:00',
      'Tue 02:00',
    ]);
  });

  it('24 horas: de la apertura a la misma hora del día siguiente', () => {
    const slots = computeSlots({
      ...night,
      opensAt: '00:00',
      closesAt: '00:00',
    });
    expect(slots).toHaveLength(24);
    expect(local(slots).at(-1)).toBe('Mon 23:00');
  });

  // En Chile la hora cambia a medianoche: la noche del cambio tiene una hora
  // más o una menos, y la jornada sigue cerrando a las 02:00 del reloj
  it.each([
    ['2026-04-04', 'una hora más', 7],
    ['2026-09-05', 'una hora menos', 5],
  ])('la noche del %s (%s) cierra a las 02:00 hora local', (date, _, count) => {
    const slots = computeSlots({
      ...night,
      date,
      opensAt: '20:00',
      closesAt: '02:00',
      now: new Date('2026-01-01T00:00:00Z'),
    });
    expect(slots).toHaveLength(count);
    const end = DateTime.fromJSDate(slots.at(-1)!, { zone: tz }).plus({
      hours: 1,
    });
    expect(end.toFormat('HH:mm')).toBe('02:00');
  });
});
