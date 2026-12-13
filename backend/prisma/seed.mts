// Datos de prueba para desarrollo local: un negocio demo con equipo, servicios,
// horarios y reservas alrededor de hoy. Se puede correr varias veces: borra y
// vuelve a crear el negocio demo cada vez.
//
//   npx prisma db seed                 → hoy queda sin reservas
//   SEED_TODAY=1 npx prisma db seed    → también agrega reservas para hoy
//
// Panel: demo@reservahoy.local / demo1234 (dueña) y diego@reservahoy.local /
// demo1234 (profesional, STAFF) y recepcion@reservahoy.local / demo1234
// (recepción: ve toda la agenda sin atender) · página pública: /demo-peluqueria
//
// También crea las demos de solo lectura de cada rubro (/demo, /demo-estetica,
// …: las mismas de producción, prisma/demos.mts) para probar "Ver el panel de
// demostración" en /login, y un negocio con un catálogo grande
// (/demo-catalogo, catalogo@reservahoy.local / demo1234) para ver la página
// pública con muchas categorías y servicios, y uno de canchas
// (/ejemplo-canchas, canchas@reservahoy.local / demo1234) donde los dueños no
// atienden y lo que se reserva son las canchas
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import {
  createBusiness,
  removeBusiness,
  type BusinessSpec,
} from './demo-business.mts';
import { CATALOG, createCatalogBusiness } from './catalog-business.mts';
import { COURTS, createCourtsBusiness } from './courts-business.mts';
import { recreateDemos } from './demos.mts';
import { DEMO_SLUGS } from '../src/business/demos.ts';

const SEED: BusinessSpec = {
  slug: 'demo-peluqueria',
  demo: false,
  owner: { email: 'demo@reservahoy.local', name: 'Camila Rojas' },
  staff: { email: 'diego@reservahoy.local', name: 'Diego Fuentes' },
  password: 'demo1234',
  bookingsToday: process.env.SEED_TODAY === '1',
};

// Nunca contra producción: solo bases en este computador
const url = process.env.DATABASE_URL ?? '';
const host = url ? new URL(url).hostname : '';
if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) {
  console.error(
    `Seed cancelado: DATABASE_URL apunta a "${host || '(vacío)'}". Solo se permite una base local.`,
  );
  process.exit(1);
}

const prisma = new PrismaClient();

// Productos para probar el catálogo (docs/plan-productos.md). Solo en este
// negocio local: no van en demo-business.mts, que también arma la demo de
// producción, hasta que los clientes puedan pedirlos
const PRODUCTS = [
  {
    name: 'Shampoo sin sulfatos',
    price: 12990,
    category: 'Cuidado',
    subcategories: ['Pelo'],
    description: '300 ml. Para pelo teñido o con tratamiento',
  },
  {
    name: 'Acondicionador',
    price: 11990,
    category: 'Cuidado',
    subcategories: ['Pelo'],
  },
  {
    name: 'Bálsamo para barba',
    price: 9990,
    category: 'Cuidado',
    subcategories: ['Barba'],
  },
  { name: 'Cera mate', price: 8990, category: 'Peinado', subcategories: [] },
];

async function createProducts(slug: string) {
  const { id: businessId } = await prisma.business.findUniqueOrThrow({
    where: { slug },
  });
  await prisma.product.createMany({
    data: PRODUCTS.map((p, position) => ({ ...p, position, businessId })),
  });
}

// Recepción (docs/plan-recepcion.md): ve toda la agenda y no atiende. Solo en
// este negocio local: demo-business.mts también arma la demo de producción
const RECEPTION = { email: 'recepcion@reservahoy.local', name: 'Rita Morales' };

async function createReception(slug: string) {
  const { id: businessId } = await prisma.business.findUniqueOrThrow({
    where: { slug },
  });
  const user = await prisma.user.create({
    data: {
      email: RECEPTION.email,
      name: RECEPTION.name,
      password: await bcrypt.hash(SEED.password!, 10),
      emailVerifiedAt: new Date(),
    },
  });
  await prisma.member.create({
    data: {
      role: 'RECEPTION',
      bookable: false,
      // Como al aceptar una invitación de recepción: recibe todas las reservas
      newBookingsScope: 'ALL',
      displayName: RECEPTION.name.split(' ')[0],
      userId: user.id,
      businessId,
    },
  });
}

// removeBusiness ya borra las cuentas del negocio; esto queda por si la de
// recepción quedó sin él (una base de antes, o un negocio borrado a mano)
async function removeReception() {
  const user = await prisma.user.findUnique({
    where: { email: RECEPTION.email },
  });
  if (!user) return;
  await prisma.passwordResetToken.deleteMany({ where: { userId: user.id } });
  await prisma.emailVerificationToken.deleteMany({
    where: { userId: user.id },
  });
  await prisma.member.deleteMany({ where: { userId: user.id } });
  await prisma.user.delete({ where: { id: user.id } });
}

async function main() {
  await removeBusiness(prisma, SEED);
  await removeReception();
  await createBusiness(prisma, SEED);
  await createProducts(SEED.slug);
  await createReception(SEED.slug);
  // El de canchas local antes estaba en /demo-canchas, que ahora es la demo
  // de canchas: se quita de ahí antes de crear las demos
  await removeBusiness(prisma, COURTS);
  const oldCourts = await prisma.business.findUnique({
    where: { slug: DEMO_SLUGS.COURTS },
  });
  if (oldCourts && !oldCourts.demo) {
    await removeBusiness(prisma, { ...COURTS, slug: DEMO_SLUGS.COURTS });
  }
  await recreateDemos(prisma);
  const catalogServices = await createCatalogBusiness(prisma);
  await createCourtsBusiness(prisma, COURTS);

  console.log(
    `Negocio demo listo: entra con ${SEED.owner.email} (dueña) o ${SEED.staff.email} (profesional) o ${RECEPTION.email} (recepción), contraseña ${SEED.password} (página pública: /${SEED.slug}). Demos de solo lectura: ${Object.values(DEMO_SLUGS).map((s) => `/${s}`).join(', ')} y "Ver el panel de demostración" en /login`,
  );
  console.log(
    `Catálogo grande (${catalogServices} servicios): /${CATALOG.slug}, panel con ${CATALOG.owner.email} / ${CATALOG.password}`,
  );
  console.log(
    `Canchas: /${COURTS.slug}, panel con ${COURTS.owner.email} / ${COURTS.password}`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
