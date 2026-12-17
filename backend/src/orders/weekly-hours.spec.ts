import { weeklyHourGroups, weeklyHours } from './weekly-hours';

const h = (weekday: number, opensAt: string, closesAt: string) => ({
  weekday,
  opensAt,
  closesAt,
});

describe('weeklyHours', () => {
  it('junta los días seguidos con el mismo horario, desde el lunes', () => {
    expect(
      weeklyHours([
        ...[1, 2, 3, 4, 5].map((d) => h(d, '09:00', '18:00')),
        h(6, '10:00', '14:00'),
      ]),
    ).toEqual(['Lunes a viernes: 09:00 a 18:00', 'Sábado: 10:00 a 14:00']);
  });

  it('dos días seguidos van con "y"; un día cerrado corta el grupo', () => {
    expect(
      weeklyHours([
        h(1, '09:00', '18:00'),
        h(2, '09:00', '18:00'),
        h(4, '09:00', '18:00'),
        h(0, '10:00', '13:00'),
      ]),
    ).toEqual([
      'Lunes y martes: 09:00 a 18:00',
      'Jueves: 09:00 a 18:00',
      'Domingo: 10:00 a 13:00',
    ]);
  });

  it('con varios que atienden, de la primera apertura al último cierre', () => {
    expect(
      weeklyHours([h(1, '10:00', '19:00'), h(1, '09:00', '17:00')]),
    ).toEqual(['Lunes: 09:00 a 19:00']);
  });

  it('un cierre pasada la medianoche cuenta como el más tarde', () => {
    expect(
      weeklyHours([h(5, '18:00', '01:00'), h(5, '12:00', '23:00')]),
    ).toEqual(['Viernes: 12:00 a 01:00']);
  });

  it('sin horario, nada', () => {
    expect(weeklyHours([])).toEqual([]);
  });
});

describe('weeklyHourGroups', () => {
  it('los mismos grupos que el correo, con cada hora aparte para la página', () => {
    const hours = [
      ...[1, 2, 3].map((d) => h(d, '09:00', '18:00')),
      h(5, '18:00', '01:00'),
    ];
    expect(weeklyHourGroups(hours)).toEqual([
      { days: 'Lunes a miércoles', from: '09:00', to: '18:00' },
      { days: 'Viernes', from: '18:00', to: '01:00' },
    ]);
    expect(weeklyHours(hours)).toEqual([
      'Lunes a miércoles: 09:00 a 18:00',
      'Viernes: 18:00 a 01:00',
    ]);
  });

  it('sin horario, ningún grupo', () => {
    expect(weeklyHourGroups([])).toEqual([]);
  });
});
