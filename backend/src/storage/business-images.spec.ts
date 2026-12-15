import {
  DeleteObjectCommand,
  ListObjectsV2Command,
  type S3Client,
} from '@aws-sdk/client-s3';
import {
  businessImagePrefixes,
  ownImageKeys,
  removeBusinessImages,
} from './business-images';

// Un bucket en memoria que responde como R2: lista por prefijo de a 2 (para
// probar las páginas) y borra
function fakeBucket(
  keys: string[],
  { canList = true, failing = [] as string[] } = {},
) {
  const objects = new Set(keys);
  const send = (command: unknown) => {
    if (command instanceof ListObjectsV2Command) {
      if (!canList) return Promise.reject(new Error('AccessDenied'));
      const { Prefix = '', ContinuationToken } = command.input;
      const all = [...objects].filter((k) => k.startsWith(Prefix)).sort();
      const start = ContinuationToken ? Number(ContinuationToken) : 0;
      const page = all.slice(start, start + 2);
      const more = start + 2 < all.length;
      return Promise.resolve({
        Contents: page.map((Key) => ({ Key })),
        IsTruncated: more,
        NextContinuationToken: more ? String(start + 2) : undefined,
      });
    }
    if (command instanceof DeleteObjectCommand) {
      const key = command.input.Key!;
      if (failing.includes(key)) return Promise.reject(new Error('boom'));
      objects.delete(key);
      return Promise.resolve({});
    }
    return Promise.reject(new Error('comando inesperado'));
  };
  return { objects, client: { send } as unknown as Pick<S3Client, 'send'> };
}

const ID = 'biz1';
const OTHER = [
  'logos/biz2/a.webp',
  'services/biz2/s/b.webp',
  'seed/cortes/degradado.webp',
];

describe('businessImagePrefixes y ownImageKeys', () => {
  it('son las carpetas del logo, los servicios, los productos y las canchas', () => {
    expect(businessImagePrefixes(ID)).toEqual([
      'logos/biz1/',
      'services/biz1/',
      'products/biz1/',
      'members/biz1/',
    ]);
  });

  it('deja fuera las fotos del seed y las de otro negocio', () => {
    expect(
      ownImageKeys(ID, [
        'logos/biz1/x.webp',
        'services/biz10/y.webp',
        ...OTHER,
      ]),
    ).toEqual(['logos/biz1/x.webp']);
  });
});

describe('removeBusinessImages', () => {
  it('borra las guardadas y las huérfanas de sus carpetas, y nada más', async () => {
    const own = [
      'logos/biz1/l.webp',
      'logos/biz1/l-full.webp',
      'services/biz1/s1/a.webp',
      'services/biz1/s1/old.webp',
      'services/biz1/s2/b.webp',
      'products/biz1/p/c.webp',
    ];
    const { objects, client } = fakeBucket([...own, ...OTHER]);
    const result = await removeBusinessImages(client, 'fotos', ID, [
      'logos/biz1/l.webp',
      'seed/cortes/degradado.webp',
    ]);
    expect(result.listed).toBe(true);
    expect(result.failed).toEqual([]);
    expect([...result.deleted].sort()).toEqual([...own].sort());
    expect([...objects].sort()).toEqual([...OTHER].sort());
  });

  it('sin permiso para listar, borra las claves de la base', async () => {
    const { objects, client } = fakeBucket(
      ['logos/biz1/l.webp', 'services/biz1/s/huerfana.webp', ...OTHER],
      { canList: false },
    );
    const result = await removeBusinessImages(client, 'fotos', ID, [
      'logos/biz1/l.webp',
    ]);
    expect(result).toEqual({
      deleted: ['logos/biz1/l.webp'],
      failed: [],
      listed: false,
    });
    expect(objects.has('services/biz1/s/huerfana.webp')).toBe(true);
  });

  it('nunca lanza: lo que no se pudo borrar vuelve en failed', async () => {
    const { client } = fakeBucket(
      ['logos/biz1/l.webp', 'products/biz1/p/c.webp'],
      { failing: ['products/biz1/p/c.webp'] },
    );
    const result = await removeBusinessImages(client, 'fotos', ID, []);
    expect(result.deleted).toEqual(['logos/biz1/l.webp']);
    expect(result.failed).toEqual(['products/biz1/p/c.webp']);
  });
});
