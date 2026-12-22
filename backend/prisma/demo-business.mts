// Negocio de ejemplo (una peluquería con equipo, servicios, horarios y reservas
// alrededor de hoy) que usan el seed local (prisma/seed.mts) y la demo de
// producción (prisma/demo.mts). Se puede crear varias veces: primero se borra
// el anterior con el mismo slug y los mismos correos.
import type { PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { DateTime } from 'luxon';
import { deleteBusiness } from '../src/business/business-deletion.ts';
import { DEMO_SLUGS } from '../src/business/demos.ts';

export const TZ = 'America/Santiago';

export interface BusinessSpec {
  slug: string;
  // Negocio de demostración: solo lectura y sin reservas públicas
  demo: boolean;
  // Si cambia el nombre que trae el armado del negocio
  name?: string;
  owner: { email: string; name: string };
  // La segunda cuenta: un profesional, salvo que diga otro rol
  staff: { email: string; name: string };
  staffRole?: 'OWNER' | 'STAFF' | 'RECEPTION';
  // Sin contraseña (null), las cuentas no pueden iniciar sesión con el formulario
  password: string | null;
  bookingsToday: boolean;
  // Solo en la peluquería: deja nada más que "Corte de pelo" y "Perfilado de
  // barba", sin categorías ni los tipos de corte con foto
  basicServices?: boolean;
  // Solo en la peluquería: el estilo de su página pública (sin él, Clásico)
  publicStyle?: 'CLASSIC' | 'SHOWCASE' | 'COVER';
}

// La demo de peluquería de producción: reservahoy.cl/demo. Las de los demás
// rubros, en prisma/demos.mts
export const DEMO: BusinessSpec = {
  slug: DEMO_SLUGS.HAIR,
  demo: true,
  owner: { email: 'duena@demo.reservahoy.cl', name: 'Camila Rojas' },
  staff: { email: 'profesional@demo.reservahoy.cl', name: 'Diego Fuentes' },
  password: null,
  bookingsToday: true,
  basicServices: true,
  // Vitrina: sin la franja de color arriba
  publicStyle: 'SHOWCASE',
};

export async function removeBusiness(prisma: PrismaClient, spec: BusinessSpec) {
  const business = await prisma.business.findUnique({
    where: { slug: spec.slug },
  });
  // Lo mismo que al cerrar un negocio real (también se lleva sus cuentas).
  // Las fotos de la demo se suben con una clave fija y se reemplazan: no se
  // borran de R2
  if (business) await deleteBusiness(prisma, business.id);
  // Cuentas con estos correos que hayan quedado sin el negocio
  for (const { email } of [spec.owner, spec.staff]) {
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) continue;
    await prisma.passwordResetToken.deleteMany({ where: { userId: user.id } });
    await prisma.emailVerificationToken.deleteMany({
      where: { userId: user.id },
    });
    await prisma.member.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
}

// La demo de producción nunca debe borrar un negocio o una cuenta reales: si
// el slug o los correos ya son de algo que no es la demo, se detiene
export async function assertOnlyDemoData(
  prisma: PrismaClient,
  spec: BusinessSpec,
) {
  const business = await prisma.business.findUnique({
    where: { slug: spec.slug },
  });
  if (business && !business.demo) {
    throw new Error(
      `El slug "${spec.slug}" es de un negocio que no es la demo: no se toca`,
    );
  }
  for (const { email } of [spec.owner, spec.staff]) {
    const user = await prisma.user.findUnique({
      where: { email },
      include: { members: { include: { business: true } } },
    });
    if (user?.members.some((m) => !m.business.demo)) {
      throw new Error(`${email} pertenece a un negocio que no es la demo: no se toca`);
    }
  }
}

// El n-ésimo día hábil (lunes a sábado) desde hoy; negativo hacia atrás
function workday(n: number) {
  let day = DateTime.now().setZone(TZ).startOf('day');
  const step = n < 0 ? -1 : 1;
  for (let left = Math.abs(n); left > 0;) {
    day = day.plus({ days: step });
    if (day.weekday !== 7) left--;
  }
  return day;
}

export async function createBusiness(prisma: PrismaClient, spec: BusinessSpec) {
  // Sin contraseña: una al azar que nadie conoce
  const password = await bcrypt.hash(
    spec.password ?? randomBytes(32).toString('hex'),
    10,
  );
  const user = await prisma.user.create({
    data: {
      email: spec.owner.email,
      name: spec.owner.name,
      password,
      emailVerifiedAt: new Date(),
    },
  });
  // Profesional con cuenta: solo ve y cambia lo suyo (pruebas de permisos STAFF)
  const staffUser = await prisma.user.create({
    data: {
      email: spec.staff.email,
      name: spec.staff.name,
      password,
      emailVerifiedAt: new Date(),
    },
  });

  const business = await prisma.business.create({
    data: {
      name: spec.name ?? 'Peluquería Demo',
      slug: spec.slug,
      kind: 'HAIR',
      demo: spec.demo,
      publicStyle: spec.publicStyle,
      phone: '+56 9 1234 5678',
      address: 'Av. Providencia 1234, Providencia',
    },
  });
  const businessId = business.id;

  const camila = await prisma.member.create({
    data: {
      role: 'OWNER',
      newBookingsScope: 'ALL',
      displayName: spec.owner.name.split(' ')[0],
      userId: user.id,
      businessId,
    },
  });
  const diego = await prisma.member.create({
    data: {
      role: 'STAFF',
      displayName: spec.staff.name.split(' ')[0],
      userId: staffUser.id,
      businessId,
    },
  });

  // En el orden en que se crean (el dueño puede cambiarlo en el panel)
  let position = 0;
  const service = (
    name: string,
    durationMin: number,
    price: number,
    // la categoría y, si tiene, sus subcategorías: ['Cortes', 'Corto'] ([]:
    // sin categoría)
    [category, ...subcategories]: string[],
    memberIds: string[],
    extra: { description?: string; imageKey?: string } = {},
  ) =>
    prisma.service.create({
      data: {
        name,
        durationMin,
        price,
        category,
        subcategories,
        businessId,
        position: position++,
        ...extra,
        members: { create: memberIds.map((memberId) => ({ memberId })) },
      },
    });

  // Las categorías salen en el orden de su primer servicio: Cortes, Pelo y
  // Barba. Con solo los básicos no hay categorías: los dos quedan a la vista
  const CUTS = 'Cortes';
  const corte = await service(
    'Corte de pelo',
    45,
    12000,
    spec.basicServices ? [] : [CUTS],
    [camila.id, diego.id],
    { description: 'A tijera o máquina, a tu gusto.' },
  );
  const color = spec.basicServices
    ? null
    : await service('Color completo', 90, 35000, ['Pelo'], [camila.id]);
  const lavado = spec.basicServices
    ? null
    : await service('Lavado y peinado', 30, 10000, ['Pelo'], [camila.id]);
  const barba = await service(
    'Perfilado de barba',
    30,
    8000,
    spec.basicServices ? [] : ['Barba'],
    [camila.id, diego.id],
  );

  // Estilos de corte con foto, en Cortes después del corte genérico (que va
  // sin foto), separados por largo en las subcategorías Corto y "Medio y
  // largo". Las fotos están en frontend/public/seed/cortes:
  // la API arma la URL con R2_PUBLIC_URL, así que en local se ven con
  // R2_PUBLIC_URL=http://localhost:3001 (sin esa variable, los servicios quedan
  // sin foto) y el workflow de la demo las sube al bucket.
  // Fotos de Unsplash (licencia de Unsplash, uso libre): degradado, Amritpal
  // Singh; pompadour, Ahmad Ebadi; rapado, Mitchell Orr; bob, Lu; capas,
  // "Jessie Dee" Dabrowski
  if (!spec.basicServices) {
    const photo = (file: string) => `seed/cortes/${file}.webp`;
    await service('Degradado', 45, 14000, [CUTS, 'Corto'], [camila.id, diego.id], {
      description:
        'Máquina a los costados que se funde con el largo de arriba. Puede llevar un diseño con navaja.',
      imageKey: photo('degradado'),
    });
    await service('Pompadour', 50, 16000, [CUTS, 'Corto'], [camila.id, diego.id], {
      description:
        'Volumen hacia atrás arriba y costados cortos. Incluye el peinado con cera o pomada.',
      imageKey: photo('pompadour'),
    });
    await service('Rapado', 20, 8000, [CUTS, 'Corto'], [camila.id, diego.id], {
      description: 'Todo a máquina, al mismo largo o con un leve degradado en la nuca.',
      imageKey: photo('rapado'),
    });
    await service('Corte bob', 60, 20000, [CUTS, 'Medio y largo'], [camila.id], {
      description:
        'Recto, a la altura de la mandíbula o del mentón. Incluye lavado y secado.',
      imageKey: photo('bob'),
    });
    await service('Corte en capas', 60, 22000, [CUTS, 'Medio y largo'], [camila.id], {
      description:
        'Para pelo largo: capas que dan movimiento y quitan peso. Incluye lavado y secado.',
      imageKey: photo('capas'),
    });
  }

  // Lunes a viernes 10:00–19:00 y sábado 10:00–14:00 para ambos
  for (const memberId of [camila.id, diego.id]) {
    await prisma.workingHours.createMany({
      data: [1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        opensAt: '10:00',
        closesAt: weekday === 6 ? '14:00' : '19:00',
        memberId,
      })),
    });
  }

  // nombre, correo y teléfono (opcional)
  const customerRows: [string, string, string | null][] = [
    ['Valentina Muñoz', 'valentina@ejemplo.cl', '+56 9 8765 4321'],
    ['Matías González', 'matias@ejemplo.cl', null],
    ['Fernanda Soto', 'fernanda@ejemplo.cl', '+56 9 5555 1234'],
    ['Benjamín Díaz', 'benjamin@ejemplo.cl', null],
    ['Josefa Pérez', 'josefa@ejemplo.cl', '+56 9 4444 9876'],
  ];
  const customers = await Promise.all(
    customerRows.map(([name, email, phone]) =>
      prisma.customer.create({ data: { name, email, phone, businessId } }),
    ),
  );

  type Status = 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';
  const book = (
    day: DateTime,
    time: string,
    memberId: string,
    customer: number,
    services: { id: string; durationMin: number }[],
    status: Status = 'CONFIRMED',
  ) => {
    const [hour, minute] = time.split(':').map(Number);
    const start = day.set({ hour, minute });
    const minutes = services.reduce((sum, s) => sum + s.durationMin, 0);
    return prisma.booking.create({
      data: {
        startsAt: start.toJSDate(),
        endsAt: start.plus({ minutes }).toJSDate(),
        status,
        businessId,
        memberId,
        customerId: customers[customer].id,
        items: {
          create: services.map((s, position) => ({
            serviceId: s.id,
            position,
          })),
        },
      },
    });
  };

  const yesterday = workday(-1);
  await book(yesterday, '10:00', camila.id, 0, [corte], 'COMPLETED');
  await book(yesterday, '12:00', diego.id, 1, [barba], 'NO_SHOW');

  if (spec.bookingsToday) {
    const today = DateTime.now().setZone(TZ).startOf('day');
    await book(today, '11:00', camila.id, 2, [corte, lavado ?? barba]);
    await book(today, '16:30', diego.id, 3, [barba], 'PENDING');
  }

  const next = workday(1);
  await book(next, '10:00', camila.id, 2, [corte, barba]);
  await book(next, '11:00', diego.id, 3, [corte]);
  await book(next, '15:00', camila.id, 4, [color ?? corte], 'CANCELLED');

  await book(workday(2), '12:00', camila.id, 4, [lavado ?? barba], 'PENDING');
  await book(workday(4), '11:00', diego.id, 1, [barba]);
}
