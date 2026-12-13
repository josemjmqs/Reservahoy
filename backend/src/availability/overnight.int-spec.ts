import { BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { DateTime } from 'luxon';
import { AgendaService } from '../agenda/agenda.service';
import { BookingsService } from '../bookings/bookings.service';
import { deleteBusiness } from '../business/business-deletion';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import type { StorageService } from '../storage/storage.service';
import { TimeBlocksService } from '../time-blocks/time-blocks.service';
import { WorkingHoursService } from '../working-hours/working-hours.service';
import { AvailabilityService } from './availability.service';

// Horario pasada la medianoche contra PostgreSQL (docs/plan-medianoche.md):
// una cancha que el lunes atiende de 20:00 a 01:00 y el martes de 10:00 a
// 14:00. La hora de las 00:00 del martes es de la jornada del lunes: se ofrece
// y se reserva en el lunes, y la Agenda del lunes la muestra
const prisma = new PrismaClient();
const db = prisma as unknown as PrismaService;
const notifications = {
  bookingConfirmed: () => Promise.resolve(),
  newBookingForStaff: () => Promise.resolve(),
} as unknown as NotificationsService;
const storage = { urlFor: () => null } as unknown as StorageService;
const availability = new AvailabilityService(db, storage);
const bookings = new BookingsService(db, availability, notifications);
const agenda = new AgendaService(db, notifications);
const workingHours = new WorkingHoursService(db);
const timeBlocks = new TimeBlocksService(db);

const run = Date.now().toString(36);
const tz = 'America/Santiago';
const slug = `int-night-${run}`;
// Un lunes de la semana subsiguiente: siempre en el futuro
const monday = DateTime.now().setZone(tz).plus({ weeks: 2 }).startOf('week');
const mondayDate = monday.toISODate()!;
const tuesdayDate = monday.plus({ days: 1 }).toISODate()!;
const at = (date: string, time: string) =>
  DateTime.fromISO(`${date}T${time}`, { zone: tz }).toUTC().toISO()!;

let businessId: string;
let userId: string;
let memberId: string;
let arriendo: string; // 60 min
let n = 0;
const customer = () => ({
  name: 'Cliente',
  email: `c${n++}-${run}@test.local`,
});

beforeAll(async () => {
  businessId = (
    await prisma.business.create({
      data: { name: 'Noche', slug, kind: 'COURTS' },
    })
  ).id;
  userId = (
    await prisma.user.create({
      data: {
        email: `night-${run}@test.local`,
        name: 'Dueño',
        password: 'x',
        emailVerifiedAt: new Date(),
      },
    })
  ).id;
  arriendo = (
    await prisma.service.create({
      data: { name: 'Arriendo', durationMin: 60, businessId },
    })
  ).id;
  await prisma.member.create({
    data: {
      role: 'OWNER',
      displayName: 'Dueño',
      bookable: false,
      businessId,
      userId,
    },
  });
  memberId = (
    await prisma.member.create({
      data: {
        role: 'STAFF',
        displayName: 'Cancha 1',
        businessId,
        services: { create: [{ serviceId: arriendo }] },
        hours: {
          create: [
            { weekday: 1, opensAt: '20:00', closesAt: '01:00' },
            { weekday: 2, opensAt: '10:00', closesAt: '14:00' },
          ],
        },
      },
    })
  ).id;
});

afterAll(async () => {
  await deleteBusiness(prisma, businessId);
  await prisma.$disconnect();
});

describe('horario pasada la medianoche', () => {
  it('el lunes ofrece la hora de las 00:00 del martes', async () => {
    const { slots } = await availability.getSlots(slug, [arriendo], mondayDate);
    expect(slots).toEqual([
      at(mondayDate, '20:00'),
      at(mondayDate, '21:00'),
      at(mondayDate, '22:00'),
      at(mondayDate, '23:00'),
      at(tuesdayDate, '00:00'),
    ]);
  });

  it('el martes empieza con su propio horario', async () => {
    const { slots } = await availability.getSlots(
      slug,
      [arriendo],
      tuesdayDate,
    );
    expect(slots[0]).toBe(at(tuesdayDate, '10:00'));
    expect(slots).not.toContain(at(tuesdayDate, '00:00'));
  });

  it('la página pública dice que hoy atiende de 20:00 a 01:00', async () => {
    const week = await availability.dailyHours(
      { slug, timezone: tz },
      [memberId],
      2,
      monday.set({ hour: 12 }),
    );
    expect(week).toEqual([
      { date: mondayDate, hours: { opensAt: '20:00', closesAt: '01:00' } },
      { date: tuesdayDate, hours: { opensAt: '10:00', closesAt: '14:00' } },
    ]);
  });

  // "Hoy" en la página pública, como en la Agenda: a las 00:30 del martes
  // sigue la jornada del lunes; desde la 01:00 ya es el martes
  it('de madrugada, hoy sigue siendo el lunes hasta el cierre', async () => {
    const at0030 = await availability.dailyHours(
      { slug, timezone: tz },
      [memberId],
      2,
      DateTime.fromISO(`${tuesdayDate}T00:30`, { zone: tz }),
    );
    expect(at0030).toEqual([
      { date: mondayDate, hours: { opensAt: '20:00', closesAt: '01:00' } },
      { date: tuesdayDate, hours: { opensAt: '10:00', closesAt: '14:00' } },
    ]);
    const [at0100] = await availability.dailyHours(
      { slug, timezone: tz },
      [memberId],
      1,
      DateTime.fromISO(`${tuesdayDate}T01:00`, { zone: tz }),
    );
    expect(at0100.date).toBe(tuesdayDate);
  });

  it('reserva la hora de madrugada y deja de ofrecerla', async () => {
    const r = await bookings.create(slug, {
      serviceIds: [arriendo],
      startsAt: at(tuesdayDate, '00:00'),
      ...customer(),
    });
    expect(r.startsAt.toISOString()).toBe(at(tuesdayDate, '00:00'));

    const { slots } = await availability.getSlots(slug, [arriendo], mondayDate);
    expect(slots).not.toContain(at(tuesdayDate, '00:00'));
  });

  it('no deja reservar después del cierre de madrugada', async () => {
    await expect(
      bookings.create(slug, {
        serviceIds: [arriendo],
        startsAt: at(tuesdayDate, '01:00'),
        ...customer(),
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('la Agenda del lunes llega hasta la 01:00 del martes', async () => {
    const monday = await agenda.list(userId, mondayDate, mondayDate);
    expect(monday.map((b) => b.startsAt.toISOString())).toEqual([
      at(tuesdayDate, '00:00'),
    ]);
    const tuesday = await agenda.list(userId, tuesdayDate, tuesdayDate);
    expect(tuesday).toEqual([]);

    const grid = await agenda.grid(userId, mondayDate);
    expect(grid.range).toEqual({
      start: new Date(at(mondayDate, '20:00')),
      end: new Date(at(tuesdayDate, '01:00')),
    });
    expect(grid.bookings).toHaveLength(1);
    expect(grid.members[0].spans).toEqual([
      {
        start: new Date(at(mondayDate, '20:00')),
        end: new Date(at(tuesdayDate, '01:00')),
      },
    ]);
  });

  it('el martes de la Agenda empieza a la 01:00 (el panel lo usa para "Hoy")', async () => {
    const { dayStarts } = await agenda.dayStarts(userId);
    expect(dayStarts).toEqual([
      '00:00', // domingo
      '00:00', // lunes
      '01:00', // martes: el lunes cierra a la 01:00
      '00:00',
      '00:00',
      '00:00',
      '00:00',
    ]);
  });

  it('un bloqueo de toda la jornada cierra el lunes', async () => {
    const block = await prisma.timeBlock.create({
      data: {
        businessId,
        startsAt: new Date(at(mondayDate, '00:00')),
        endsAt: new Date(at(tuesdayDate, '01:00')),
      },
    });
    const [day] = await availability.dailyHours(
      { slug, timezone: tz },
      [memberId],
      1,
      monday.set({ hour: 12 }),
    );
    expect(day.hours).toBeNull();
    await prisma.timeBlock.delete({ where: { id: block.id } });
  });

  it('bloquear todo el lunes cubre su madrugada, hasta la 01:00 del martes', async () => {
    const block = await timeBlocks.create(userId, {
      startDate: mondayDate,
      endDate: mondayDate,
      allDay: true,
    });
    expect(block).toMatchObject({
      startsAt: new Date(at(mondayDate, '00:00')),
      endsAt: new Date(at(tuesdayDate, '01:00')),
      allDay: true,
      // La reserva de las 00:00 del martes es de la jornada del lunes
      conflicts: 1,
    });
    const { blocks } = await timeBlocks.list(userId);
    expect(blocks.find((b) => b.id === block.id)?.allDay).toBe(true);

    // Ni la noche ni la madrugada se ofrecen, y el lunes queda cerrado
    await prisma.booking.updateMany({
      where: { businessId },
      data: { status: 'CANCELLED' },
    });
    const { slots } = await availability.getSlots(slug, [arriendo], mondayDate);
    expect(slots).toEqual([]);
    const [day] = await availability.dailyHours(
      { slug, timezone: tz },
      [memberId],
      1,
      monday.set({ hour: 12 }),
    );
    expect(day.hours).toBeNull();

    // El martes sigue con su propio horario
    const tuesday = await availability.getSlots(slug, [arriendo], tuesdayDate);
    expect(tuesday.slots[0]).toBe(at(tuesdayDate, '10:00'));
    await prisma.timeBlock.delete({ where: { id: block.id } });
  });
});

describe('guardar un horario pasada la medianoche', () => {
  const days = (monday: string, tuesdayOpens: string) => ({
    memberId,
    days: [
      { weekday: 1, opensAt: '20:00', closesAt: monday },
      { weekday: 2, opensAt: tuesdayOpens, closesAt: '14:00' },
    ],
  });

  it('acepta un cierre de madrugada', async () => {
    const saved = await workingHours.replace(userId, days('02:00', '10:00'));
    expect(saved.map((h) => [h.opensAt, h.closesAt])).toEqual([
      ['20:00', '02:00'],
      ['10:00', '14:00'],
    ]);
  });

  it('rechaza cerrar después de las 06:00 del día siguiente', async () => {
    await expect(
      workingHours.replace(userId, days('07:00', '10:00')),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rechaza cerrar después de que abre el día siguiente', async () => {
    await expect(
      workingHours.replace(userId, days('05:00', '04:00')),
    ).rejects.toThrow('El lunes cierra a las 05:00 del día siguiente');
  });
});
