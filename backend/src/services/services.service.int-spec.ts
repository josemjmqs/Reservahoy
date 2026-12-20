import { PrismaClient } from '@prisma/client';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import type { StorageService } from '../storage/storage.service';
import { ServicesService } from './services.service';

// Servicio de Nest real contra PostgreSQL; R2 se reemplaza por un registro en memoria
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
const service = new ServicesService(
  prisma as unknown as PrismaService,
  storage,
);

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const run = Date.now().toString(36);

let businessId: string;
let userId: string;
let otherUserId: string;
let otherBusinessId: string;

beforeAll(async () => {
  businessId = (
    await prisma.business.create({
      data: { name: 'Servicios', slug: `int-services-${run}` },
    })
  ).id;
  userId = (
    await prisma.user.create({
      data: {
        email: `services-${run}@test.local`,
        name: 'Dueña',
        password: 'x',
      },
    })
  ).id;
  await prisma.member.create({
    data: { role: 'OWNER', displayName: 'Dueña', userId, businessId },
  });
  otherBusinessId = (
    await prisma.business.create({
      data: { name: 'Otro', slug: `int-services-other-${run}` },
    })
  ).id;
  otherUserId = (
    await prisma.user.create({
      data: {
        email: `services-other-${run}@test.local`,
        name: 'Otro',
        password: 'x',
      },
    })
  ).id;
  await prisma.member.create({
    data: {
      role: 'OWNER',
      displayName: 'Otro',
      userId: otherUserId,
      businessId: otherBusinessId,
    },
  });
});

