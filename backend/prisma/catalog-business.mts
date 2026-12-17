// Negocio con un catálogo grande (un centro estético con muchas categorías,
// subcategorías a varios niveles y más de cien servicios) para probar cómo se
// ve la página pública cuando hay mucho que mostrar. Solo lo crea el seed
// local (prisma/seed.mts), nunca la demo de producción.
//
// Panel: catalogo@reservahoy.local / demo1234 · página pública: /demo-catalogo
import type { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { removeBusiness, type BusinessSpec } from './demo-business.mts';

export const CATALOG: BusinessSpec = {
  slug: 'demo-catalogo',
  demo: false,
  owner: { email: 'catalogo@reservahoy.local', name: 'Antonia Vidal' },
  staff: { email: 'sofia@reservahoy.local', name: 'Sofía Castro' },
  password: 'demo1234',
  bookingsToday: false,
};

// nombre, minutos de atención, precio (null: sin precio) y descripción (opcional)
type Row = [string, number, number | null, string?];

// Cada grupo es un camino (categoría y subcategorías) con sus servicios. Los
// servicios quedan en este orden, y las categorías y subcategorías salen en el
// orden de su primer servicio. Hay de todo a propósito: categorías sin
// subcategorías, otras con servicios propios y subcategorías a la vez, caminos
// de cuatro niveles, nombres largos, servicios con y sin descripción, y uno sin
// categoría
const GROUPS: { path: string[]; services: Row[] }[] = [
  {
    path: ['Peluquería'],
    services: [
      ['Lavado y secado', 30, 9000],
      ['Evaluación de color', 15, null, 'Revisamos tu pelo y te recomendamos el tratamiento y el tono.'],
    ],
  },
  {
    path: ['Peluquería', 'Cortes', 'Mujer'],
    services: [
      ['Corte bob', 60, 20000, 'Recto, a la altura de la mandíbula o del mentón. Incluye lavado y secado.'],
      ['Corte en capas', 60, 22000, 'Para pelo largo: capas que dan movimiento y quitan peso.'],
      ['Corte pixie', 45, 18000],
      ['Despunte', 30, 12000],
      ['Chasquilla', 15, 5000],
    ],
  },
  {
    path: ['Peluquería', 'Cortes', 'Hombre'],
    services: [
      ['Degradado', 45, 14000, 'Máquina a los costados que se funde con el largo de arriba.'],
      ['Pompadour', 50, 16000],
      ['Rapado', 20, 8000],
      ['Corte clásico a tijera', 40, 13000],
    ],
  },
  {
    path: ['Peluquería', 'Cortes', 'Niños y niñas'],
    services: [
      ['Corte infantil (hasta 10 años)', 30, 9000],
      ['Corte infantil con diseño', 40, 11000],
    ],
  },
  {
    path: ['Peluquería', 'Color', 'Tintura'],
    services: [
      ['Tintura de raíz', 60, 25000],
      ['Tintura completa pelo corto', 90, 32000],
      ['Tintura completa pelo largo', 120, 42000],
    ],
  },
  {
    path: ['Peluquería', 'Color', 'Mechas', 'Balayage'],
    services: [
      ['Balayage pelo corto', 150, 55000],
      ['Balayage pelo medio', 180, 65000],
      ['Balayage pelo largo', 210, 80000, 'Incluye matiz, tratamiento y brushing. Puede tomar más de 3 horas.'],
    ],
  },
  {
    path: ['Peluquería', 'Color', 'Mechas', 'Babylights'],
    services: [
      ['Babylights', 180, 70000],
      ['Reflejos con gorro', 90, 35000],
    ],
  },
  {
    path: ['Peluquería', 'Color', 'Decoloración'],
    services: [
      ['Decoloración global', 180, 75000],
      ['Baño de color o matiz', 45, 18000],
    ],
  },
  {
    path: ['Peluquería', 'Tratamientos capilares'],
    services: [
      ['Keratina', 150, 60000, 'Alisa y quita el frizz por 3 a 4 meses.'],
      ['Botox capilar', 90, 40000],
      ['Hidratación profunda', 45, 18000],
      ['Alisado permanente japonés', 240, 95000],
    ],
  },
  {
    path: ['Peluquería', 'Peinados'],
    services: [
      ['Brushing', 40, 15000],
      ['Ondas con plancha o tenaza', 45, 18000],
      ['Peinado de fiesta', 60, 30000],
      ['Peinado de novia (con prueba)', 120, 70000],
      ['Trenzas', 45, 20000],
    ],
  },
  {
    path: ['Barbería'],
    services: [
      ['Perfilado de barba', 30, 8000],
      ['Afeitado clásico con toalla caliente', 40, 12000, 'Con navaja, toalla caliente y bálsamo.'],
      ['Corte y barba', 60, 20000],
      ['Diseño de barba', 30, 10000],
      ['Teñido de barba', 30, 12000],
    ],
  },
  {
    path: ['Uñas', 'Manos'],
    services: [
      ['Manicure tradicional', 40, 10000],
      ['Esmaltado permanente', 60, 16000],
      ['Retiro de esmaltado permanente', 20, 5000],
    ],
  },
  {
    path: ['Uñas', 'Manos', 'Acrílicas'],
    services: [
      ['Set completo de acrílicas', 120, 30000],
      ['Relleno de acrílicas', 90, 22000],
      ['Retiro de acrílicas', 40, 8000],
    ],
  },
  {
    path: ['Uñas', 'Manos', 'Polygel'],
    services: [
      ['Set completo de polygel', 105, 28000],
      ['Relleno de polygel', 80, 20000],
    ],
  },
  {
    path: ['Uñas', 'Pies'],
    services: [
      ['Pedicure tradicional', 50, 14000],
      ['Pedicure spa', 75, 22000, 'Con exfoliación, mascarilla y masaje de pies.'],
      ['Esmaltado permanente en pies', 45, 13000],
    ],
  },
  {
    path: ['Uñas', 'Nail art'],
    services: [
      ['Diseño a mano alzada (por uña)', 10, 1500],
      ['Francesa', 20, 5000],
      ['Encapsulado', 30, 8000],
    ],
  },
  {
    path: ['Depilación', 'Cera', 'Mujer', 'Rostro'],
    services: [
      ['Bozo', 10, 4000],
      ['Mentón', 10, 4000],
      ['Rostro completo', 30, 12000],
    ],
  },
  {
    path: ['Depilación', 'Cera', 'Mujer', 'Cuerpo'],
    services: [
      ['Axilas', 15, 6000],
      ['Media pierna', 30, 10000],
      ['Pierna completa', 45, 16000],
      ['Rebaje', 20, 9000],
      ['Brasileño', 40, 15000],
      ['Glúteos', 20, 8000],
      ['Brazos', 30, 10000],
    ],
  },
  {
    path: ['Depilación', 'Cera', 'Hombre'],
    services: [
      ['Espalda', 40, 15000],
      ['Pecho', 30, 12000],
      ['Abdomen', 20, 9000],
      ['Hombros', 15, 7000],
    ],
  },
  {
    path: ['Depilación', 'Láser', 'Zonas pequeñas'],
    services: [
      ['Axilas láser (por sesión)', 15, 20000],
      ['Bozo láser (por sesión)', 10, 15000],
      ['Línea alba láser', 10, 15000],
    ],
  },
  {
    path: ['Depilación', 'Láser', 'Zonas grandes'],
    services: [
      ['Piernas completas láser', 60, 60000],
      ['Espalda completa láser', 45, 55000],
      ['Brazos completos láser', 40, 45000],
    ],
  },
  {
    path: ['Depilación', 'Láser', 'Packs'],
    services: [
      ['Pack axilas y rebaje', 30, 35000, 'Dos zonas en la misma sesión. Se recomiendan 6 a 8 sesiones.'],
      ['Pack cuerpo completo', 120, 120000],
    ],
  },
  {
    path: ['Cejas y pestañas', 'Cejas'],
    services: [
      ['Diseño de cejas', 30, 9000],
      ['Laminado de cejas', 45, 18000],
      ['Henna en cejas', 40, 14000],
      ['Microblading', 150, 120000, 'Pelo a pelo con pigmento semipermanente. Incluye un retoque al mes.'],
      ['Retoque de microblading', 90, 50000],
    ],
  },
  {
    path: ['Cejas y pestañas', 'Pestañas'],
    services: [
      ['Lifting de pestañas', 60, 22000],
      ['Tinte de pestañas', 20, 8000],
      ['Extensiones pelo a pelo', 120, 35000],
      ['Extensiones volumen ruso', 150, 45000],
      ['Relleno de extensiones', 75, 22000],
    ],
  },
  {
    path: ['Faciales'],
    services: [
      ['Limpieza facial profunda', 75, 30000, 'Extracción, mascarilla según tu piel e hidratación.'],
      ['Hidratación facial', 45, 22000],
      ['Peeling químico', 45, 35000],
      ['Microneedling (dermapen)', 60, 55000],
      ['Radiofrecuencia facial', 45, 30000],
      ['Tratamiento antiacné', 60, 32000],
      ['Masaje facial', 30, 15000],
    ],
  },
  {
    path: ['Masajes y tratamientos corporales', 'Masajes'],
    services: [
      ['Masaje relajante 60 minutos', 60, 30000],
      ['Masaje relajante 90 minutos', 90, 42000],
      ['Masaje descontracturante', 60, 35000],
      ['Masaje con piedras calientes', 75, 40000],
      ['Drenaje linfático', 60, 35000],
      ['Masaje prenatal', 60, 35000, 'Desde el segundo trimestre, en posición lateral.'],
      ['Reflexología podal', 45, 25000],
    ],
  },
  {
    path: ['Masajes y tratamientos corporales', 'Reductivos'],
    services: [
      ['Maderoterapia', 60, 30000],
      ['Cavitación', 45, 28000],
      ['Lipoláser', 45, 30000],
      ['Presoterapia', 40, 20000],
    ],
  },
  {
    path: ['Maquillaje'],
    services: [
      ['Maquillaje social', 60, 30000],
      ['Maquillaje de novia', 90, 60000],
      ['Prueba de maquillaje de novia', 75, 30000],
      ['Clase de automaquillaje', 120, 45000],
    ],
  },
  {
    // sin categoría: en la página pública sale en "Otros", al final
    path: [],
    services: [['Asesoría de imagen', 60, 35000]],
  },
];

// Fotos de los cortes del seed (frontend/public/seed/cortes, créditos en
// demo-business.mts): se ven en local con R2_PUBLIC_URL=http://localhost:3001
// Productos (docs/plan-productos.md, 2e-3) que los clientes suman a su
// reserva: después de las categorías de servicios, con subcategorías a dos
// niveles, uno con servicios propios y subcategorías a la vez (en la página
// pública van en "Otros") y uno sin categoría (en "Productos"). camino,
// nombre, precio y descripción (opcional)
const PRODUCTS: [string[], string, number, string?][] = [
  [
    ['Cuidado en casa', 'Rostro'],
    'Limpiador facial',
    14990,
    '150 ml. Piel mixta a grasa',
  ],
  [['Cuidado en casa', 'Rostro'], 'Sérum de vitamina C', 24990, '30 ml'],
  [['Cuidado en casa', 'Rostro'], 'Protector solar FPS 50', 18990],
  [['Cuidado en casa', 'Cuerpo'], 'Crema reafirmante', 21990, '200 ml'],
  [['Cuidado en casa', 'Cuerpo', 'Exfoliantes'], 'Exfoliante de café', 12990],
  [['Cuidado en casa'], 'Neceser de viaje', 9990, 'Con frascos de 50 ml'],
  [
    ['Cuidado de uñas'],
    'Esmalte semipermanente',
    7990,
    'Colores de temporada',
  ],
  [['Cuidado de uñas'], 'Aceite de cutículas', 5990],
  [
    [],
    'Tarjeta de regalo',
    20000,
    'Para cualquier servicio del centro',
  ],
];

const PHOTOS: Record<string, string> = {
  'Corte bob': 'bob',
  'Corte en capas': 'capas',
  Degradado: 'degradado',
  Pompadour: 'pompadour',
  Rapado: 'rapado',
};

export async function createCatalogBusiness(prisma: PrismaClient) {
  await removeBusiness(prisma, CATALOG);
  const password = await bcrypt.hash(CATALOG.password!, 10);
  const [ownerUser, staffUser] = await Promise.all(
    [CATALOG.owner, CATALOG.staff].map(({ email, name }) =>
      prisma.user.create({
        data: { email, name, password, emailVerifiedAt: new Date() },
      }),
    ),
  );

  const business = await prisma.business.create({
    data: {
      name: 'Centro Estético Catálogo',
      slug: CATALOG.slug,
      kind: 'BEAUTY',
      phone: '+56 9 8765 1234',
      address: 'Av. Apoquindo 4500, Las Condes',
      instagram: 'centro.estetico.demo',
    },
  });
  const businessId = business.id;

  const owner = await prisma.member.create({
    data: {
      role: 'OWNER',
      newBookingsScope: 'ALL',
      displayName: CATALOG.owner.name.split(' ')[0],
      userId: ownerUser.id,
      businessId,
    },
  });
  const staff = await prisma.member.create({
    data: {
      role: 'STAFF',
      displayName: CATALOG.staff.name.split(' ')[0],
      userId: staffUser.id,
      businessId,
    },
  });
  const memberIds = [owner.id, staff.id];

  let position = 0;
  for (const { path, services } of GROUPS) {
    const [category = null, ...subcategories] = path;
    for (const [name, durationMin, price, description] of services) {
      await prisma.service.create({
        data: {
          name,
          durationMin,
          price,
          description,
          category,
          subcategories,
          imageKey: PHOTOS[name] && `seed/cortes/${PHOTOS[name]}.webp`,
          businessId,
          position: position++,
          members: { create: memberIds.map((memberId) => ({ memberId })) },
        },
      });
    }
  }

  await prisma.product.createMany({
    data: PRODUCTS.map(([path, name, price, description], i) => {
      const [category = null, ...subcategories] = path;
      return {
        name,
        price,
        description,
        category,
        subcategories,
        businessId,
        position: i,
      };
    }),
  });

  // Lunes a sábado 10:00–19:00 con almuerzo de 14:00 a 15:00
  for (const memberId of memberIds) {
    await prisma.workingHours.createMany({
      data: [1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        opensAt: '10:00',
        closesAt: '19:00',
        breakStartsAt: '14:00',
        breakEndsAt: '15:00',
        memberId,
      })),
    });
  }

  return position;
}
