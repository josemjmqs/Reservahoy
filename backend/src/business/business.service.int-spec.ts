import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { StorageService } from '../storage/storage.service';
import { BusinessService } from './business.service';

// Servicio real contra PostgreSQL; R2 se reemplaza por un registro en memoria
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
};
const service = new BusinessService(
  prisma as unknown as PrismaService,
  storage as unknown as StorageService,
);
const withoutR2 = new BusinessService(
  prisma as unknown as PrismaService,
  {
    ...storage,
    enabled: false,
  } as unknown as StorageService,
);

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const run = Date.now().toString(36);

let businessId: string;
let otherBusinessId: string;
const userIds: Record<'owner' | 'staff' | 'other', string> = {
  owner: '',
  staff: '',
  other: '',
};

beforeAll(async () => {
  [businessId, otherBusinessId] = (
    await Promise.all(
      ['a', 'b'].map((x) =>
        prisma.business.create({
          data: { name: `Taller ${x}`, slug: `int-business-${x}-${run}` },
        }),
      ),
    )
  ).map((b) => b.id);
  for (const key of ['owner', 'staff', 'other'] as const) {
    userIds[key] = (
      await prisma.user.create({
        data: {
          email: `business-${key}-${run}@test.local`,
          name: key,
          password: 'x',
        },
      })
    ).id;
  }
  await prisma.member.createMany({
    data: [
      {
        role: 'OWNER',
        displayName: 'Dueño',
        userId: userIds.owner,
        businessId,
      },
      {
        role: 'STAFF',
        displayName: 'Ayudante',
        userId: userIds.staff,
        businessId,
      },
      {
        role: 'OWNER',
        displayName: 'Otro',
        userId: userIds.other,
        businessId: otherBusinessId,
      },
    ],
  });
});

