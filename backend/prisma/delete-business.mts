// Borra un negocio completo cuando su dueño pide cerrar la cuenta
// (docs/plan-borrado.md): lo que prometen los términos, en 30 días.
//
//   npm run delete-business -- --slug mi-negocio
//       solo muestra qué borraría y qué lo impide (no cambia nada)
//   npm run delete-business -- --slug mi-negocio --confirm mi-negocio
//       lo borra: la base (deleteBusiness) y después sus fotos de R2
//
// Opciones:
//   --force      borra aunque tenga pagos que el negocio debe atender o
//                devolver (reservas pagadas que vienen, pagos sin hora sin
//                resolver): solo si ya se habló con el negocio
//   --no-images  borra sin tocar R2 (en local, sin bucket)
//
// Corre contra DATABASE_URL, también en producción (el workflow "Borrar
// negocio"). Lo que escribe queda en el registro del workflow: nunca datos de
// clientes ni de personas, solo cuántos, fechas y montos.
import { PrismaClient } from '@prisma/client';
import { S3Client } from '@aws-sdk/client-s3';
import { parseArgs } from 'node:util';
import { DateTime } from 'luxon';
import { deleteBusiness } from '../src/business/business-deletion.ts';
import {
  deletionBlockers,
  deletionPreview,
  type DeletionPreview,
} from '../src/business/deletion-preview.ts';
import {
  ownImageKeys,
  removeBusinessImages,
} from '../src/storage/business-images.ts';

const TZ = 'America/Santiago';
const when = (d: Date) =>
  DateTime.fromJSDate(d).setZone(TZ).toFormat('yyyy-MM-dd HH:mm');
const pesos = (n: number) => `$${n.toLocaleString('es-CL')}`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

let args: ReturnType<typeof parse>;
function parse() {
  return parseArgs({
    options: {
      slug: { type: 'string' },
      confirm: { type: 'string' },
      force: { type: 'boolean', default: false },
      'no-images': { type: 'boolean', default: false },
    },
  }).values;
}
try {
  args = parse();
} catch (e) {
  fail((e as Error).message);
}
const slug = args.slug?.trim().toLowerCase();
if (!slug) fail('Falta --slug: el slug del negocio (reservahoy.cl/<slug>)');
if (!process.env.DATABASE_URL) fail('Falta DATABASE_URL');

// R2 con las mismas variables que el backend (StorageService)
function storage(): { client: S3Client; bucket: string } | null {
  const env = process.env;
  const endpoint =
    env.R2_ENDPOINT ??
    (env.R2_ACCOUNT_ID &&
      `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`);
  const bucket = env.R2_IMAGES_BUCKET;
  if (
    !endpoint ||
    !env.R2_ACCESS_KEY_ID ||
    !env.R2_SECRET_ACCESS_KEY ||
    !bucket
  )
    return null;
  return {
    bucket,
    client: new S3Client({
      region: 'auto',
      endpoint,
      forcePathStyle: true,
      credentials: {
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      },
    }),
  };
}

function show(preview: DeletionPreview) {
  const c = preview.counts;
  console.log(`Negocio /${preview.slug} (${preview.businessId})`);
  console.log(`  creado el ${when(preview.createdAt)}`);
  console.log(
    `  ${c.members} miembro(s), ${c.accounts} con cuenta; ${c.services} servicio(s), ${c.products} producto(s), ${ownImageKeys(preview.businessId, preview.imageKeys).length} foto(s)`,
  );
  console.log(
    `  ${c.customers} cliente(s), ${c.bookings} reserva(s), ${c.upcomingBookings} por venir; ${c.orders} pedido(s), ${c.openOrders} sin retirar`,
  );
  if (preview.mercadoPagoConnected) {
    console.log(
      '  Mercado Pago conectado: se borran sus tokens; el dueño puede quitar la aplicación desde su cuenta',
    );
  }
  for (const p of preview.paidOwed) {
    // Sin hora: el pago de un pedido de productos
    const what = !p.startsAt
      ? p.status === 'APPROVED'
        ? 'pedido pagado sin retirar'
        : 'pago sin pedido sin resolver'
      : p.status === 'APPROVED'
        ? `reserva pagada del ${when(p.startsAt)}`
        : `pago sin hora sin resolver (era para el ${when(p.startsAt)})`;
    console.log(`  ${what}: ${pesos(p.amount)}`);
  }
}

const prisma = new PrismaClient();

async function main() {
  const preview = await deletionPreview(prisma, slug!);
  if (!preview) fail(`No hay un negocio con el slug "${slug}"`);
  show(preview);

  const blockers = deletionBlockers(preview, { force: args.force });
  if (args.confirm === undefined) {
    for (const b of blockers) console.log(`No se podría borrar: ${b}`);
    console.log(
      `\nSolo se mostró, no se borró nada. Para borrar: --slug ${slug} --confirm ${slug}`,
    );
    return;
  }
  if (args.confirm.trim().toLowerCase() !== slug) {
    fail(`--confirm debe repetir el slug (${slug}): no se borró nada`);
  }
  if (blockers.length > 0) {
    fail(blockers.map((b) => `No se borró: ${b}`).join('\n'));
  }
  const bucket = args['no-images'] ? null : storage();
  if (!args['no-images'] && !bucket) {
    fail(
      'Faltan las variables de R2 (R2_ACCOUNT_ID o R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_IMAGES_BUCKET); sin fotos que borrar, usa --no-images. No se borró nada',
    );
  }

  const result = await deleteBusiness(prisma, preview.businessId);
  if (!result) fail('El negocio ya no existe: nada que borrar');
  const c = result.counts;
  console.log(
    `\nBorrado /${result.slug} el ${when(new Date())}: ${c.bookings} reserva(s), ${c.orders} pedido(s), ${c.customers} cliente(s), ${c.timeBlocks} bloqueo(s), ${c.workingHours} horario(s), ${c.services} servicio(s), ${c.products} producto(s), ${c.members} miembro(s) y ${c.users} cuenta(s)`,
  );

  if (!bucket) {
    console.log('Fotos: no se tocó R2 (--no-images)');
    return;
  }
  const images = await removeBusinessImages(
    bucket.client,
    bucket.bucket,
    result.businessId,
    result.imageKeys,
  );
  console.log(`Fotos: ${images.deleted.length} borrada(s) de R2`);
  if (!images.listed) {
    console.log(
      'La clave de R2 no puede listar el bucket: se borraron solo las fotos guardadas en la base',
    );
  }
  if (images.failed.length > 0) {
    fail(
      `No se pudieron borrar ${images.failed.length} foto(s); bórralas a mano del bucket:\n${images.failed.join('\n')}`,
    );
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
