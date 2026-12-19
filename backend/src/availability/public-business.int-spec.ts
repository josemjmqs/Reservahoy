import { NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { DateTime } from 'luxon';
import type { PrismaService } from '../prisma/prisma.service';
import type { StorageService } from '../storage/storage.service';
import { AvailabilityService } from './availability.service';

// La página pública del negocio (GET /public/:slug) la puede ver cualquiera:
// solo debe mostrar lo necesario para reservar
const prisma = new PrismaClient();
const storage = {
  urlFor: (key: string | null) => (key ? `https://img.test/${key}` : null),
} as unknown as StorageService;
const availability = new AvailabilityService(
  prisma as unknown as PrismaService,
  storage,
);
const run = Date.now().toString(36);
const slug = `int-public-${run}`;

let businessId: string;
let userId: string;
let staffUserId: string | undefined;

beforeAll(async () => {
  businessId = (
    await prisma.business.create({
      data: {
        name: 'Barbería Pública',
        slug,
        phone: '+56 9 1234 5678',
        address: 'Av. Irarrázaval 742, Ñuñoa',
        instagram: 'barberia.publica',
        brandColor: '#0f766e',
        logoKey: `logos/${run}.png`,
      },
    })
  ).id;
  userId = (
    await prisma.user.create({
      data: {
        email: `public-${run}@test.local`,
        name: 'D',
        password: 'secreto',
      },
    })
  ).id;
  const corte = await prisma.service.create({
    data: {
      name: 'Corte',
      durationMin: 30,
      price: 10000,
      imageKey: `services/${run}.webp`,
      businessId,
    },
  });
  await prisma.service.create({
    data: { name: 'Antiguo', durationMin: 30, active: false, businessId },
  });
  await prisma.member.create({
    data: {
      role: 'OWNER',
      displayName: 'Dueña',
      userId,
      businessId,
      services: { create: { serviceId: corte.id } },
    },
  });
  await prisma.member.createMany({
    data: [
      { role: 'STAFF', displayName: 'Inactivo', active: false, businessId },
      { role: 'STAFF', displayName: 'Recepción', bookable: false, businessId },
    ],
  });
});

afterAll(async () => {
  await prisma.workingHours.deleteMany({ where: { member: { businessId } } });
  await prisma.timeBlock.deleteMany({ where: { businessId } });
  await prisma.memberService.deleteMany({ where: { member: { businessId } } });
  await prisma.member.deleteMany({ where: { businessId } });
  await prisma.service.deleteMany({ where: { businessId } });
  await prisma.user.deleteMany({
    where: { id: { in: [userId, staffUserId].filter((x) => x !== undefined) } },
  });
  await prisma.business.delete({ where: { id: businessId } });
  await prisma.$disconnect();
});

describe('AvailabilityService.getBusiness (página pública)', () => {
  it('muestra solo servicios activos, con la URL pública de la foto', async () => {
    const page = await availability.getBusiness(slug);
    expect(page.services.map((s) => s.name)).toEqual(['Corte']);
    expect(page.services[0].imageUrl).toBe(
      `https://img.test/services/${run}.webp`,
    );
    expect(page.services[0]).not.toHaveProperty('imageKey');
  });

  it('muestra el contacto del negocio, también su Instagram', async () => {
    expect(await availability.getBusiness(slug)).toMatchObject({
      phone: '+56 9 1234 5678',
      address: 'Av. Irarrázaval 742, Ñuñoa',
      instagram: 'barberia.publica',
    });
  });

  it('trae el rubro, para que la página elija sus textos', async () => {
    expect((await availability.getBusiness(slug)).kind).toBe('OTHER');
    await prisma.business.update({ where: { slug }, data: { kind: 'COURTS' } });
    try {
      expect((await availability.getBusiness(slug)).kind).toBe('COURTS');
    } finally {
      await prisma.business.update({
        where: { slug },
        data: { kind: 'OTHER' },
      });
    }
  });

  // El formulario dice hasta cuándo se puede cancelar (docs/plan-cancelacion.md)
  it('trae el plazo para cancelar con el enlace', async () => {
    expect((await availability.getBusiness(slug)).cancelNoticeMinutes).toBe(
      120,
    );
    await prisma.business.update({
      where: { slug },
      data: { cancelNoticeMinutes: null },
    });
    try {
      expect(
        (await availability.getBusiness(slug)).cancelNoticeMinutes,
      ).toBeNull();
    } finally {
      await prisma.business.update({
        where: { slug },
        data: { cancelNoticeMinutes: 120 },
      });
    }
  });

  it('en canchas y en peluquería no muestra la duración total que quedó de otro rubro', async () => {
    const extra = await prisma.service.create({
      data: {
        name: 'Permanente',
        durationMin: 60,
        totalMin: 120,
        totalMaxMin: 180,
        businessId,
      },
    });
    const totals = async () =>
      (await availability.getBusiness(slug)).services
        .filter((s) => s.id === extra.id)
        .map((s) => [s.durationMin, s.totalMin, s.totalMaxMin]);
    try {
      expect(await totals()).toEqual([[60, 120, 180]]);
      for (const kind of ['COURTS', 'HAIR'] as const) {
        await prisma.business.update({ where: { slug }, data: { kind } });
        expect(await totals()).toEqual([[60, null, null]]);
      }
    } finally {
      await prisma.business.update({
        where: { slug },
        data: { kind: 'OTHER' },
      });
      await prisma.service.delete({ where: { id: extra.id } });
    }
  });

  it('muestra los servicios en el orden que eligió el dueño', async () => {
    const extra = await prisma.service.create({
      data: { name: 'Barba', durationMin: 20, position: -1, businessId },
    });
    try {
      const { services } = await availability.getBusiness(slug);
      expect(services.map((s) => s.name)).toEqual(['Barba', 'Corte']);
    } finally {
      await prisma.service.delete({ where: { id: extra.id } });
    }
  });

  it('muestra el color de marca y la URL pública del logo, nunca su ruta', async () => {
    const page = await availability.getBusiness(slug);
    expect(page.brandColor).toBe('#0f766e');
    expect(page.logoUrl).toBe(`https://img.test/logos/${run}.png`);
    expect(page).not.toHaveProperty('logoKey');
  });

  it('muestra solo profesionales activos que atienden', async () => {
    const page = await availability.getBusiness(slug);
    expect(page.members.map((m) => m.displayName)).toEqual(['Dueña']);
  });

  it('en canchas no muestra la foto de un arriendo que quedó de otro rubro', async () => {
    const photo = async () =>
      (await availability.getBusiness(slug)).services.map((s) => s.imageUrl);
    expect(await photo()).toEqual([`https://img.test/services/${run}.webp`]);
    await prisma.business.update({ where: { slug }, data: { kind: 'COURTS' } });
    try {
      expect(await photo()).toEqual([null]);
    } finally {
      await prisma.business.update({
        where: { slug },
        data: { kind: 'OTHER' },
      });
    }
  });

  it('muestra la foto de quien atiende solo en canchas, con su URL pública y nunca su ruta', async () => {
    const owner = await prisma.member.findFirstOrThrow({
      where: { businessId, displayName: 'Dueña' },
    });
    await prisma.member.update({
      where: { id: owner.id },
      data: { imageKey: `members/${run}/cancha.webp` },
    });
    const photo = async () =>
      (await availability.getBusiness(slug)).members.map((m) => m.imageUrl);
    try {
      // Una que quedó de otro rubro no se muestra
      expect(await photo()).toEqual([null]);
      await prisma.business.update({
        where: { slug },
        data: { kind: 'COURTS' },
      });
      expect(await photo()).toEqual([
        `https://img.test/members/${run}/cancha.webp`,
      ]);
      expect(
        (await availability.getBusiness(slug)).members[0],
      ).not.toHaveProperty('imageKey');
    } finally {
      await prisma.business.update({
        where: { slug },
        data: { kind: 'OTHER' },
      });
      await prisma.member.update({
        where: { id: owner.id },
        data: { imageKey: null },
      });
    }
  });

  it('no expone datos internos del negocio, del equipo ni de las cuentas', async () => {
    const page = await availability.getBusiness(slug);
    expect(Object.keys(page).sort()).toEqual(
      [
        'acceptsBookings',
        'address',
        'brandColor',
        'cancelNoticeMinutes',
        'closedDays',
        'demo',
        'deposit',
        'instagram',
        'kind',
        'logoFullUrl',
        'logoUrl',
        'members',
        'name',
        'phone',
        'products',
        'publicStyle',
        'services',
        'slug',
        'timezone',
        'today',
        'todayHours',
      ].sort(),
    );
    // Sin horarios que pasen la medianoche, hoy es el día calendario del
    // negocio (overnight.int-spec.ts prueba la madrugada)
    expect(page.today).toBe(DateTime.now().setZone(page.timezone).toISODate());
    expect(Object.keys(page.members[0]).sort()).toEqual(
      ['displayName', 'id', 'imageUrl', 'services'].sort(),
    );
    // De un producto, lo que ve el cliente: sin la ruta del bucket ni el negocio
    const product = await prisma.product.create({
      data: {
        name: 'Filtro',
        price: 8990,
        imageKey: 'products/x.jpg',
        businessId,
      },
    });
    const withProduct = await availability.getBusiness(slug);
    expect(Object.keys(withProduct.products[0]).sort()).toEqual(
      [
        'category',
        'description',
        'id',
        'imageUrl',
        'name',
        'price',
        'subcategories',
      ].sort(),
    );
    await prisma.product.delete({ where: { id: product.id } });
    const text = JSON.stringify(page);
    expect(text).not.toContain(`public-${run}@test.local`);
    expect(text).not.toContain(userId);
    expect(text).not.toContain(businessId);
  });

  // Con invitaciones, un profesional puede tener su correo verificado antes que
  // el dueño: eso no basta para que el negocio reciba reservas
  it('un profesional con correo verificado no habilita las reservas', async () => {
    staffUserId = (
      await prisma.user.create({
        data: {
          email: `public-staff-${run}@test.local`,
          name: 'P',
          password: 'secreto',
          emailVerifiedAt: new Date(),
        },
      })
    ).id;
    await prisma.member.create({
      data: {
        role: 'STAFF',
        displayName: 'Profesional',
        userId: staffUserId,
        businessId,
      },
    });
    expect((await availability.getBusiness(slug)).acceptsBookings).toBe(false);
    expect(await availability.acceptsBookings({ id: businessId })).toBe(false);
  });

  it('indica si el negocio recibe reservas según la verificación del dueño', async () => {
    expect((await availability.getBusiness(slug)).acceptsBookings).toBe(false);
    await prisma.user.update({
      where: { id: userId },
      data: { emailVerifiedAt: new Date() },
    });
    expect((await availability.getBusiness(slug)).acceptsBookings).toBe(true);
  });

  it('un dueño desactivado no habilita las reservas', async () => {
    await prisma.member.updateMany({
      where: { businessId, userId },
      data: { active: false },
    });
    try {
      expect(await availability.acceptsBookings({ id: businessId })).toBe(
        false,
      );
    } finally {
      await prisma.member.updateMany({
        where: { businessId, userId },
        data: { active: true },
      });
    }
  });

  // "Hoy atiende de ... a ...": el miércoles 18 de noviembre de 2026, a las
  // 8:00 en Santiago (antes de abrir: el horario es de todo el día)
  describe('todayHours', () => {
    const tz = 'America/Santiago';
    const now = DateTime.fromISO('2026-11-18T08:00', { zone: tz });
    const at = (hhmm: string) =>
      DateTime.fromISO(`2026-11-18T${hhmm}`, { zone: tz }).toJSDate();
    let morning: string;
    let afternoon: string;

    beforeAll(async () => {
      [morning, afternoon] = await Promise.all(
        ['Mañana', 'Tarde'].map(
          async (displayName) =>
            (
              await prisma.member.create({
                data: { role: 'STAFF', displayName, businessId },
              })
            ).id,
        ),
      );
      // Miércoles = 3; la tarde también trabaja el jueves (no cuenta hoy)
      await prisma.workingHours.createMany({
        data: [
          {
            memberId: morning,
            weekday: 3,
            opensAt: '09:00',
            closesAt: '14:00',
          },
          {
            memberId: afternoon,
            weekday: 3,
            opensAt: '12:00',
            closesAt: '20:30',
            breakStartsAt: '15:00',
            breakEndsAt: '16:00',
          },
          {
            memberId: afternoon,
            weekday: 4,
            opensAt: '07:00',
            closesAt: '22:00',
          },
        ],
      });
    });

    afterEach(() => prisma.timeBlock.deleteMany({ where: { businessId } }));

    const hoursFor = (ids: string[]) =>
      availability.todayHours({ slug, timezone: tz }, ids, now);

    it('va de la primera apertura al último cierre de quienes atienden hoy', async () => {
      expect(await hoursFor([morning, afternoon])).toEqual({
        opensAt: '09:00',
        closesAt: '20:30',
      });
    });

    it('no cuenta a quien tiene un bloqueo que cubre todo su horario', async () => {
      await prisma.timeBlock.create({
        data: {
          businessId,
          memberId: morning,
          startsAt: at('00:00'),
          endsAt: at('23:59'),
        },
      });
      expect(await hoursFor([morning, afternoon])).toEqual({
        opensAt: '12:00',
        closesAt: '20:30',
      });
    });

    it('un bloqueo de parte del día no cambia el horario', async () => {
      await prisma.timeBlock.create({
        data: {
          businessId,
          memberId: null,
          startsAt: at('10:00'),
          endsAt: at('11:00'),
        },
      });
      expect(await hoursFor([morning, afternoon])).toEqual({
        opensAt: '09:00',
        closesAt: '20:30',
      });
    });

    it('con un bloqueo de todo el negocio, hoy no atiende', async () => {
      await prisma.timeBlock.create({
        data: {
          businessId,
          memberId: null,
          startsAt: at('00:00'),
          endsAt: at('23:59'),
        },
      });
      expect(await hoursFor([morning, afternoon])).toBeNull();
    });

    it('sin horario para hoy, o sin profesionales, es null', async () => {
      expect(await hoursFor([])).toBeNull();
      const other = (
        await prisma.member.create({
          data: { role: 'STAFF', displayName: 'Sin horario', businessId },
        })
      ).id;
      expect(await hoursFor([other])).toBeNull();
    });

    // La grilla de días marca como cerrados los días sin horario
    const closedFor = async (ids: string[]) =>
      (await availability.dailyHours({ slug, timezone: tz }, ids, 7, now))
        .filter((d) => !d.hours)
        .map((d) => d.date);

    it('dailyHours: cerrado los días en que nadie trabaja', async () => {
      const week = await availability.dailyHours(
        { slug, timezone: tz },
        [morning, afternoon],
        7,
        now,
      );
      expect(week.slice(0, 2)).toEqual([
        { date: '2026-11-18', hours: { opensAt: '09:00', closesAt: '20:30' } },
        { date: '2026-11-19', hours: { opensAt: '07:00', closesAt: '22:00' } },
      ]);
      expect(await closedFor([morning, afternoon])).toEqual([
        '2026-11-20',
        '2026-11-21',
        '2026-11-22',
        '2026-11-23',
        '2026-11-24',
      ]);
    });

    it('dailyHours: un bloqueo de todo el negocio que cubre el día lo cierra', async () => {
      await prisma.timeBlock.create({
        data: {
          businessId,
          memberId: null,
          startsAt: DateTime.fromISO('2026-11-19T00:00', {
            zone: tz,
          }).toJSDate(),
          endsAt: DateTime.fromISO('2026-11-20T00:00', { zone: tz }).toJSDate(),
        },
      });
      expect(await closedFor([morning, afternoon])).toEqual([
        '2026-11-19',
        '2026-11-20',
        '2026-11-21',
        '2026-11-22',
        '2026-11-23',
        '2026-11-24',
      ]);
    });

    it('dailyHours: sin profesionales, todos los días cerrados', async () => {
      expect(await closedFor([])).toHaveLength(7);
    });
  });

  it('un slug que no existe responde 404', async () => {
    await expect(availability.getBusiness(`no-${run}`)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
