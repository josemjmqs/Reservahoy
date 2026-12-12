import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service';
import type { StorageService } from '../storage/storage.service';
import { ProductsService } from './products.service';

// Servicio de Nest real contra PostgreSQL; R2 se reemplaza por un registro en
// memoria que se puede apagar o hacer fallar
const prisma = new PrismaClient();
const bucket = new Map<string, string>(); // ruta -> content type
const r2 = { enabled: true, failPut: false, removed: [] as string[] };
const storage = {
  get enabled() {
    return r2.enabled;
  },
  urlFor: (key: string | null) => (key ? `https://img.test/${key}` : null),
  put: (key: string, _body: Buffer, contentType: string) => {
    if (r2.failPut) return Promise.reject(new Error('R2 caído'));
    bucket.set(key, contentType);
    return Promise.resolve();
  },
  remove: (key: string) => {
    r2.removed.push(key);
    bucket.delete(key);
    return Promise.resolve();
  },
} as unknown as StorageService;
const products = new ProductsService(
  prisma as unknown as PrismaService,
  storage,
);

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const run = Date.now().toString(36);

let businessId: string;
let userId: string;
let otherBusinessId: string;
let otherUserId: string;

async function owner(key: string) {
  const business = await prisma.business.create({
    data: { name: `Productos ${key}`, slug: `int-products-${key}-${run}` },
  });
  const user = await prisma.user.create({
    data: {
      email: `products-${key}-${run}@test.local`,
      name: key,
      password: 'x',
    },
  });
  await prisma.member.create({
    data: {
      role: 'OWNER',
      displayName: key,
      userId: user.id,
      businessId: business.id,
    },
  });
  return { businessId: business.id, userId: user.id };
}

const stored = (id: string) =>
  prisma.product.findUniqueOrThrow({ where: { id } });
const badRequest = (p: Promise<unknown>) =>
  expect(p).rejects.toBeInstanceOf(BadRequestException);
const notFound = (p: Promise<unknown>) =>
  expect(p).rejects.toBeInstanceOf(NotFoundException);

beforeAll(async () => {
  ({ businessId, userId } = await owner('a'));
  ({ businessId: otherBusinessId, userId: otherUserId } = await owner('b'));
});

beforeEach(() => {
  r2.enabled = true;
  r2.failPut = false;
  r2.removed = [];
});

afterAll(async () => {
  const ids = [businessId, otherBusinessId];
  await prisma.member.deleteMany({ where: { businessId: { in: ids } } });
  await prisma.user.deleteMany({
    where: { id: { in: [userId, otherUserId] } },
  });
  // Los productos se borran con el negocio (onDelete: Cascade)
  await prisma.business.deleteMany({ where: { id: { in: ids } } });
  await prisma.$disconnect();
});

describe('crear productos', () => {
  it('guarda el producto en el negocio de quien lo crea, sin duración ni profesionales', async () => {
    const p = await products.create(userId, {
      name: 'Filtro de aceite',
      price: 8990,
    });
    expect(p).toMatchObject({
      name: 'Filtro de aceite',
      price: 8990,
      businessId,
      active: true,
      description: null,
      category: null,
      subcategories: [],
      imageUrl: null,
    });
    expect(p).not.toHaveProperty('imageKey');
    expect(p).not.toHaveProperty('durationMin');
  });

  it('un producto nuevo queda al final', async () => {
    const first = await products.create(userId, { name: 'Uno', price: 1000 });
    const second = await products.create(userId, { name: 'Dos', price: 1000 });
    expect(second.position).toBe(first.position + 1);
    // El de otro negocio empieza su propia cuenta
    const other = await products.create(otherUserId, {
      name: 'Otro',
      price: 1000,
    });
    expect(other.position).toBe(0);
  });

  it('guarda la descripción y la categoría sin espacios sobrantes; vacías quedan en null', async () => {
    const p = await products.create(userId, {
      name: 'Neumático',
      price: 45000,
      description: '  Aro 15\nMarca a elección  ',
      category: '  Neumáticos ',
    });
    expect(p.description).toBe('Aro 15\nMarca a elección');
    expect(p.category).toBe('Neumáticos');
    const empty = await products.create(userId, {
      name: 'Vacío',
      price: 1000,
      description: '   ',
      category: '  ',
    });
    expect(empty.description).toBeNull();
    expect(empty.category).toBeNull();
  });

  it('guarda las subcategorías en orden; sin categoría no se aceptan', async () => {
    const p = await products.create(userId, {
      name: 'Filtro de aire',
      price: 12000,
      category: 'Repuestos',
      subcategories: ['Filtros', 'Aire'],
    });
    expect(p.subcategories).toEqual(['Filtros', 'Aire']);
    await expect(
      products.create(userId, {
        name: 'Sin categoría',
        price: 1000,
        subcategories: ['Filtros'],
      }),
    ).rejects.toThrow(
      'Para usar subcategorías, el producto necesita una categoría',
    );
  });
});

