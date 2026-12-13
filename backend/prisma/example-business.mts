// Arma un negocio de ejemplo a partir de su descripción (example: equipo,
// horarios, servicios, clientes y reservas alrededor de hoy). Lo usan las demos
// de estética, dentista y mecánico (prisma/demos.mts); la peluquería
// (demo-business.mts) y las canchas (courts-business.mts) tienen su propio
// armado. Las dos cuentas (spec.owner y spec.staff) atienden.
import type { BusinessKind, PrismaClient } from '@prisma/client';
import bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { DateTime } from 'luxon';
import { TZ, type BusinessSpec } from './demo-business.mts';

type Who = 'owner' | 'staff';
type Status = 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED' | 'NO_SHOW';

// Horario de una semana: día (0 domingo … 6 sábado) → apertura, cierre y,
// si tiene, el almuerzo
export type WeekHours = Partial<
  Record<number, { opens: string; closes: string; lunch?: [string, string] }>
>;

export interface ExampleService {
  name: string;
  durationMin: number;
  price: number | null;
  category: string;
  subcategories?: string[];
  description?: string;
  // Duración total para el cliente (cuando deja algo y vuelve), con su máximo
  // si es un rango
  totalMin?: number;
  totalMaxMin?: number;
  // Quiénes lo hacen
  by: Who[];
}

export interface ExampleBooking {
  // 0 hoy (se salta si quien atiende no trabaja hoy), 1 su próximo día de
  // trabajo, -1 el anterior. Si no cabe en el horario de ese día, se salta
  day: number;
  time: string;
  by: Who;
  // índice en customers
  customer: number;
  services: string[];
  status?: Status;
  notes?: string;
}

export interface ExampleBusiness {
  name: string;
  kind: BusinessKind;
  phone: string;
  address: string;
  hours: Record<Who, WeekHours>;
  services: ExampleService[];
  // nombre, correo y teléfono (ficticios)
  customers: [string, string, string | null][];
  bookings: ExampleBooking[];
}

// El día de trabajo número n de un horario, contado desde hoy (0 es hoy, si
// trabaja; si no, null)
function workingDay(hours: WeekHours, n: number): DateTime | null {
  const works = (d: DateTime) => hours[d.weekday % 7] !== undefined;
  let day = DateTime.now().setZone(TZ).startOf('day');
  if (n === 0) return works(day) ? day : null;
  const step = n < 0 ? -1 : 1;
  for (let left = Math.abs(n); left > 0; ) {
    day = day.plus({ days: step });
    if (works(day)) left--;
  }
  return day;
}

export async function createExampleBusiness(
  prisma: PrismaClient,
  spec: BusinessSpec,
  example: ExampleBusiness,
) {
  // Sin contraseña: una al azar que nadie conoce
  const password = await bcrypt.hash(
    spec.password ?? randomBytes(32).toString('hex'),
    10,
  );
  const { id: businessId } = await prisma.business.create({
    data: {
      name: example.name,
      slug: spec.slug,
      kind: example.kind,
      demo: spec.demo,
      phone: example.phone,
      address: example.address,
    },
  });

  const memberIds = {} as Record<Who, string>;
  for (const who of ['owner', 'staff'] as const) {
    const { email, name } = spec[who];
    const user = await prisma.user.create({
      data: { email, name, password, emailVerifiedAt: new Date() },
    });
    const { id } = await prisma.member.create({
      data: {
        role: who === 'owner' ? 'OWNER' : 'STAFF',
        newBookingsScope: who === 'owner' ? 'ALL' : 'OWN',
        displayName: name.split(' ').slice(0, -1).join(' ') || name,
        userId: user.id,
        businessId,
      },
    });
    memberIds[who] = id;
    await prisma.workingHours.createMany({
      data: Object.entries(example.hours[who]).map(([weekday, h]) => ({
        weekday: Number(weekday),
        opensAt: h!.opens,
        closesAt: h!.closes,
        breakStartsAt: h!.lunch?.[0] ?? null,
        breakEndsAt: h!.lunch?.[1] ?? null,
        memberId: id,
      })),
    });
  }

  // En el orden en que se crean (el dueño puede cambiarlo en el panel)
  const services = new Map<string, { id: string; durationMin: number }>();
  for (const [position, s] of example.services.entries()) {
    const { by, subcategories = [], ...data } = s;
    const { id } = await prisma.service.create({
      data: {
        ...data,
        subcategories,
        position,
        businessId,
        members: { create: by.map((who) => ({ memberId: memberIds[who] })) },
      },
    });
    services.set(s.name, { id, durationMin: s.durationMin });
  }

  const customers = await Promise.all(
    example.customers.map(([name, email, phone]) =>
      prisma.customer.create({ data: { name, email, phone, businessId } }),
    ),
  );

  for (const b of example.bookings) {
    const day = workingDay(example.hours[b.by], b.day);
    if (!day) continue;
    const [hour, minute] = b.time.split(':').map(Number);
    const start = day.set({ hour, minute });
    const items = b.services.map((name) => {
      const service = services.get(name);
      if (!service) throw new Error(`Servicio desconocido: ${name}`);
      return service;
    });
    const minutes = items.reduce((sum, s) => sum + s.durationMin, 0);
    // Una que no cabe en el horario de ese día (un sábado más corto) se salta
    const hours = example.hours[b.by][day.weekday % 7]!;
    const end = start.plus({ minutes }).toFormat('HH:mm');
    if (b.time < hours.opens || end > hours.closes) continue;
    await prisma.booking.create({
      data: {
        startsAt: start.toJSDate(),
        endsAt: start.plus({ minutes }).toJSDate(),
        status: b.status ?? 'CONFIRMED',
        notes: b.notes,
        businessId,
        memberId: memberIds[b.by],
        customerId: customers[b.customer].id,
        items: {
          create: items.map((s, position) => ({ serviceId: s.id, position })),
        },
      },
    });
  }
}
