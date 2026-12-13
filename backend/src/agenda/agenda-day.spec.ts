import { DateTime } from 'luxon';
import { agendaDate, agendaRange, dayStartTime } from './agenda-day';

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

describe('agendaDate', () => {
  // 2032-03-15 es lunes
  const hours = [h(1, '18:00', '01:00')];

  it('a las 00:30 del martes es el lunes (la jornada del lunes)', () => {
    expect(agendaDate(local('2032-03-16T00:30'), tz, hours)).toBe('2032-03-15');
  });

  it('desde el cierre de madrugada ya es el martes', () => {
    expect(agendaDate(local('2032-03-16T01:00'), tz, hours)).toBe('2032-03-16');
    expect(agendaDate(local('2032-03-16T10:00'), tz, hours)).toBe('2032-03-16');
  });

  it('sin horarios que pasen la medianoche, el día calendario', () => {
    expect(agendaDate(local('2032-03-16T00:30'), tz, [])).toBe('2032-03-16');
  });

  it('siempre cae dentro del día de la Agenda (agendaRange), también en el cambio de horario', () => {
    const week = [
      h(6, '18:00', '02:30'),
      h(0, '18:00', '06:00'),
      h(1, '20:00', '01:00'),
    ];
    for (const start of [
      '2032-03-14T00:00',
      '2026-09-04T00:00',
      '2026-04-03T00:00',
    ]) {
      const first = DateTime.fromISO(start, { zone: tz });
      for (let i = 0; i < 7 * 24 * 6; i++) {
        const at = first.plus({ minutes: i * 10 }).toJSDate();
        const day = agendaDate(at, tz, week);
        const range = agendaRange(day, day, tz, week);
        expect([at, at >= range.start && at < range.end]).toEqual([at, true]);
      }
    }
  });
});
