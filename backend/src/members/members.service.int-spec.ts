import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { StorageService } from '../storage/storage.service';
import { noStorage } from '../storage/testing';
import { MembersService } from './members.service';

// Equipo del negocio contra PostgreSQL; R2 se reemplaza por un registro en
// memoria (las fotos de las canchas)
const prisma = new PrismaClient();
const bucket = new Map<string, string>(); // ruta -> content type
const storage = {
  enabled: true,
  urlFor: (key: string | null) => (key ? `https://img.test/${key}` : null),
  put: (key: string, _body: Buffer, contentType: string) => {
    bucket.set(key, contentType);
    return Promise.resolve();
  },
  remove: (key: string) => {
    bucket.delete(key);
    return Promise.resolve();
  },
} as unknown as StorageService;
const members = new MembersService(prisma as unknown as PrismaService, storage);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const run = Date.now().toString(36);

let businessId: string;
let otherBusinessId: string;
let ownerUserId: string;
let ownerMemberId: string;
let corte: string;
let barba: string;
let ajeno: string;

beforeAll(async () => {
  const [b1, b2] = await Promise.all(
    ['a', 'b'].map((x) =>
      prisma.business.create({
        data: { name: `Equipo ${x}`, slug: `int-members-${x}-${run}` },
      }),
    ),
  );
  businessId = b1.id;
  otherBusinessId = b2.id;
  ownerUserId = (
    await prisma.user.create({
      data: { email: `members-${run}@test.local`, name: 'D', password: 'x' },
    })
  ).id;
  ownerMemberId = (
    await prisma.member.create({
      data: {
        role: 'OWNER',
        displayName: 'Dueña',
        userId: ownerUserId,
        businessId,
      },
    })
  ).id;
  const service = (name: string, bId = businessId) =>
    prisma.service.create({ data: { name, durationMin: 30, businessId: bId } });
  [corte, barba, ajeno] = (
    await Promise.all([
      service('Corte'),
      service('Barba'),
      service('De otro', otherBusinessId),
    ])
  ).map((s) => s.id);
});