describe('editar productos', () => {
  let id: string;

  beforeEach(async () => {
    id = (
      await products.create(userId, {
        name: 'Batería',
        price: 60000,
        description: '12 V',
        category: 'Eléctrico',
        subcategories: ['Baterías'],
      })
    ).id;
  });

  it('cambia solo lo que viene', async () => {
    const p = await products.update(userId, id, { price: 65000 });
    expect(p).toMatchObject({
      name: 'Batería',
      price: 65000,
      description: '12 V',
      category: 'Eléctrico',
      subcategories: ['Baterías'],
    });
  });

  it('una descripción vacía la borra', async () => {
    expect(
      (await products.update(userId, id, { description: '  ' })).description,
    ).toBeNull();
  });

  it('cambiar solo la categoría mantiene las subcategorías; quitarla las quita', async () => {
    const renamed = await products.update(userId, id, {
      category: 'Electricidad',
    });
    expect(renamed.subcategories).toEqual(['Baterías']);
    const removed = await products.update(userId, id, { category: '' });
    expect(removed).toMatchObject({ category: null, subcategories: [] });
  });

  it('subcategorías sin categoría responde 400 y no cambia nada', async () => {
    await products.update(userId, id, { category: null });
    await badRequest(
      products.update(userId, id, { subcategories: ['Baterías'] }),
    );
    expect((await stored(id)).subcategories).toEqual([]);
  });

  it('se desactiva y se reactiva sin borrarse', async () => {
    expect((await products.update(userId, id, { active: false })).active).toBe(
      false,
    );
    expect((await stored(id)).active).toBe(false);
    expect((await products.update(userId, id, { active: true })).active).toBe(
      true,
    );
  });

  it('otro negocio no puede editarlo (404) y no cambia nada', async () => {
    await notFound(products.update(otherUserId, id, { name: 'Hackeado' }));
    await notFound(products.update(userId, 'no-existe', { name: 'X' }));
    expect((await stored(id)).name).toBe('Batería');
  });
});

describe('listar productos', () => {
  it('en el orden elegido, con los desactivados, y sin productos de otro negocio', async () => {
    const off = await products.create(userId, { name: 'Agotado', price: 1 });
    await products.update(userId, off.id, { active: false });
    const list = await products.findAll(userId);
    expect(list.find((p) => p.id === off.id)?.active).toBe(false);
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((p) => p.businessId === businessId)).toBe(true);
    const positions = list.map((p) => p.position);
    expect(positions).toEqual([...positions].sort((x, y) => x - y));
    expect(list.every((p) => !('imageKey' in p))).toBe(true);
  });

  it('a igual posición, van por fecha de creación', async () => {
    const [x, y] = await Promise.all(
      ['Empate 1', 'Empate 2'].map((name) =>
        prisma.product.create({
          data: { name, price: 1000, position: 1000, businessId },
        }),
      ),
    );
    await prisma.product.update({
      where: { id: y.id },
      data: { createdAt: new Date(x.createdAt.getTime() + 1000) },
    });
    const ids = (await products.findAll(userId)).map((p) => p.id);
    expect(ids.indexOf(x.id)).toBeLessThan(ids.indexOf(y.id));
  });
});

