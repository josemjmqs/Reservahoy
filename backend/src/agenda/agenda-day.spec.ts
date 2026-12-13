import { DateTime } from 'luxon';
import { agendaDayOf, agendaRange, dayStartTime } from './agenda-day';

const tz = 'America/Santiago';
const local = (iso: string) => DateTime.fromISO(iso, { zone: tz }).toJSDate();

// 0 = domingo ... 6 = sábado
const h = (weekday: number, opensAt: string, closesAt: string) => ({
  weekday,
  opensAt,
  closesAt,
});

describe('dayStartTime', () => {
  it('sin horarios que pasen la medianoche, el día empieza a las 00:00', () => {
    expect(dayStartTime([h(1, '09:00', '18:00')], 2)).toBe('00:00');
    expect(dayStartTime([], 2)).toBe('00:00');
  });

  it('empieza con el último cierre de madrugada del día anterior', () => {
    const hours = [
      h(1, '18:00', '01:00'),
      h(1, '20:00', '02:30'), // otra cancha cierra más tarde
      h(2, '18:00', '04:00'), // el martes no cuenta para el martes
    ];
    expect(dayStartTime(hours, 2)).toBe('02:30');
    expect(dayStartTime(hours, 3)).toBe('04:00');
    expect(dayStartTime(hours, 1)).toBe('00:00');
  });

  it('el sábado en la noche corre el domingo', () => {
    expect(dayStartTime([h(6, '18:00', '01:00')], 0)).toBe('01:00');
  });

  it('cerrar justo a medianoche no corre el día', () => {
    expect(dayStartTime([h(1, '18:00', '00:00')], 2)).toBe('00:00');
  });
});

describe('agendaRange', () => {
  // 2032-03-15 es lunes
  it('un día sin madrugada va de 00:00 a 00:00', () => {
    expect(agendaRange('2032-03-16', '2032-03-16', tz, [])).toEqual({
      start: local('2032-03-16T00:00'),
      end: local('2032-03-17T00:00'),
    });
  });

  it('el lunes que cierra a la 01:00 llega hasta la 01:00 del martes, y el martes parte ahí', () => {
    const hours = [h(1, '18:00', '01:00')];
    expect(agendaRange('2032-03-15', '2032-03-15', tz, hours)).toEqual({
      start: local('2032-03-15T00:00'),
      end: local('2032-03-16T01:00'),
    });
    expect(agendaRange('2032-03-16', '2032-03-16', tz, hours)).toEqual({
      start: local('2032-03-16T01:00'),
      end: local('2032-03-17T00:00'),
    });
  });

  it('varios días: del comienzo del primero al final del último', () => {
    const hours = [h(0, '18:00', '01:00'), h(6, '18:00', '02:00')];
    // del domingo 14 al sábado 20
    expect(agendaRange('2032-03-14', '2032-03-20', tz, hours)).toEqual({
      start: local('2032-03-14T02:00'),
      end: local('2032-03-21T02:00'),
    });
  });
});

describe('agendaDayOf', () => {
  // 2032-03-15 es lunes
  const at = (iso: string) => DateTime.fromISO(iso, { zone: tz }).toJSDate();

  it('sin madrugada, el día de su fecha local (no el de UTC)', () => {
    expect(agendaDayOf(at('2032-03-16T00:30'), tz, [])).toBe('2032-03-16');
    // 23:30 en Santiago ya es el día siguiente en UTC
    expect(agendaDayOf(at('2032-03-16T23:30'), tz, [])).toBe('2032-03-16');
  });

  it('la madrugada de una jornada que pasa la medianoche es del día anterior', () => {
    const hours = [h(1, '18:00', '01:00')];
    expect(agendaDayOf(at('2032-03-16T00:00'), tz, hours)).toBe('2032-03-15');
    expect(agendaDayOf(at('2032-03-16T00:30'), tz, hours)).toBe('2032-03-15');
    // desde el cierre, ya es el martes
    expect(agendaDayOf(at('2032-03-16T01:00'), tz, hours)).toBe('2032-03-16');
    // el miércoles no tiene madrugada del martes
    expect(agendaDayOf(at('2032-03-17T00:30'), tz, hours)).toBe('2032-03-17');
  });

  it('coincide con agendaRange: está en el día que abre el enlace', () => {
    const hours = [h(1, '18:00', '01:00'), h(1, '20:00', '02:30')];
    for (const time of ['00:00', '01:59', '02:29', '02:30', '12:00']) {
      const instant = at(`2032-03-16T${time}`);
      const day = agendaDayOf(instant, tz, hours);
      const { start, end } = agendaRange(day, day, tz, hours);
      expect(instant >= start && instant < end).toBe(true);
    }
  });

  it('el domingo en la madrugada es del sábado', () => {
    expect(
      agendaDayOf(at('2032-03-21T00:30'), tz, [h(6, '18:00', '01:00')]),
    ).toBe('2032-03-20');
  });
});