afterAll(async () => {
  const ids = [businessId, otherBusinessId];
  await prisma.service.deleteMany({ where: { businessId: { in: ids } } }); // borra MemberService en cascada
  await prisma.member.deleteMany({ where: { businessId: { in: ids } } });
  await prisma.user.deleteMany({
    where: { id: { in: [userId, otherUserId] } },
  });
  await prisma.business.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

describe('a quién queda asignado un servicio nuevo', () => {
  const assigned = async (serviceId: string) =>
    (
      await prisma.memberService.findMany({
        where: { serviceId },
        select: { memberId: true },
      })
    )
      .map((m) => m.memberId)
      .sort();

  it('a quien lo crea, si atiende; si no, a todos los que atienden y están activos', async () => {
    const owner = await prisma.member.findFirstOrThrow({
      where: { userId, businessId },
    });
    const court = (bookable: boolean, active: boolean, n: string) =>
      prisma.member.create({
        data: { role: 'STAFF', displayName: n, bookable, active, businessId },
      });
    const [c1, c2] = await Promise.all([
      court(true, true, 'Cancha 1'),
      court(true, true, 'Cancha 2'),
      court(true, false, 'Cancha cerrada'),
      court(false, true, 'Encargado'),
    ]);
    // De otro negocio: no se le asigna
    await prisma.member.create({
      data: {
        role: 'STAFF',
        displayName: 'Ajena',
        businessId: otherBusinessId,
      },
    });

    const mine = await service.create(userId, {
      name: 'Corte',
      durationMin: 30,
    });
    expect(await assigned(mine.id)).toEqual([owner.id]);

    await prisma.member.update({
      where: { id: owner.id },
      data: { bookable: false },
    });
    try {
      const rental = await service.create(userId, {
        name: 'Futbolito 1 hora',
        durationMin: 60,
      });
      expect(await assigned(rental.id)).toEqual([c1.id, c2.id].sort());
    } finally {
      await prisma.member.update({
        where: { id: owner.id },
        data: { bookable: true },
      });
      await prisma.member.deleteMany({
        where: {
          businessId: { in: [businessId, otherBusinessId] },
          role: 'STAFF',
        },
      });
    }
  });
});

describe('descripción de servicios', () => {
  it('guarda la descripción sin espacios sobrantes y respeta los saltos de línea', async () => {
    const s = await service.create(userId, {
      name: 'Tinte',
      durationMin: 90,
      description: '  Incluye lavado.\nTraer foto de referencia.  ',
    });
    expect(s.description).toBe('Incluye lavado.\nTraer foto de referencia.');
  });

  it('una descripción vacía o solo con espacios se guarda como null', async () => {
    const s = await service.create(userId, {
      name: 'Corte',
      durationMin: 30,
      description: '   ',
    });
    expect(s.description).toBeNull();
  });

  it('al editar sin enviar la descripción no se pierde', async () => {
    const s = await service.create(userId, {
      name: 'Peinado',
      durationMin: 30,
      description: 'Con secado',
    });
    const updated = await service.update(userId, s.id, { price: 12000 });
    expect(updated.description).toBe('Con secado');
  });

  it('al editar con descripción vacía se borra', async () => {
    const s = await service.create(userId, {
      name: 'Barba',
      durationMin: 20,
      description: 'Con toalla caliente',
    });
    const updated = await service.update(userId, s.id, { description: '' });
    expect(updated.description).toBeNull();
  });
});

describe('duración total de servicios', () => {
  it('rechaza crear un servicio con duración total menor que la atención', async () => {
    await expect(
      service.create(userId, {
        name: 'Alisado',
        durationMin: 60,
        totalMin: 45,
      }),
    ).rejects.toThrow(
      new BadRequestException(
        'La duración total no puede ser menor que el tiempo de atención',
      ),
    );
  });

  it('acepta una duración total igual o mayor que la atención', async () => {
    const igual = await service.create(userId, {
      name: 'Manicure',
      durationMin: 40,
      totalMin: 40,
    });
    const mayor = await service.create(userId, {
      name: 'Permanente',
      durationMin: 60,
      totalMin: 180,
    });
    expect([igual.totalMin, mayor.totalMin]).toEqual([40, 180]);
  });

  it('al editar solo uno de los dos, lo compara con el valor guardado', async () => {
    const s = await service.create(userId, {
      name: 'Color',
      durationMin: 30,
      totalMin: 90,
    });
    // subir la atención por sobre el total guardado
    await expect(
      service.update(userId, s.id, { durationMin: 120 }),
    ).rejects.toThrow(BadRequestException);
    // bajar el total por debajo de la atención guardada
    await expect(
      service.update(userId, s.id, { totalMin: 20 }),
    ).rejects.toThrow(BadRequestException);
    // quitar el total siempre se puede
    const updated = await service.update(userId, s.id, { totalMin: null });
    expect(updated.totalMin).toBeNull();
  });

  it('activar un servicio no revisa las duraciones guardadas', async () => {
    // dato antiguo, anterior a esta regla: total menor que la atención
    const s = await prisma.service.create({
      data: {
        name: 'Antiguo',
        durationMin: 60,
        totalMin: 30,
        active: false,
        businessId,
      },
    });
    const updated = await service.update(userId, s.id, { active: true });
    expect(updated.active).toBe(true);
  });
});

describe('duración total como rango', () => {
  it('guarda un rango con mínimo y máximo', async () => {
    const s = await service.create(userId, {
      name: 'Reparación',
      durationMin: 15,
      totalMin: 2880,
      totalMaxMin: 4320,
    });
    expect([s.totalMin, s.totalMaxMin]).toEqual([2880, 4320]);
  });

  it('rechaza un máximo sin mínimo, igual o menor que el mínimo', async () => {
    await expect(
      service.create(userId, {
        name: 'Sin mínimo',
        durationMin: 15,
        totalMaxMin: 60,
      }),
    ).rejects.toThrow(
      new BadRequestException(
        'Para usar un rango, indica también la duración total mínima',
      ),
    );
    for (const totalMaxMin of [120, 90]) {
      await expect(
        service.create(userId, {
          name: 'Al revés',
          durationMin: 15,
          totalMin: 120,
          totalMaxMin,
        }),
      ).rejects.toThrow(
        new BadRequestException(
          'El máximo de la duración total debe ser mayor que el mínimo',
        ),
      );
    }
  });

  it('al editar compara con lo guardado y quitar el total quita el máximo', async () => {
    const s = await service.create(userId, {
      name: 'Arreglo',
      durationMin: 15,
      totalMin: 60,
      totalMaxMin: 120,
    });
    // subir el mínimo por sobre el máximo guardado
    await expect(
      service.update(userId, s.id, { totalMin: 180 }),
    ).rejects.toThrow(BadRequestException);
    // cambiar solo el máximo
    const longer = await service.update(userId, s.id, { totalMaxMin: 240 });
    expect([longer.totalMin, longer.totalMaxMin]).toEqual([60, 240]);
    // dejarlo como un solo valor
    const single = await service.update(userId, s.id, { totalMaxMin: null });
    expect([single.totalMin, single.totalMaxMin]).toEqual([60, null]);
    // quitar la duración total con rango quita también el máximo
    await service.update(userId, s.id, { totalMaxMin: 120 });
    const none = await service.update(userId, s.id, { totalMin: null });
    expect([none.totalMin, none.totalMaxMin]).toEqual([null, null]);
  });
});

describe('duración total en canchas', () => {
  // Canchas tiene una sola duración (kindFeatures.totalDuration)
  beforeAll(async () => {
    await prisma.business.update({
      where: { id: businessId },
      data: { kind: 'COURTS' },
    });
  });

  afterAll(async () => {
    await prisma.business.update({
      where: { id: businessId },
      data: { kind: 'OTHER' },
    });
  });

  const ONE_DURATION = new BadRequestException(
    'En este rubro hay una sola duración',
  );

  it('rechaza crear un arriendo con duración total o rango', async () => {
    for (const total of [
      { totalMin: 90 },
      { totalMin: 90, totalMaxMin: 120 },
    ]) {
      await expect(
        service.create(userId, {
          name: 'Futbolito',
          durationMin: 60,
          ...total,
        }),
      ).rejects.toThrow(ONE_DURATION);
    }
    const s = await service.create(userId, {
      name: 'Futbolito',
      durationMin: 60,
    });
    expect([s.durationMin, s.totalMin, s.totalMaxMin]).toEqual([
      60,
      null,
      null,
    ]);
  });

  it('al editar no se pone, pero la que quedó de otro rubro se quita', async () => {
    const s = await prisma.service.create({
      data: {
        name: 'Pádel',
        durationMin: 60,
        totalMin: 90,
        totalMaxMin: 120,
        businessId,
      },
    });
    await expect(
      service.update(userId, s.id, { totalMin: 120 }),
    ).rejects.toThrow(ONE_DURATION);
    await expect(
      service.update(userId, s.id, { totalMaxMin: 150 }),
    ).rejects.toThrow(ONE_DURATION);
    // cambiar solo la duración no la revisa contra el rubro
    const longer = await service.update(userId, s.id, { durationMin: 90 });
    expect(longer.durationMin).toBe(90);
    const none = await service.update(userId, s.id, { totalMin: null });
    expect([none.totalMin, none.totalMaxMin]).toEqual([null, null]);
  });
});

describe('duración total en barbería y peluquería', () => {
  // Solo el tiempo de atención (kindFeatures.totalDuration)
  beforeAll(async () => {
    await prisma.business.update({
      where: { id: businessId },
      data: { kind: 'HAIR' },
    });
  });

  afterAll(async () => {
    await prisma.business.update({
      where: { id: businessId },
      data: { kind: 'OTHER' },
    });
  });

  it('rechaza la duración total al crear y al editar, y deja quitar la que quedó', async () => {
    await expect(
      service.create(userId, { name: 'Corte', durationMin: 30, totalMin: 60 }),
    ).rejects.toThrow(
      new BadRequestException('En este rubro hay una sola duración'),
    );
    const s = await prisma.service.create({
      data: { name: 'Tintura', durationMin: 60, totalMin: 120, businessId },
    });
    await expect(
      service.update(userId, s.id, { totalMin: 150 }),
    ).rejects.toThrow(BadRequestException);
    const none = await service.update(userId, s.id, { totalMin: null });
    expect([none.durationMin, none.totalMin]).toEqual([60, null]);
  });
});

describe('foto de servicios', () => {
  let serviceId: string;

  beforeAll(async () => {
    serviceId = (
      await service.create(userId, { name: 'Con foto', durationMin: 30 })
    ).id;
  });

  it('guarda la foto con el tipo detectado por su contenido y devuelve la URL pública', async () => {
    const s = await service.setImage(userId, serviceId, { buffer: JPG });
    expect(s.imageUrl).toMatch(
      new RegExp(
        `^https://img\\.test/services/${businessId}/${serviceId}/[0-9a-f]{16}\\.jpg$`,
      ),
    );
    expect(s).not.toHaveProperty('imageKey');
    expect([...bucket.values()]).toEqual(['image/jpeg']);
  });

  it('al reemplazarla borra la foto anterior del bucket', async () => {
    const before = [...bucket.keys()];
    const s = await service.setImage(userId, serviceId, { buffer: PNG });
    expect(s.imageUrl).toMatch(/\.png$/);
    expect(bucket.size).toBe(1);
    expect(bucket.has(before[0])).toBe(false);
  });

  it('rechaza archivos que no son JPG, PNG ni WebP', async () => {
    await expect(
      service.setImage(userId, serviceId, { buffer: Buffer.from('<svg/>') }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.setImage(userId, serviceId)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('otro negocio no puede cambiar ni quitar la foto (404)', async () => {
    await expect(
      service.setImage(otherUserId, serviceId, { buffer: JPG }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.removeImage(otherUserId, serviceId),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('el panel recibe la URL y quitar la foto la borra del bucket', async () => {
    const listed = (await service.findAll(userId)).find(
      (s) => s.id === serviceId,
    );
    expect(listed?.imageUrl).toMatch(/^https:\/\/img\.test\//);

    const s = await service.removeImage(userId, serviceId);
    expect(s.imageUrl).toBeNull();
    expect(bucket.size).toBe(0);
  });

  it('crear responde imageUrl null y nunca la ruta interna del bucket', async () => {
    const s = await service.create(userId, {
      name: 'Sin foto',
      durationMin: 15,
    });
    expect(s.imageUrl).toBeNull();
    expect(s).not.toHaveProperty('imageKey');
  });

  it('editar y desactivar responden la URL pública, no la ruta interna', async () => {
    const withPhoto = await service.setImage(userId, serviceId, {
      buffer: JPG,
    });

    const updated = await service.update(userId, serviceId, { price: 9000 });
    expect(updated.imageUrl).toBe(withPhoto.imageUrl);
    expect(updated).not.toHaveProperty('imageKey');

    const deactivated = await service.deactivate(userId, serviceId);
    expect(deactivated.active).toBe(false);
    expect(deactivated.imageUrl).toBe(withPhoto.imageUrl);
    expect(deactivated).not.toHaveProperty('imageKey');
  });
});

describe('foto de un arriendo en canchas', () => {
  // En canchas el arriendo no lleva foto (kindFeatures.servicePhotos)
  let serviceId: string;

  beforeAll(async () => {
    serviceId = (
      await service.create(userId, { name: 'Futbolito', durationMin: 60 })
    ).id;
    await prisma.business.update({
      where: { id: businessId },
      data: { kind: 'COURTS' },
    });
  });

  afterAll(async () => {
    await prisma.business.update({
      where: { id: businessId },
      data: { kind: 'OTHER' },
    });
  });

  it('subirla responde 400 y no guarda nada en el bucket', async () => {
    const before = bucket.size;
    await expect(
      service.setImage(userId, serviceId, { buffer: JPG }),
    ).rejects.toThrow(
      new BadRequestException('En este rubro los servicios no llevan foto'),
    );
    expect(bucket.size).toBe(before);
    expect(
      (await prisma.service.findUniqueOrThrow({ where: { id: serviceId } }))
        .imageKey,
    ).toBeNull();
  });

  it('otro negocio sigue recibiendo 404, no el 400 del rubro', async () => {
    await expect(
      service.setImage(otherUserId, serviceId, { buffer: JPG }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('la que quedó de otro rubro se puede quitar', async () => {
    await prisma.business.update({
      where: { id: businessId },
      data: { kind: 'OTHER' },
    });
    await service.setImage(userId, serviceId, { buffer: JPG });
    await prisma.business.update({
      where: { id: businessId },
      data: { kind: 'COURTS' },
    });
    const before = bucket.size;
    const s = await service.removeImage(userId, serviceId);
    expect(s.imageUrl).toBeNull();
    expect(bucket.size).toBe(before - 1);
  });
});

describe('orden de los servicios', () => {
  const ids = async (user = userId) =>
    (await service.findAll(user)).map((s) => s.id);

  it('un servicio nuevo queda al final', async () => {
    const first = await service.create(userId, {
      name: 'Orden A',
      durationMin: 30,
    });
    const second = await service.create(userId, {
      name: 'Orden B',
      durationMin: 30,
    });
    expect((await ids()).slice(-2)).toEqual([first.id, second.id]);
  });

  it('guarda el orden elegido, también con desactivados', async () => {
    const before = await ids();
    const reversed = [...before].reverse();
    const result = await service.reorder(userId, { ids: reversed });
    expect(result.map((s) => s.id)).toEqual(reversed);
    expect(await ids()).toEqual(reversed);

    // el que se crea después sigue yendo al final
    const created = await service.create(userId, {
      name: 'Orden C',
      durationMin: 30,
    });
    expect((await ids()).at(-1)).toBe(created.id);
  });

  it('un servicio de otro negocio responde 404 y no cambia nada', async () => {
    const before = await ids();
    const foreign = await service.create(otherUserId, {
      name: 'Ajeno',
      durationMin: 30,
    });
    await expect(
      service.reorder(userId, { ids: [...before.slice(1), foreign.id] }),
    ).rejects.toBeInstanceOf(NotFoundException);
    // y el otro negocio tampoco puede ordenar los de este
    await expect(
      service.reorder(otherUserId, { ids: [foreign.id, before[0]] }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(await ids()).toEqual(before);
  });

  it('una lista incompleta responde 409 y una con repetidos 400', async () => {
    const before = await ids();
    await expect(
      service.reorder(userId, { ids: before.slice(1) }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.reorder(userId, { ids: [before[0], ...before] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(await ids()).toEqual(before);
  });
});
