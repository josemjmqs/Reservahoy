// Negocio de canchas (rubro COURTS): lo que se reserva es una cancha, los
// dueños no atienden (bookable: false) y las canchas son miembros sin cuenta.
// Tiene 11 canchas y reservas de ayer a cuatro días más, para mostrar cómo se
// ve un club grande. Con él se arman dos negocios:
// - la demo de producción (/demo-canchas, prisma/demos.mts): el dueño y una
//   encargada de recepción, de solo lectura
// - uno local para probar (prisma/seed.mts): panel canchas@reservahoy.local /
//   demo1234 (y marcela@reservahoy.local, una encargada que entra como
//   segunda dueña, como hoy deja una invitación) · página pública
//   /ejemplo-canchas
import type { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { DateTime } from 'luxon';
import { DEMO_SLUGS } from '../src/business/demos.ts';
import { TZ, type BusinessSpec } from './demo-business.mts';

export const COURTS: BusinessSpec = {
  slug: 'ejemplo-canchas',
  demo: false,
  owner: { email: 'canchas@reservahoy.local', name: 'Pedro Muñoz' },
  // La encargada: con cuenta, sin atender
  staff: { email: 'marcela@reservahoy.local', name: 'Marcela Soto' },
  staffRole: 'OWNER',
  password: 'demo1234',
  bookingsToday: false,
};

export const COURTS_DEMO: BusinessSpec = {
  slug: DEMO_SLUGS.COURTS,
  demo: true,
  name: 'Complejo Deportivo Demo',
  owner: { email: 'dueno@canchas.demo.reservahoy.cl', name: 'Pedro Muñoz' },
  staff: { email: 'recepcion@canchas.demo.reservahoy.cl', name: 'Marcela Soto' },
  staffRole: 'RECEPTION',
  password: null,
  bookingsToday: true,
};

// Cada cancha con los arriendos que ofrece (por nombre): seis de pasto
// sintético, cuatro de pasto natural y una más grande de fútbol 9
const COURT_RENTALS: [string, string[]][] = [
  ...[1, 2, 3, 4, 5, 6].map((n): [string, string[]] => [
    `Cancha ${n} (sintético)`,
    ['Futbolito sintético'],
  ]),
  ...[7, 8, 9, 10].map((n): [string, string[]] => [
    `Cancha ${n} (pasto)`,
    ['Futbolito pasto'],
  ]),
  ['Cancha 11 (fútbol 9)', ['Fútbol 9']],
];

// nombre, minutos y precio. Todos en la categoría Canchas, que en la página
// pública de la demo parte abierta, con Implementos (los productos) al lado
const RENTALS_CATEGORY = 'Canchas';
const RENTALS: [string, number, number][] = [
  ['Futbolito sintético', 60, 30000],
  ['Futbolito pasto', 60, 35000],
  ['Fútbol 9', 60, 60000],
];

// Lo que se lleva con la cancha (docs/plan-productos.md): se arrienda, pero es
// un producto y no un arriendo, porque no ocupa una cancha. nombre, precio y
// descripción, todos en la categoría Implementos. El panel los muestra; la
// página pública de una demo los muestra para ver, sin poder sumarlos, hasta
// que los clientes puedan sumarlos a su reserva (PR 2e del plan)
const EXTRAS_CATEGORY = 'Implementos';
const EXTRAS: [string, number, string][] = [
  ['Arriendo de pelota', 2000, 'Se entrega al llegar y se devuelve al terminar'],
  ['Arriendo de petos', 3000, 'Juego de 7 petos'],
  ['Arriendo de canilleras', 1500, 'Un par, en tallas de niño y adulto'],
  ['Arriendo de guantes de arquero', 2000, 'Un par'],
  ['Pelota de fútbol', 15000, 'Pelota nueva, número 5, para llevar'],
];

export async function createCourtsBusiness(
  prisma: PrismaClient,
  spec: BusinessSpec,
) {
  // Sin contraseña: una al azar que nadie conoce
  const password = await bcrypt.hash(
    spec.password ?? randomBytes(32).toString('hex'),
    10,
  );
  const users = await Promise.all(
    [spec.owner, spec.staff].map(({ email, name }) =>
      prisma.user.create({
        data: { email, name, password, emailVerifiedAt: new Date() },
      }),
    ),
  );

  const { id: businessId } = await prisma.business.create({
    data: {
      name: spec.name ?? 'Complejo Deportivo El Golazo',
      slug: spec.slug,
      kind: 'COURTS',
      demo: spec.demo,
      phone: '+56 9 7654 3210',
      address: 'Av. Departamental 1200, La Florida',
      // Usuario ficticio, para que la página muestre el enlace a Instagram
      instagram: 'complejo.deportivo.demo',
      // Estilo Portada con una foto de una cancha de logo, que cubre la
      // pantalla con el nombre y el contacto encima. Las dos versiones (el recorte cuadrado del estilo clásico y el
      // original) están en frontend/public/seed/canchas y se ven como las
      // fotos de los cortes (prisma/demo-business.mts): en local con
      // R2_PUBLIC_URL=http://localhost:3001 y en producción las sube el
      // workflow de la demo. La clave seed/ no es del negocio: borrarlo no
      // la saca del bucket (storage/business-images.ts)
      // Foto de Unsplash (licencia de Unsplash, uso libre) de Izuddin Helmi
      // Adnan: una cancha vista desde arriba de noche. El original va girado a
      // lo ancho y en una franja de 2,8:1 (la Portada la recorta para llenar
      // la pantalla, centrada); el recorte cuadrado es el círculo central
      publicStyle: 'COVER',
      logoKey: 'seed/canchas/logo.webp',
      logoFullKey: 'seed/canchas/logo-full.webp',
    },
  });

  // Ninguna de las dos atiende: el dueño y la encargada (segunda dueña o
  // recepción, según spec.staffRole)
  for (const [i, user] of users.entries()) {
    await prisma.member.create({
      data: {
        role: i === 0 ? 'OWNER' : (spec.staffRole ?? 'OWNER'),
        bookable: false,
        newBookingsScope: i === 0 ? 'ALL' : 'NONE',
        displayName: user.name.split(' ')[0],
        userId: user.id,
        businessId,
      },
    });
  }

  const serviceIds = new Map<string, string>();
  for (const [position, [name, durationMin, price]] of RENTALS.entries()) {
    const { id } = await prisma.service.create({
      data: {
        name,
        durationMin,
        price,
        position,
        category: RENTALS_CATEGORY,
        businessId,
      },
    });
    serviceIds.set(name, id);
  }

  await prisma.product.createMany({
    data: EXTRAS.map(([name, price, description], position) => ({
      name,
      price,
      description,
      category: EXTRAS_CATEGORY,
      position,
      businessId,
    })),
  });

  // Todos los días de 09:00 a 23:00 (todavía no se puede cerrar pasada la
  // medianoche: docs/tipos-de-negocio.md, "Fuera del rubro")
  const courts: { memberId: string; rental: string }[] = [];
  for (const [displayName, rentals] of COURT_RENTALS) {
    const { id: memberId } = await prisma.member.create({
      data: {
        role: 'STAFF',
        displayName,
        businessId,
        services: {
          create: rentals.map((name) => ({ serviceId: serviceIds.get(name)! })),
        },
      },
    });
    await prisma.workingHours.createMany({
      data: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        opensAt: '09:00',
        closesAt: '23:00',
        memberId,
      })),
    });
    // Las reservas son del arriendo de cada cancha
    courts.push({ memberId, rental: rentals[0] });
  }

  // nombre y correo de quien arrienda (ficticios)
  const customerRows: [string, string][] = [
    ['Tomás Rojas', 'tomas@ejemplo.cl'],
    ['Ignacio Fuentes', 'ignacio@ejemplo.cl'],
    ['Catalina Vega', 'catalina@ejemplo.cl'],
    ['Sebastián Araya', 'sebastian@ejemplo.cl'],
    ['Antonia Reyes', 'antonia@ejemplo.cl'],
    ['Martín Castro', 'martin@ejemplo.cl'],
    ['Joaquín Herrera', 'joaquin@ejemplo.cl'],
    ['Florencia Silva', 'florencia@ejemplo.cl'],
  ];
  const customers = await Promise.all(
    customerRows.map(([name, email]) =>
      prisma.customer.create({ data: { name, email, businessId } }),
    ),
  );

  // De ayer a cuatro días más: casi llenas de 19:00 a 23:00 y algunas en la
  // tarde, repartidas sin un patrón obvio entre las canchas. Ayer quedan
  // jugadas (alguna sin presentarse) y hoy en adelante, confirmadas
  const today = DateTime.now().setZone(TZ).startOf('day');
  const hours = [16, 17, 18, 19, 20, 21, 22];
  for (let offset = -1; offset <= 4; offset++) {
    const day = today.plus({ days: offset });
    for (const [i, court] of courts.entries()) {
      for (const hour of hours) {
        const seed = (i * 7 + hour * 3 + offset * 5) % 10;
        // En la noche se ocupa 7 de cada 10; en la tarde, 3 de cada 10
        if (seed >= (hour >= 19 ? 7 : 3)) continue;
        const start = day.set({ hour });
        const status =
          offset < 0 ? (seed === 0 ? 'NO_SHOW' : 'COMPLETED') : 'CONFIRMED';
        await prisma.booking.create({
          data: {
            startsAt: start.toJSDate(),
            endsAt: start.plus({ hours: 1 }).toJSDate(),
            status,
            businessId,
            memberId: court.memberId,
            customerId: customers[(i + hour + offset + 8) % customers.length].id,
            items: {
              create: { serviceId: serviceIds.get(court.rental)!, position: 0 },
            },
          },
        });
      }
    }
  }
}
