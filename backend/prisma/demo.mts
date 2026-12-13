// Crea o vuelve a crear las demos de solo lectura, una por rubro
// (reservahoy.cl/demo, /demo-estetica, …; prisma/demos.mts), en la base de
// DATABASE_URL, también en producción: lo corre a diario el workflow "Demo"
// (.github/workflows/demo.yml) para que sus reservas sigan alrededor de hoy.
// Solo toca los negocios marcados como demo con esos slugs y sus cuentas: si
// el slug o los correos de una son de algo real, esa no se toca y falla.
//
//   node --experimental-strip-types prisma/demo.mts
import { PrismaClient } from '@prisma/client';
import { recreateDemos } from './demos.mts';

if (!process.env.DATABASE_URL) {
  console.error('Falta DATABASE_URL');
  process.exit(1);
}

const prisma = new PrismaClient();

recreateDemos(prisma)
  .catch((e) => {
    console.error((e as Error).message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
