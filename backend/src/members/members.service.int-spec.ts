import { jest } from '@jest/globals'; // en modo ESM, jest no es global
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import { MembersService } from './members.service';

// Equipo del negocio contra PostgreSQL
const prisma = new PrismaClient();
const members = new MembersService(prisma as unknown as PrismaService);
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
  await prisma.booking.deleteMany({ where: { businessId: { in: ids } } });
  await prisma.customer.deleteMany({ where: { businessId: { in: ids } } });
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

  it('en canchas nadie cambia de bloque: una persona no se vuelve cancha', async () => {
    const court = await members.create(ownerUserId, { displayName: 'C1' });
    const person = await members.create(ownerUserId, {
      displayName: 'Persona',
      bookable: false,
    });
    await prisma.business.update({
      where: { id: businessId },
      data: { kind: 'COURTS' },
    });
    try {
      await expect(
        members.update(ownerUserId, person.id, { bookable: true }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        members.update(ownerUserId, court.id, { bookable: false }),
      ).rejects.toBeInstanceOf(BadRequestException);
      // Mandar el mismo valor, o no mandarlo, sí: el resto se edita igual
      expect(
        await members.update(ownerUserId, person.id, {
          displayName: 'Encargado',
          bookable: false,
        }),
      ).toMatchObject({ displayName: 'Encargado', bookable: false });
      expect(
        await members.update(ownerUserId, court.id, {
          displayName: 'Cancha A',
        }),
      ).toMatchObject({ displayName: 'Cancha A', bookable: true });
    } finally {
      await prisma.business.update({
        where: { id: businessId },
        data: { kind: 'OTHER' },
      });
    }
  });

  it('recepción no pasa a atender, ni con una invitación vigente como recepción', async () => {
    const rita = await members.create(ownerUserId, {
      displayName: 'Rita',
      bookable: false,
    });
    await prisma.member.update({
      where: { id: rita.id },
      data: { role: 'RECEPTION' },
    });
    await expect(
      members.update(ownerUserId, rita.id, { bookable: true }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const invited = await members.create(ownerUserId, {
      displayName: 'Invitada',
      bookable: false,
    });
    const invitation = await prisma.memberInvitation.create({
      data: {
        memberId: invited.id,
        email: `invitada-${run}@test.local`,
        tokenHash: `hash-invitada-${run}`,
        expiresAt: new Date(Date.now() + 86_400_000),
        role: 'RECEPTION',
      },
    });
    await expect(
      members.update(ownerUserId, invited.id, { bookable: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
    // Invitada como dueña (o con la de recepción anulada) sí puede atender
    await prisma.memberInvitation.update({
      where: { id: invitation.id },
      data: { role: 'OWNER' },
    });
    expect(
      (await members.update(ownerUserId, invited.id, { bookable: true }))
        .bookable,
    ).toBe(true);
  });

  describe('eliminar', () => {
    const deletableOf = async (id: string) =>
      (await members.list(ownerUserId)).find((m) => m.id === id)!.deletable;

    it('se lleva su horario, servicios, bloqueos e invitaciones anteriores', async () => {
      const { id } = await members.create(ownerUserId, {
        displayName: 'Por error',
        serviceIds: [corte],
      });
      await prisma.workingHours.create({
        data: { memberId: id, weekday: 1, opensAt: '09:00', closesAt: '18:00' },
      });
      const block = await prisma.timeBlock.create({
        data: {
          businessId,
          memberId: id,
          startsAt: new Date(),
          endsAt: new Date(Date.now() + 3_600_000),
        },
      });
      // Un bloqueo de todo el negocio no es suyo: se queda
      const businessBlock = await prisma.timeBlock.create({
        data: {
          businessId,
          startsAt: new Date(),
          endsAt: new Date(Date.now() + 3_600_000),
        },
      });
      // Una invitación vencida no cuenta como vigente
      await prisma.memberInvitation.create({
        data: {
          memberId: id,
          email: `vencida-${run}@test.local`,
          tokenHash: `hash-vencida-${run}`,
          expiresAt: new Date(Date.now() - 1000),
        },
      });
      expect(await deletableOf(id)).toBe(true);

      expect(await members.remove(ownerUserId, id)).toEqual({ id });
      expect(await prisma.member.count({ where: { id } })).toBe(0);
      expect(await prisma.timeBlock.count({ where: { id: block.id } })).toBe(0);
      expect(
        await prisma.timeBlock.count({ where: { id: businessBlock.id } }),
      ).toBe(1);
      expect(await prisma.workingHours.count({ where: { memberId: id } })).toBe(
        0,
      );
      expect(
        await prisma.memberService.count({ where: { memberId: id } }),
      ).toBe(0);
      expect(
        await prisma.memberInvitation.count({ where: { memberId: id } }),
      ).toBe(0);
      await prisma.timeBlock.delete({ where: { id: businessBlock.id } });
    });

    it('también uno inactivo o que no atiende', async () => {
      const person = await members.create(ownerUserId, {
        displayName: 'Persona por error',
        bookable: false,
      });
      await members.update(ownerUserId, person.id, { active: false });
      await members.remove(ownerUserId, person.id);
      expect(await prisma.member.count({ where: { id: person.id } })).toBe(0);
    });

    it('con cuenta, invitación vigente o reservas no: se desactiva', async () => {
      // Con cuenta: la dueña misma
      expect(await deletableOf(ownerMemberId)).toBe(false);
      await expect(
        members.remove(ownerUserId, ownerMemberId),
      ).rejects.toBeInstanceOf(ConflictException);

      const invited = await members.create(ownerUserId, {
        displayName: 'Con invitación',
      });
      await prisma.memberInvitation.create({
        data: {
          memberId: invited.id,
          email: `con-invitacion-${run}@test.local`,
          tokenHash: `hash-con-invitacion-${run}`,
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
      expect(await deletableOf(invited.id)).toBe(false);
      await expect(
        members.remove(ownerUserId, invited.id),
      ).rejects.toBeInstanceOf(ConflictException);

      // Con una reserva, aunque esté cancelada: es su historial
      const booked = await members.create(ownerUserId, {
        displayName: 'Con reservas',
      });
      const customer = await prisma.customer.create({
        data: { businessId, name: 'Cliente', phone: '+56911111111' },
      });
      await prisma.booking.create({
        data: {
          businessId,
          memberId: booked.id,
          customerId: customer.id,
          startsAt: new Date('2026-01-05T13:00:00Z'),
          endsAt: new Date('2026-01-05T13:30:00Z'),
          status: 'CANCELLED',
        },
      });
      expect(await deletableOf(booked.id)).toBe(false);
      await expect(
        members.remove(ownerUserId, booked.id),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(
        await prisma.member.count({
          where: { id: { in: [ownerMemberId, invited.id, booked.id] } },
        }),
      ).toBe(3);

      // Una reserva que entra entre la revisión y el borrado: la llave de la
      // reserva no deja borrarlo, responde lo mismo y no borra nada a medias
      await prisma.workingHours.create({
        data: {
          memberId: booked.id,
          weekday: 2,
          opensAt: '09:00',
          closesAt: '18:00',
        },
      });
      // La primera búsqueda es la membresía de la dueña; la segunda, el miembro
      const findFirst = prisma.member.findFirst.bind(prisma.member);
      const spy = jest
        .spyOn(prisma.member, 'findFirst')
        .mockImplementationOnce(findFirst as never)
        .mockResolvedValueOnce({
          userId: null,
          invitations: [],
          _count: { bookings: 0 },
        } as never);
      try {
        await expect(
          members.remove(ownerUserId, booked.id),
        ).rejects.toBeInstanceOf(ConflictException);
      } finally {
        spy.mockRestore();
      }
      expect(await prisma.member.count({ where: { id: booked.id } })).toBe(1);
      expect(
        await prisma.workingHours.count({ where: { memberId: booked.id } }),
      ).toBe(1);
    });

    it('uno de otro negocio o que no existe responde 404', async () => {
      const other = await prisma.member.create({
        data: {
          role: 'STAFF',
          displayName: 'Ajeno',
          businessId: otherBusinessId,
        },
      });
      await expect(
        members.remove(ownerUserId, other.id),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        members.remove(ownerUserId, 'no-existe'),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(await prisma.member.count({ where: { id: other.id } })).toBe(1);
    });
  });

  it('un profesional que no existe responde 404', async () => {
    await expect(
      members.update(ownerUserId, 'no-existe', { displayName: 'X' }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