describe('ordenar productos', () => {
  const ids = async (user = userId) =>
    (await products.findAll(user)).map((p) => p.id);

  it('guarda el orden elegido, también con desactivados', async () => {
    const off = await products.create(userId, { name: 'Orden off', price: 1 });
    await products.update(userId, off.id, { active: false });
    const before = await ids();
    expect(before).toContain(off.id);
    const reversed = [...before].reverse();
    const result = await products.reorder(userId, { ids: reversed });
    expect(result.map((p) => p.id)).toEqual(reversed);
    expect(await ids()).toEqual(reversed);

    // el que se crea después sigue yendo al final
    const created = await products.create(userId, {
      name: 'Orden nuevo',
      price: 1,
    });
    expect((await ids()).at(-1)).toBe(created.id);
  });

  it('un producto de otro negocio responde 404 y no cambia nada', async () => {
    const before = await ids();
    const foreign = await products.create(otherUserId, {
      name: 'Ajeno',
      price: 1,
    });
    await notFound(
      products.reorder(userId, { ids: [...before.slice(1), foreign.id] }),
    );
    // y el otro negocio tampoco puede ordenar los de este
    await notFound(
      products.reorder(otherUserId, { ids: [foreign.id, before[0]] }),
    );
    expect(await ids()).toEqual(before);
  });

  it('una lista incompleta responde 409 y una con repetidos 400', async () => {
    const before = await ids();
    await expect(
      products.reorder(userId, { ids: before.slice(1) }),
    ).rejects.toBeInstanceOf(ConflictException);
    await badRequest(products.reorder(userId, { ids: [before[0], ...before] }));
    expect(await ids()).toEqual(before);
  });
});

describe('foto de productos', () => {
  let id: string;

  beforeAll(async () => {
    id = (await products.create(userId, { name: 'Con foto', price: 5000 })).id;
  });

  it('guarda la foto con el tipo detectado por su contenido y devuelve la URL pública', async () => {
    const p = await products.setImage(userId, id, { buffer: JPG });
    expect(p.imageUrl).toMatch(
      new RegExp(
        `^https://img\\.test/products/${businessId}/${id}/[0-9a-f]{16}\\.jpg$`,
      ),
    );
    expect(p).not.toHaveProperty('imageKey');
    expect(bucket.get((await stored(id)).imageKey!)).toBe('image/jpeg');
  });

  it('al reemplazarla borra la anterior del bucket', async () => {
    const before = (await stored(id)).imageKey!;
    const p = await products.setImage(userId, id, { buffer: PNG });
    expect(p.imageUrl).toMatch(/\.png$/);
    expect(r2.removed).toEqual([before]);
    expect(bucket.has(before)).toBe(false);
  });

  it('rechaza archivos que no son JPG, PNG ni WebP, y la falta de archivo', async () => {
    await badRequest(
      products.setImage(userId, id, { buffer: Buffer.from('<svg/>') }),
    );
    await badRequest(products.setImage(userId, id));
  });

  it('otro negocio no puede cambiar ni quitar la foto (404)', async () => {
    await notFound(products.setImage(otherUserId, id, { buffer: JPG }));
    await notFound(products.removeImage(otherUserId, id));
    expect((await stored(id)).imageKey).not.toBeNull();
  });

  it('sin R2 configurado responde 503 y la foto no cambia', async () => {
    const before = (await stored(id)).imageKey;
    r2.enabled = false;
    await expect(
      products.setImage(userId, id, { buffer: JPG }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect((await stored(id)).imageKey).toBe(before);
  });

  it('si la subida falla, conserva la foto anterior y no la borra', async () => {
    const before = (await stored(id)).imageKey!;
    r2.failPut = true;
    await expect(
      products.setImage(userId, id, { buffer: JPG }),
    ).rejects.toThrow('R2 caído');
    expect((await stored(id)).imageKey).toBe(before);
    expect(r2.removed).toEqual([]);
    expect(bucket.has(before)).toBe(true);
  });

  it('editar responde la URL pública; quitar la foto la borra del bucket', async () => {
    const withPhoto = (await products.findAll(userId)).find((p) => p.id === id);
    const updated = await products.update(userId, id, { price: 5500 });
    expect(updated.imageUrl).toBe(withPhoto?.imageUrl);

    const key = (await stored(id)).imageKey!;
    const removed = await products.removeImage(userId, id);
    expect(removed.imageUrl).toBeNull();
    expect(r2.removed).toEqual([key]);
    expect(bucket.has(key)).toBe(false);
  });

  it('quitar la foto de un producto sin foto no llama a R2', async () => {
    const plain = await products.create(userId, { name: 'Sin foto', price: 1 });
    expect((await products.removeImage(userId, plain.id)).imageUrl).toBeNull();
    expect(r2.removed).toEqual([]);
  });
});

describe('borrar el negocio', () => {
  it('borra sus productos con él', async () => {
    const temp = await prisma.business.create({
      data: { name: 'Temporal', slug: `int-products-temp-${run}` },
    });
    await prisma.product.create({
      data: { name: 'Huérfano', price: 1000, businessId: temp.id },
    });
    await prisma.business.delete({ where: { id: temp.id } });
    expect(await prisma.product.count({ where: { businessId: temp.id } })).toBe(
      0,
    );
  });
});
