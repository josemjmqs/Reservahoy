import {
  DeleteObjectCommand,
  ListObjectsV2Command,
  type S3Client,
} from '@aws-sdk/client-s3';

// Borrar del bucket de fotos lo de un negocio que se cerró (docs/plan-borrado.md,
// PR 1b): el logo y las fotos de servicios, productos y canchas. Sin Nest, para el
// script del operador (prisma/delete-business.mts). Nunca lanza: lo que no se
// pudo borrar se devuelve para repetirlo.

// Todo lo que sube el panel de un negocio queda bajo estas carpetas
// (business.service.ts, services.service.ts, products.service.ts y
// members.service.ts)
export function businessImagePrefixes(businessId: string): string[] {
  return [
    `logos/${businessId}/`,
    `services/${businessId}/`,
    `products/${businessId}/`,
    `members/${businessId}/`,
  ];
}

// Las claves que son del negocio: las fotos de la demo y del seed (seed/...)
// son de todos y no se tocan
export function ownImageKeys(businessId: string, keys: string[]): string[] {
  const prefixes = businessImagePrefixes(businessId);
  return keys.filter((key) => prefixes.some((p) => key.startsWith(p)));
}

export type ImageRemoval = {
  deleted: string[];
  failed: string[];
  // false si la clave de R2 no puede listar el bucket: se borraron solo las
  // claves guardadas en la base (un archivo huérfano de antes queda)
  listed: boolean;
};

export async function removeBusinessImages(
  client: Pick<S3Client, 'send'>,
  bucket: string,
  businessId: string,
  keys: string[],
): Promise<ImageRemoval> {
  const prefixes = businessImagePrefixes(businessId);
  const toDelete = new Set(ownImageKeys(businessId, keys));

  let listed = true;
  for (const prefix of prefixes) {
    let token: string | undefined;
    try {
      do {
        const page = await client.send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: prefix,
            ContinuationToken: token,
          }),
        );
        for (const object of page.Contents ?? []) {
          if (object.Key?.startsWith(prefix)) toDelete.add(object.Key);
        }
        token = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (token);
    } catch {
      listed = false;
    }
  }

  const deleted: string[] = [];
  const failed: string[] = [];
  for (const key of toDelete) {
    try {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      deleted.push(key);
    } catch {
      failed.push(key);
    }
  }
  return { deleted, failed, listed };
}