afterAll(async () => {
  const ids = [businessId, otherBusinessId];
  await prisma.workingHours.deleteMany({
    where: { member: { businessId: { in: ids } } },
  });
  await prisma.member.deleteMany({ where: { businessId: { in: ids } } });
  await prisma.service.deleteMany({ where: { businessId: { in: ids } } });
  await prisma.user.deleteMany({
    where: { email: { startsWith: `members-staff-${run}` } },
  });
  await prisma.user.delete({ where: { id: ownerUserId } });
  await prisma.business.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

const servicesOf = async (memberId: string) =>
  (await members.list(ownerUserId))
    .find((m) => m.id === memberId)!
    .services.map((s) => s.serviceId)
    .sort();

describe('MembersService', () => {
  it('crea un profesional como STAFF con los servicios que realiza', async () => {
    const { id } = await members.create(ownerUserId, {
      displayName: 'Beto',
      serviceIds: [corte, barba],
    });
    const created = (await members.list(ownerUserId)).find((m) => m.id === id)!;
    expect(created).toMatchObject({
      role: 'STAFF',
      active: true,
      bookable: true,
    });
    expect(await servicesOf(id)).toEqual([corte, barba].sort());
  });

  it('no acepta servicios de otro negocio ni inexistentes', async () => {
    await expect(
      members.create(ownerUserId, { displayName: 'X', serviceIds: [ajeno] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      members.create(ownerUserId, {
        displayName: 'X',
        serviceIds: ['no-existe'],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('al editar, los servicios se reemplazan (no se suman)', async () => {
    const { id } = await members.create(ownerUserId, {
      displayName: 'Caro',
      serviceIds: [corte, barba],
    });
    await members.update(ownerUserId, id, { serviceIds: [barba] });
    expect(await servicesOf(id)).toEqual([barba]);
  });

  it('editar solo el nombre no le quita los servicios', async () => {
    const { id } = await members.create(ownerUserId, {
      displayName: 'Dani',
      serviceIds: [corte],
    });
    await members.update(ownerUserId, id, { displayName: 'Daniela' });
    expect(await servicesOf(id)).toEqual([corte]);
  });

  it('un servicio inválido al editar no deja cambios a medias', async () => {
    const { id } = await members.create(ownerUserId, {
      displayName: 'Eli',
      serviceIds: [corte],
    });
    await expect(
      members.update(ownerUserId, id, {
        displayName: 'Otro',
        serviceIds: [ajeno],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const eli = (await members.list(ownerUserId)).find((m) => m.id === id)!;
    expect(eli.displayName).toBe('Eli');
    expect(await servicesOf(id)).toEqual([corte]);
  });

  it('se puede desactivar a un profesional, pero no a uno mismo', async () => {
    const { id } = await members.create(ownerUserId, { displayName: 'Fer' });
    expect(
      (await members.update(ownerUserId, id, { active: false })).active,
    ).toBe(false);
    await expect(
      members.update(ownerUserId, ownerMemberId, { active: false }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('desactivar a alguien con cuenta cierra sus sesiones, una sola vez', async () => {
    const user = await prisma.user.create({
      data: {
        email: `members-staff-${run}@test.local`,
        name: 'G',
        password: 'x',
      },
    });
    const { id } = await members.create(ownerUserId, { displayName: 'Gabi' });
    await prisma.member.update({ where: { id }, data: { userId: user.id } });
    const version = async () =>
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
        .sessionVersion;

    await members.update(ownerUserId, id, { active: false });
    expect(await version()).toBe(1);
    // desactivarlo otra vez o editarlo inactivo no vuelve a subirla
    await members.update(ownerUserId, id, { active: false });
    await members.update(ownerUserId, id, { displayName: 'Gabriela' });
    expect(await version()).toBe(1);
    // reactivarlo tampoco: vuelve a entrar con un login nuevo
    await members.update(ownerUserId, id, { active: true });
    expect(await version()).toBe(1);
  });

  it('desactivar a alguien sin cuenta anula su invitación y no revive al reactivarlo', async () => {
    const { id } = await members.create(ownerUserId, { displayName: 'Hugo' });
    await prisma.memberInvitation.create({
      data: {
        memberId: id,
        email: `hugo-${run}@test.local`,
        tokenHash: `hash-hugo-${run}`,
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    const accountOf = async () =>
      (await members.list(ownerUserId)).find((m) => m.id === id)!.account;
    expect(await accountOf()).toBe('invited');

    await members.update(ownerUserId, id, { active: false });
    const [inv] = await prisma.memberInvitation.findMany({
      where: { memberId: id },
    });
    expect(inv.revokedAt).not.toBeNull();
    await members.update(ownerUserId, id, { active: true });
    expect(await accountOf()).toBe('none');
  });

  it('crea uno que no atiende y lo cambia en los dos sentidos sin perder sus servicios', async () => {
    const created = await members.create(ownerUserId, {
      displayName: 'Encargado',
      serviceIds: [corte],
      bookable: false,
    });
    expect(created.bookable).toBe(false);
    const listed = (await members.list(ownerUserId)).find(
      (m) => m.id === created.id,
    )!;
    expect(listed.bookable).toBe(false);

    const update = (id: string, dto: object) =>
      members.update(ownerUserId, id, dto);
    expect((await update(created.id, { bookable: true })).bookable).toBe(true);
    // Sin mandarlo, queda como estaba
    expect(
      (await update(created.id, { displayName: 'Encargada' })).bookable,
    ).toBe(true);
    expect((await update(ownerMemberId, { bookable: false })).bookable).toBe(
      false,
    );
    expect(await servicesOf(created.id)).toEqual([corte]);
    await update(ownerMemberId, { bookable: true });
  });

  it('un dueño que deja de atender con "solo las mías" pasa a recibir todas', async () => {
    const scope = async (id: string) =>
      (
        await prisma.member.findUniqueOrThrow({
          where: { id },
          select: { newBookingsScope: true },
        })
      ).newBookingsScope;
    const staff = await members.create(ownerUserId, { displayName: 'Lu' });
    await prisma.member.updateMany({
      where: { id: { in: [ownerMemberId, staff.id] } },
      data: { newBookingsScope: 'OWN' },
    });
    try {
      await members.update(ownerUserId, ownerMemberId, { bookable: false });
      expect(await scope(ownerMemberId)).toBe('ALL');
      // Un profesional no puede recibir todas: queda como estaba
      await members.update(ownerUserId, staff.id, { bookable: false });
      expect(await scope(staff.id)).toBe('OWN');
      // "Ninguna" se respeta, y volver a atender no cambia nada
      await prisma.member.update({
        where: { id: ownerMemberId },
        data: { bookable: true, newBookingsScope: 'NONE' },
      });
      await members.update(ownerUserId, ownerMemberId, { bookable: false });
      expect(await scope(ownerMemberId)).toBe('NONE');
      await members.update(ownerUserId, ownerMemberId, { bookable: true });
      expect(await scope(ownerMemberId)).toBe('NONE');
    } finally {
      await prisma.member.update({
        where: { id: ownerMemberId },
        data: { bookable: true, newBookingsScope: 'OWN' },
      });
    }
  });

  it('sin mandar bookable, uno nuevo atiende (y sin servicios, si quien lo agrega atiende)', async () => {
    const { id, bookable } = await members.create(ownerUserId, {
      displayName: 'Cancha 1',
    });
    expect(bookable).toBe(true);
    expect(await servicesOf(id)).toEqual([]);
  });

  // Como un servicio nuevo queda en todos los que atienden
  // (ServicesService.create): el dueño de unas canchas no tiene que marcar los
  // arriendos en cada cancha que agrega
  it('agregado por un dueño que no atiende, uno que atiende trae los servicios activos', async () => {
    const inactive = await prisma.service.create({
      data: { name: 'Ya no', durationMin: 30, businessId, active: false },
    });
    await prisma.member.update({
      where: { id: ownerMemberId },
      data: { bookable: false },
    });
    try {
      const court = await members.create(ownerUserId, {
        displayName: 'Cancha 2',
      });
      expect(await servicesOf(court.id)).toEqual([corte, barba].sort());
      // Lo que se elige se respeta, y a quien no atiende no se le asigna nada
      const chosen = await members.create(ownerUserId, {
        displayName: 'Cancha 3',
        serviceIds: [corte],
      });
      expect(await servicesOf(chosen.id)).toEqual([corte]);
      const person = await members.create(ownerUserId, {
        displayName: 'Encargada',
        bookable: false,
      });
      expect(await servicesOf(person.id)).toEqual([]);
    } finally {
      await prisma.member.update({
        where: { id: ownerMemberId },
        data: { bookable: true },
      });
      await prisma.service.delete({ where: { id: inactive.id } });
    }
  });

  it('uno nuevo que atiende parte sin horario, salvo en canchas: copia el del primero que tiene', async () => {
    const hoursOf = async (memberId: string) =>
      (
        await prisma.workingHours.findMany({
          where: { memberId },
          orderBy: { weekday: 'asc' },
        })
      ).map(({ weekday, opensAt, closesAt, breakStartsAt, breakEndsAt }) => ({
        weekday,
        opensAt,
        closesAt,
        breakStartsAt,
        breakEndsAt,
      }));
    const week = [
      {
        weekday: 1,
        opensAt: '09:00',
        closesAt: '23:00',
        breakStartsAt: null,
        breakEndsAt: null,
      },
      {
        weekday: 6,
        opensAt: '10:00',
        closesAt: '01:00',
        breakStartsAt: '14:00',
        breakEndsAt: '15:00',
      },
    ];
    // La dueña atiende y es la primera de Equipo: su horario es el que se copia
    await prisma.workingHours.createMany({
      data: week.map((d) => ({ ...d, memberId: ownerMemberId })),
    });
    try {
      // Fuera de canchas, cerrado hasta que se le ponga
      const staff = await members.create(ownerUserId, { displayName: 'Nueva' });
      expect(await hoursOf(staff.id)).toEqual([]);

      await prisma.business.update({
        where: { id: businessId },
        data: { kind: 'COURTS' },
      });
      const court = await members.create(ownerUserId, {
        displayName: 'Cancha nueva',
      });
      expect(await hoursOf(court.id)).toEqual(week);
      // Quien no atiende no tiene horario
      const person = await members.create(ownerUserId, {
        displayName: 'Recepción',
        bookable: false,
      });
      expect(await hoursOf(person.id)).toEqual([]);
      // Una inactiva o que no atiende no se copia: sin nadie más con horario,
      // la nueva parte cerrada
      await prisma.member.update({
        where: { id: ownerMemberId },
        data: { bookable: false },
      });
      await prisma.member.update({
        where: { id: court.id },
        data: { active: false },
      });
      const closed = await members.create(ownerUserId, {
        displayName: 'Cancha cerrada',
      });
      expect(await hoursOf(closed.id)).toEqual([]);
    } finally {
      await prisma.business.update({
        where: { id: businessId },
        data: { kind: 'OTHER' },
      });
      await prisma.member.update({
        where: { id: ownerMemberId },
        data: { bookable: true },
      });
      await prisma.workingHours.deleteMany({
        where: { member: { businessId } },
      });
    }
  });

  it('un profesional que no existe responde 404', async () => {
    await expect(
      members.update(ownerUserId, 'no-existe', { displayName: 'X' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('en canchas nadie pasa de un bloque al otro', () => {
  let courtId: string;
  let personId: string;
  const asKind = (kind: 'COURTS' | 'OTHER') =>
    prisma.business.update({ where: { id: businessId }, data: { kind } });

  beforeAll(async () => {
    courtId = (await members.create(ownerUserId, { displayName: 'Cancha 9' }))
      .id;
    personId = (
      await members.create(ownerUserId, {
        displayName: 'Encargado',
        bookable: false,
      })
    ).id;
    await asKind('COURTS');
  });

  afterAll(async () => {
    await asKind('OTHER');
    await prisma.member.updateMany({
      where: { id: { in: [courtId, personId] } },
      data: { active: false },
    });
  });

  it('cambiar bookable responde 400 y no deja cambios a medias', async () => {
    for (const [id, bookable] of [
      [courtId, false],
      [personId, true],
      [ownerMemberId, false],
    ] as const) {
      await expect(
        members.update(ownerUserId, id, { displayName: 'Otro', bookable }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
    const after = await prisma.member.findMany({
      where: { id: { in: [courtId, personId] } },
      select: { displayName: true, bookable: true },
      orderBy: { displayName: 'asc' },
    });
    expect(after).toEqual([
      { displayName: 'Cancha 9', bookable: true },
      { displayName: 'Encargado', bookable: false },
    ]);
  });

  it('mandar el valor que ya tiene se acepta, y fuera de canchas sí se cambia', async () => {
    const res = await members.update(ownerUserId, courtId, {
      displayName: 'Cancha 10',
      bookable: true,
    });
    expect(res).toMatchObject({ displayName: 'Cancha 10', bookable: true });

    await asKind('OTHER');
    try {
      const moved = await members.update(ownerUserId, personId, {
        bookable: true,
      });
      expect(moved.bookable).toBe(true);
      await members.update(ownerUserId, personId, { bookable: false });
    } finally {
      await asKind('COURTS');
    }
  });
});

describe('foto de quien atiende', () => {
  let courtId: string;
  let personId: string;
  const asCourts = (kind: 'COURTS' | 'OTHER') =>
    prisma.business.update({ where: { id: businessId }, data: { kind } });

  beforeAll(async () => {
    courtId = (await members.create(ownerUserId, { displayName: 'Cancha 1' }))
      .id;
    personId = (
      await members.create(ownerUserId, {
        displayName: 'Encargada',
        bookable: false,
      })
    ).id;
    await asCourts('COURTS');
  });

  afterAll(() => asCourts('OTHER'));

  it('guarda la foto con el tipo detectado por su contenido y el panel recibe la URL', async () => {
    const res = await members.setImage(ownerUserId, courtId, { buffer: JPG });
    expect(res.imageUrl).toMatch(
      new RegExp(
        `^https://img\\.test/members/${businessId}/${courtId}/[0-9a-f]{16}\\.jpg$`,
      ),
    );
    expect([...bucket.values()]).toEqual(['image/jpeg']);
    const listed = (await members.list(ownerUserId)).find(
      (m) => m.id === courtId,
    );
    expect(listed?.imageUrl).toBe(res.imageUrl);
    expect(listed).not.toHaveProperty('imageKey');
  });

  it('al reemplazarla borra la anterior del bucket', async () => {
    const before = [...bucket.keys()];
    const res = await members.setImage(ownerUserId, courtId, { buffer: PNG });
    expect(res.imageUrl).toMatch(/\.png$/);
    expect(bucket.size).toBe(1);
    expect(bucket.has(before[0])).toBe(false);
  });

  it('rechaza lo que no es JPG, PNG ni WebP, y la falta de foto', async () => {
    await expect(
      members.setImage(ownerUserId, courtId, { buffer: Buffer.from('<svg/>') }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(members.setImage(ownerUserId, courtId)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('nunca a una persona con acceso que no atiende', async () => {
    await expect(
      members.setImage(ownerUserId, personId, { buffer: JPG }),
    ).rejects.toThrow(
      new BadRequestException('Solo se puede poner foto a quien atiende'),
    );
    expect(bucket.size).toBe(1);
  });

  it('también la de un profesional en los demás rubros (la persona que atiende)', async () => {
    const staffId = (
      await members.create(ownerUserId, { displayName: 'Profesional' })
    ).id;
    for (const kind of ['HAIR', 'OTHER'] as const) {
      await prisma.business.update({
        where: { id: businessId },
        data: { kind },
      });
      try {
        const res = await members.setImage(ownerUserId, staffId, {
          buffer: JPG,
        });
        expect(res.imageUrl).toMatch(
          new RegExp(`^https://img\\.test/members/${businessId}/${staffId}/`),
        );
      } finally {
        await asCourts('COURTS');
      }
    }
    // la segunda subida borró la primera; quitarla la borra del bucket
    expect(bucket.size).toBe(2);
    await members.removeImage(ownerUserId, staffId);
    expect(bucket.size).toBe(1);
  });

  it('uno de otro negocio o que no existe responde 404', async () => {
    const foreign = await prisma.member.create({
      data: {
        role: 'STAFF',
        displayName: 'Ajena',
        businessId: otherBusinessId,
      },
    });
    for (const id of [foreign.id, 'no-existe']) {
      await expect(
        members.setImage(ownerUserId, id, { buffer: JPG }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(members.removeImage(ownerUserId, id)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    }
  });

  it('sin R2 la subida responde 503', async () => {
    const offline = new MembersService(
      prisma as unknown as PrismaService,
      noStorage,
    );
    await expect(
      offline.setImage(ownerUserId, courtId, { buffer: JPG }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('quitarla la borra del bucket, también después de cambiar de rubro', async () => {
    await asCourts('OTHER');
    try {
      const res = await members.removeImage(ownerUserId, courtId);
      expect(res.imageUrl).toBeNull();
      expect(bucket.size).toBe(0);
      const listed = (await members.list(ownerUserId)).find(
        (m) => m.id === courtId,
      );
      expect(listed?.imageUrl).toBeNull();
    } finally {
      await asCourts('COURTS');
    }
  });
});
