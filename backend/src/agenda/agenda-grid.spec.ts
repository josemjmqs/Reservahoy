import { DateTime } from 'luxon';
import { gridDay, type GridHoursInput } from './agenda-grid';

const tz = 'America/Santiago';
const date = '2032-03-10'; // miércoles
const local = (time: string, on = date) =>
  DateTime.fromISO(`${on}T${time}`, { zone: tz }).toJSDate();

// Un día de la Agenda sin horarios que pasen la medianoche: de 00:00 a 00:00
const window = { start: local('00:00'), end: local('00:00', '2032-03-11') };

const courts = [
  { id: 'c1', displayName: 'Cancha 1' },
  { id: 'c2', displayName: 'Cancha 2' },
];
const hours = (
  memberId: string,
  opensAt: string,
  closesAt: string,
  lunch?: [string, string],
): GridHoursInput => ({
  memberId,
  opensAt,
  closesAt,
  breakStartsAt: lunch?.[0] ?? null,
  breakEndsAt: lunch?.[1] ?? null,
});

describe('gridDay', () => {
  it('arma una columna por agenda, en orden, con su horario', () => {
    const grid = gridDay({
      date,
      timezone: tz,
      window,
      members: courts,
      hours: [hours('c2', '10:00', '22:00'), hours('c1', '09:00', '23:00')],
      blocks: [],
      bookings: [],
    });
    expect(grid.members.map((m) => m.id)).toEqual(['c1', 'c2']);
    expect(grid.members[0].spans).toEqual([
      { start: local('09:00'), end: local('23:00') },
    ]);
    expect(grid.members[1].spans).toEqual([
      { start: local('10:00'), end: local('22:00') },
    ]);
    // De la primera apertura al último cierre
    expect(grid.range).toEqual({ start: local('09:00'), end: local('23:00') });
  });

  it('el almuerzo corta el horario en dos tramos', () => {
    const grid = gridDay({
      date,
      timezone: tz,
      window,
      members: [courts[0]],
      hours: [hours('c1', '10:00', '19:00', ['13:00', '14:00'])],
      blocks: [],
      bookings: [],
    });
    expect(grid.members[0].spans).toEqual([
      { start: local('10:00'), end: local('13:00') },
      { start: local('14:00'), end: local('19:00') },
    ]);
    // El almuerzo no corta el rango
    expect(grid.range).toEqual({ start: local('10:00'), end: local('19:00') });
  });

  it('una agenda sin horario ese día queda sin tramos', () => {
    const grid = gridDay({
      date,
      timezone: tz,
      window,
      members: courts,
      hours: [hours('c1', '09:00', '18:00')],
      blocks: [],
      bookings: [],
    });
    expect(grid.members[1].spans).toEqual([]);
    expect(grid.range).toEqual({ start: local('09:00'), end: local('18:00') });
  });

  it('cada columna lleva sus bloqueos y los de todo el negocio, recortados al día', () => {
    const grid = gridDay({
      date,
      timezone: tz,
      window,
      members: courts,
      hours: [hours('c1', '09:00', '23:00'), hours('c2', '09:00', '23:00')],
      blocks: [
        // De todo el negocio, desde el día anterior hasta las 10:00
        {
          memberId: null,
          startsAt: local('20:00', '2032-03-09'),
          endsAt: local('10:00'),
          reason: 'Riego',
        },
        // Solo de la cancha 2
        {
          memberId: 'c2',
          startsAt: local('15:00'),
          endsAt: local('17:00'),
          reason: null,
        },
        // De otro día: no aparece
        {
          memberId: null,
          startsAt: local('09:00', '2032-03-11'),
          endsAt: local('10:00', '2032-03-11'),
          reason: 'Mañana',
        },
      ],
      bookings: [],
    });
    const riego = {
      start: local('00:00'),
      end: local('10:00'),
      reason: 'Riego',
    };
    expect(grid.members[0].blocks).toEqual([riego]);
    expect(grid.members[1].blocks).toEqual([
      riego,
      { start: local('15:00'), end: local('17:00'), reason: null },
    ]);
    // Los bloqueos no estiran el rango
    expect(grid.range).toEqual({ start: local('09:00'), end: local('23:00') });
  });

  it('una reserva fuera del horario estira el rango', () => {
    const grid = gridDay({
      date,
      timezone: tz,
      window,
      members: courts,
      hours: [hours('c1', '10:00', '20:00')],
      blocks: [],
      bookings: [
        { memberId: 'c2', startsAt: local('08:30'), endsAt: local('09:30') },
        { memberId: 'c1', startsAt: local('20:00'), endsAt: local('21:15') },
      ],
    });
    expect(grid.range).toEqual({ start: local('08:30'), end: local('21:15') });
  });

  it('una reserva que pasa la medianoche estira el rango solo hasta el fin del día', () => {
    const grid = gridDay({
      date,
      timezone: tz,
      window,
      members: [courts[0]],
      hours: [hours('c1', '18:00', '23:00')],
      blocks: [],
      bookings: [
        {
          memberId: 'c1',
          startsAt: local('23:30'),
          endsAt: local('00:30', '2032-03-11'),
        },
      ],
    });
    expect(grid.range).toEqual({
      start: local('18:00'),
      end: local('00:00', '2032-03-11'),
    });
  });

  it('un horario que pasa la medianoche llega hasta su cierre', () => {
    const nextDay = '2032-03-11';
    const grid = gridDay({
      date,
      timezone: tz,
      // El día de la Agenda llega hasta la 01:00 (agendaRange)
      window: { start: local('00:00'), end: local('01:00', nextDay) },
      members: [courts[0]],
      hours: [hours('c1', '18:00', '01:00', ['23:30', '00:15'])],
      blocks: [
        {
          memberId: null,
          startsAt: local('00:30', nextDay),
          endsAt: local('03:00', nextDay),
          reason: null,
        },
      ],
      bookings: [
        {
          memberId: 'c1',
          startsAt: local('00:15', nextDay),
          endsAt: local('01:00', nextDay),
        },
      ],
    });
    expect(grid.members[0].spans).toEqual([
      { start: local('18:00'), end: local('23:30') },
      { start: local('00:15', nextDay), end: local('01:00', nextDay) },
    ]);
    // El bloqueo se recorta al final del día de la Agenda
    expect(grid.members[0].blocks).toEqual([
      {
        start: local('00:30', nextDay),
        end: local('01:00', nextDay),
        reason: null,
      },
    ]);
    expect(grid.range).toEqual({
      start: local('18:00'),
      end: local('01:00', nextDay),
    });
  });

  it('sin horario ni reservas no hay rango', () => {
    const grid = gridDay({
      date,
      timezone: tz,
      window,
      members: courts,
      hours: [],
      blocks: [
        {
          memberId: null,
          startsAt: local('00:00'),
          endsAt: local('23:59'),
          reason: null,
        },
      ],
      bookings: [],
    });
    expect(grid.range).toBeNull();
    expect(grid.members).toHaveLength(2);
  });

  it('respeta el cambio de hora: un día de horario de verano tiene sus horas locales', () => {
    // Chile vuelve al horario de invierno el primer domingo de abril de 2032
    const grid = gridDay({
      date: '2032-04-04',
      timezone: tz,
      window,
      members: [courts[0]],
      hours: [hours('c1', '09:00', '21:00')],
      blocks: [],
      bookings: [],
    });
    expect(grid.members[0].spans).toEqual([
      {
        start: local('09:00', '2032-04-04'),
        end: local('21:00', '2032-04-04'),
      },
    ]);
  });
});