afterAll(async () => {
  const ids = [businessId, otherBusinessId];
  await prisma.member.deleteMany({ where: { businessId: { in: ids } } });
  await prisma.user.deleteMany({
    where: { id: { in: Object.values(userIds) } },
  });
  await prisma.business.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

describe('BusinessService', () => {
  it('muestra los datos del propio negocio', async () => {
    expect(await service.get(userIds.owner)).toEqual({
      name: 'Taller a',
      slug: `int-business-a-${run}`,
      phone: null,
      address: null,
      instagram: null,
      brandColor: null,
      publicStyle: 'CLASSIC',
      kind: 'OTHER',
      depositPercent: null,
      paymentPolicy: null,
      cancelNoticeMinutes: 120,
      logoUrl: null,
      logoFullUrl: null,
    });
  });

  it('el dueño cambia nombre y teléfono, sin tocar el otro negocio', async () => {
    expect(
      await service.update(userIds.owner, {
        name: 'Taller Pérez',
        phone: '+56 9 8765 4321',
      }),
    ).toMatchObject({ name: 'Taller Pérez', phone: '+56 9 8765 4321' });
    expect((await service.get(userIds.other)).name).toBe('Taller b');
  });

  it('cambiar solo el teléfono deja el nombre como estaba, y null lo borra', async () => {
    await service.update(userIds.owner, { phone: '22 345 6789' });
    expect((await service.get(userIds.owner)).name).toBe('Taller Pérez');
    await service.update(userIds.owner, { phone: null });
    expect((await service.get(userIds.owner)).phone).toBeNull();
  });

  it('el dueño guarda la dirección sin tocar lo demás, y null la borra', async () => {
    const address = 'Av. Providencia 1234, local 5, Providencia';
    expect(await service.update(userIds.owner, { address })).toMatchObject({
      name: 'Taller Pérez',
      address,
    });
    expect((await service.get(userIds.owner)).address).toBe(address);
    expect((await service.get(userIds.other)).address).toBeNull();
    await service.update(userIds.owner, { address: null });
    expect((await service.get(userIds.owner)).address).toBeNull();
  });

  it('el dueño guarda su Instagram sin tocar lo demás, y null lo borra', async () => {
    expect(
      await service.update(userIds.owner, { instagram: 'taller.perez' }),
    ).toMatchObject({ name: 'Taller Pérez', instagram: 'taller.perez' });
    expect((await service.get(userIds.other)).instagram).toBeNull();
    await service.update(userIds.owner, { instagram: null });
    expect((await service.get(userIds.owner)).instagram).toBeNull();
  });

  it('un miembro que no es dueño no puede cambiarlos', async () => {
    await expect(
      service.update(userIds.staff, { name: 'Mío' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect((await service.get(userIds.staff)).name).toBe('Taller Pérez');
  });

  it('el dueño elige el color de marca y null vuelve al de Reservahoy', async () => {
    expect(
      await service.update(userIds.owner, { brandColor: '#0f766e' }),
    ).toMatchObject({ brandColor: '#0f766e', name: 'Taller Pérez' });
    expect((await service.get(userIds.staff)).brandColor).toBe('#0f766e');
    await service.update(userIds.owner, { brandColor: null });
    expect((await service.get(userIds.owner)).brandColor).toBeNull();
  });

  it('un miembro que no es dueño no cambia el color', async () => {
    await expect(
      service.update(userIds.staff, { brandColor: '#000000' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('el dueño elige el estilo de la página pública sin tocar el otro negocio', async () => {
    expect(
      await service.update(userIds.owner, { publicStyle: 'SHOWCASE' }),
    ).toMatchObject({ publicStyle: 'SHOWCASE', name: 'Taller Pérez' });
    expect((await service.get(userIds.staff)).publicStyle).toBe('SHOWCASE');
    expect((await service.get(userIds.other)).publicStyle).toBe('CLASSIC');
    await service.update(userIds.owner, { publicStyle: 'COVER' });
    expect((await service.get(userIds.owner)).publicStyle).toBe('COVER');
    await service.update(userIds.owner, { publicStyle: 'CLASSIC' });
    expect((await service.get(userIds.owner)).publicStyle).toBe('CLASSIC');
  });

  it('un miembro que no es dueño no cambia el estilo', async () => {
    await expect(
      service.update(userIds.staff, { publicStyle: 'SHOWCASE' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('BusinessService: rubro', () => {
  it('el dueño cambia el rubro sin tocar el otro negocio ni los demás datos', async () => {
    expect(
      await service.update(userIds.owner, { kind: 'MECHANIC' }),
    ).toMatchObject({ kind: 'MECHANIC', name: 'Taller Pérez' });
    expect((await service.get(userIds.staff)).kind).toBe('MECHANIC');
    expect((await service.get(userIds.other)).kind).toBe('OTHER');
    await service.update(userIds.owner, { kind: 'OTHER' });
    expect((await service.get(userIds.owner)).kind).toBe('OTHER');
  });

  it('un miembro que no es dueño no cambia el rubro', async () => {
    await expect(
      service.update(userIds.staff, { kind: 'COURTS' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect((await service.get(userIds.owner)).kind).toBe('OTHER');
  });
});

// Hasta cuándo el cliente puede cancelar con su enlace (docs/plan-cancelacion.md)
describe('BusinessService: plazo para cancelar', () => {
  it('el dueño elige el plazo sin tocar el otro negocio, y null es solo hablando con el negocio', async () => {
    expect(
      await service.update(userIds.owner, { cancelNoticeMinutes: 1440 }),
    ).toMatchObject({ cancelNoticeMinutes: 1440, name: 'Taller Pérez' });
    expect((await service.get(userIds.staff)).cancelNoticeMinutes).toBe(1440);
    expect((await service.get(userIds.other)).cancelNoticeMinutes).toBe(120);
    await service.update(userIds.owner, { cancelNoticeMinutes: null });
    expect((await service.get(userIds.owner)).cancelNoticeMinutes).toBeNull();
    // Cambiar otro dato no lo toca
    await service.update(userIds.owner, { phone: null });
    expect((await service.get(userIds.owner)).cancelNoticeMinutes).toBeNull();
    await service.update(userIds.owner, { cancelNoticeMinutes: 120 });
    expect((await service.get(userIds.owner)).cancelNoticeMinutes).toBe(120);
  });

  it('un profesional no cambia el plazo', async () => {
    await expect(
      service.update(userIds.staff, { cancelNoticeMinutes: 0 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect((await service.get(userIds.owner)).cancelNoticeMinutes).toBe(120);
  });
});

describe('BusinessService: logo', () => {
  it('guarda el logo con el tipo detectado por su contenido y devuelve la URL pública', async () => {
    const b = await service.setLogo(userIds.owner, { buffer: JPG });
    expect(b.logoUrl).toMatch(
      new RegExp(`^https://img\\.test/logos/${businessId}/[0-9a-f]{16}\\.jpg$`),
    );
    expect(b).not.toHaveProperty('logoKey');
    // Un panel anterior manda solo el recorte: queda sin original
    expect(b.logoFullUrl).toBeNull();
    expect([...bucket.values()]).toEqual(['image/jpeg']);
    expect((await service.get(userIds.owner)).logoUrl).toBe(b.logoUrl);
  });

  it('al reemplazarlo borra el logo anterior del bucket', async () => {
    const before = [...bucket.keys()];
    const b = await service.setLogo(userIds.owner, { buffer: PNG });
    expect(b.logoUrl).toMatch(/\.png$/);
    expect(bucket.size).toBe(1);
    expect(bucket.has(before[0])).toBe(false);
  });

  it('guarda también el original, con su propio tipo, y al reemplazarlo borra las dos versiones', async () => {
    const before = [...bucket.keys()];
    const b = await service.setLogo(
      userIds.owner,
      { buffer: PNG },
      { buffer: JPG },
    );
    expect(b.logoUrl).toMatch(/\.png$/);
    expect(b.logoFullUrl).toBe(b.logoUrl!.replace(/\.png$/, '-full.jpg'));
    expect(b).not.toHaveProperty('logoFullKey');
    expect(bucket.size).toBe(2);
    expect(bucket.has(before[0])).toBe(false);
    expect((await service.get(userIds.owner)).logoFullUrl).toBe(b.logoFullUrl);

    const again = await service.setLogo(
      userIds.owner,
      { buffer: PNG },
      { buffer: PNG },
    );
    expect(bucket.size).toBe(2);
    expect(again.logoFullUrl).toMatch(/-full\.png$/);
    // Sin original (un panel anterior), también se borra el que había
    const onlyCrop = await service.setLogo(userIds.owner, { buffer: PNG });
    expect(onlyCrop.logoFullUrl).toBeNull();
    expect(bucket.size).toBe(1);
  });

  it('rechaza un original que no es JPG, PNG ni WebP, sin guardar nada', async () => {
    const before = [...bucket.keys()];
    await expect(
      service.setLogo(
        userIds.owner,
        { buffer: PNG },
        { buffer: Buffer.from('<svg/>') },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect([...bucket.keys()]).toEqual(before);
  });

  it('rechaza archivos que no son JPG, PNG ni WebP, o sin archivo', async () => {
    await expect(
      service.setLogo(userIds.owner, { buffer: Buffer.from('<svg/>') }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.setLogo(userIds.owner)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('un miembro que no es dueño no sube ni quita el logo (403, también sin R2)', async () => {
    await expect(
      service.setLogo(userIds.staff, { buffer: JPG }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.removeLogo(userIds.staff)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      withoutR2.setLogo(userIds.staff, { buffer: JPG }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(bucket.size).toBe(1);
  });

  it('sin R2 el dueño recibe 503', async () => {
    await expect(
      withoutR2.setLogo(userIds.owner, { buffer: JPG }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('quitar el logo borra sus dos versiones del bucket, sin tocar el otro negocio', async () => {
    await service.setLogo(userIds.owner, { buffer: PNG }, { buffer: JPG });
    expect(bucket.size).toBe(2);
    const b = await service.removeLogo(userIds.owner);
    expect(b.logoUrl).toBeNull();
    expect(b.logoFullUrl).toBeNull();
    expect(bucket.size).toBe(0);
    expect((await service.get(userIds.other)).logoUrl).toBeNull();
  });
});
