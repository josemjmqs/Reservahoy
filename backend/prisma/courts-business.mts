// Negocio de canchas (rubro COURTS) para probar en local cómo se ve
// Reservahoy cuando lo que se reserva es una cancha: los dueños no atienden
// (bookable: false) y las canchas son miembros sin cuenta. Solo lo crea el
// seed local (prisma/seed.mts), nunca la demo de producción. Tiene 10 canchas
// y reservas de ayer a cuatro días más, para mostrar cómo se ve un club grande.
//
// Panel: canchas@reservahoy.local / demo1234 (y marcela@reservahoy.local, una
// encargada que entra como segunda dueña, como hoy deja una invitación) ·
// página pública: /demo-canchas
import type { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { DateTime } from 'luxon';
import { removeBusiness, TZ, type BusinessSpec } from './demo-business.mts';

export const COURTS: BusinessSpec = {
  slug: 'demo-canchas',
  demo: false,
  owner: { email: 'canchas@reservahoy.local', name: 'Pedro Muñoz' },
  // La encargada: con cuenta, sin atender
  staff: { email: 'marcela@reservahoy.local', name: 'Marcela Soto' },
  password: 'demo1234',
  bookingsToday: false,
};

// Cada cancha con los arriendos que ofrece (por nombre)
const FUTBOLITO = ['Futbolito 1 hora', 'Futbolito 1 hora y media'];
const COURT_RENTALS: [string, string[]][] = [
  ...[1, 2, 3, 4, 5, 6].map((n): [string, string[]] => [`Cancha ${n}`, FUTBOLITO]),
  ['Cancha 7 (techada)', FUTBOLITO],
  ['Cancha 8 (techada)', FUTBOLITO],
  ['Cancha 9 (fútbol 7)', ['Fútbol 7 1 hora']],
  ['Cancha 10 (fútbol 7)', ['Fútbol 7 1 hora']],
];

// nombre, categoría, minutos y precio
const RENTALS: [string, string, number, number][] = [
  ['Futbolito 1 hora', 'Futbolito', 60, 30000],
  ['Futbolito 1 hora y media', 'Futbolito', 90, 42000],
  ['Fútbol 7 1 hora', 'Fútbol 7', 60, 45000],
];

export async function createCourtsBusiness(prisma: PrismaClient) {
  await removeBusiness(prisma, COURTS);
  const password = await bcrypt.hash(COURTS.password!, 10);
  const users = await Promise.all(
    [COURTS.owner, COURTS.staff].map(({ email, name }) =>
      prisma.user.create({
        data: { email, name, password, emailVerifiedAt: new Date() },
      }),
    ),
  );

  const { id: businessId } = await prisma.business.create({
    data: {
      name: 'Complejo Deportivo El Golazo',
      slug: COURTS.slug,
      kind: 'COURTS',
      phone: '+56 9 7654 3210',
      address: 'Av. Departamental 1200, La Florida',
    },
  });

  // Las dos personas son dueñas y no atienden
  for (const [i, user] of users.entries()) {
    await prisma.member.create({
      data: {
        role: 'OWNER',
        bookable: false,
        newBookingsScope: i === 0 ? 'ALL' : 'NONE',
        displayName: user.name.split(' ')[0],
        userId: user.id,
        businessId,
      },
    });
  }

  const serviceIds = new Map<string, string>();
  for (const [position, [name, category, durationMin, price]] of RENTALS.entries()) {
    const { id } = await prisma.service.create({
      data: { name, category, durationMin, price, position, businessId },
    });
    serviceIds.set(name, id);
  }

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
    // Las reservas son del arriendo de 1 hora de cada cancha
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
