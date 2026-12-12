// Negocio de canchas (rubro COURTS) para probar en local cómo se ve
// Reservahoy cuando lo que se reserva es una cancha: los dueños no atienden
// (bookable: false) y las canchas son miembros sin cuenta. Solo lo crea el
// seed local (prisma/seed.mts), nunca la demo de producción.
//
// Panel: canchas@reservahoy.local / demo1234 (y marcela@reservahoy.local, una
// encargada que entra como segunda dueña, como hoy deja una invitación) ·
// página pública: /demo-canchas
import type { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { removeBusiness, type BusinessSpec } from './demo-business.mts';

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
const COURT_RENTALS: [string, string[]][] = [
  ['Cancha 1', ['Futbolito 1 hora', 'Futbolito 1 hora y media']],
  ['Cancha 2', ['Futbolito 1 hora', 'Futbolito 1 hora y media']],
  ['Cancha 3 (techada)', ['Fútbol 7 1 hora']],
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
  }
}
