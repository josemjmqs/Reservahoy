// Demo de mecánico (/demo-mecanico): un taller donde el cliente deja el auto y
// vuelve a buscarlo (la duración total de algunos servicios es de horas o días,
// y "Completada" le avisa que está listo), con reservas alrededor de hoy. Sin
// fotos
import { DEMO_SLUGS } from '../src/business/demos.ts';
import type { BusinessSpec } from './demo-business.mts';
import type { ExampleBusiness, WeekHours } from './example-business.mts';

export const MECHANIC_DEMO: BusinessSpec = {
  slug: DEMO_SLUGS.MECHANIC,
  demo: true,
  owner: { email: 'dueno@mecanico.demo.reservahoy.cl', name: 'Jorge Ramírez' },
  staff: { email: 'profesional@mecanico.demo.reservahoy.cl', name: 'Luis Carrasco' },
  password: null,
  bookingsToday: true,
};

const WEEK: WeekHours = {
  ...Object.fromEntries(
    [1, 2, 3, 4, 5].map((d) => [d, { opens: '08:30', closes: '18:00', lunch: ['13:00', '14:00'] }]),
  ),
  6: { opens: '09:00', closes: '13:00' },
};

const HOUR = 60;
const DAY = 24 * HOUR;

export const MECHANIC: ExampleBusiness = {
  name: 'Taller Mecánico Demo',
  kind: 'MECHANIC',
  phone: '+56 9 3456 7890',
  address: 'Av. Vicuña Mackenna 3200, San Joaquín',
  hours: { owner: WEEK, staff: WEEK },
  services: [
    {
      name: 'Cambio de aceite y filtro',
      durationMin: 45,
      price: 45000,
      category: 'Mantención',
      description: 'Incluye el aceite y el filtro. Esperas en el taller.',
      by: ['owner', 'staff'],
    },
    {
      name: 'Mantención por kilometraje',
      durationMin: 120,
      totalMin: 8 * HOUR,
      price: 120000,
      category: 'Mantención',
      description: 'Según la pauta del fabricante. Dejas el auto en la mañana y lo retiras en la tarde.',
      by: ['owner', 'staff'],
    },
    {
      name: 'Diagnóstico con escáner',
      durationMin: 30,
      price: 25000,
      category: 'Diagnóstico',
      description: 'Lectura de fallas y un presupuesto de la reparación.',
      by: ['owner'],
    },
    {
      name: 'Revisión antes de la revisión técnica',
      durationMin: 45,
      price: 20000,
      category: 'Diagnóstico',
      by: ['owner', 'staff'],
    },
    {
      name: 'Cambio de pastillas de freno',
      durationMin: 90,
      price: 60000,
      category: 'Frenos',
      by: ['owner', 'staff'],
    },
    {
      name: 'Cambio de discos y pastillas',
      durationMin: 150,
      totalMin: 8 * HOUR,
      price: 140000,
      category: 'Frenos',
      by: ['staff'],
    },
    {
      name: 'Alineación y balanceo',
      durationMin: 60,
      price: 30000,
      category: 'Suspensión y neumáticos',
      by: ['staff'],
    },
    {
      name: 'Cambio de embrague',
      durationMin: 240,
      totalMin: 2 * DAY,
      totalMaxMin: 3 * DAY,
      price: 350000,
      category: 'Reparaciones',
      description: 'El valor es referencial: depende del modelo. Te avisamos cuando esté listo.',
      by: ['owner'],
    },
  ],
  customers: [
    ['Rodrigo Vásquez', 'rodrigo@ejemplo.cl', '+56 9 6543 1111'],
    ['Patricia Lillo', 'patricia@ejemplo.cl', null],
    ['Felipe Sepúlveda', 'felipe@ejemplo.cl', '+56 9 6543 2222'],
    ['Marcela Olivares', 'marcela.o@ejemplo.cl', null],
    ['Cristián Jara', 'cristian@ejemplo.cl', '+56 9 6543 3333'],
    ['Valeria Rubio', 'valeria@ejemplo.cl', null],
  ],
  bookings: [
    { day: -1, time: '09:00', by: 'owner', customer: 0, services: ['Mantención por kilometraje'], status: 'COMPLETED', notes: 'Toyota Yaris 2018' },
    { day: -1, time: '10:00', by: 'staff', customer: 1, services: ['Alineación y balanceo'], status: 'COMPLETED' },
    { day: -1, time: '15:00', by: 'staff', customer: 2, services: ['Cambio de aceite y filtro'], status: 'NO_SHOW' },
    { day: 0, time: '08:30', by: 'owner', customer: 3, services: ['Cambio de embrague'], notes: 'Chevrolet Sail 2016. Patina al subir cuestas' },
    { day: 0, time: '09:00', by: 'staff', customer: 4, services: ['Cambio de discos y pastillas'] },
    { day: 0, time: '15:00', by: 'staff', customer: 5, services: ['Revisión antes de la revisión técnica'], status: 'PENDING' },
    { day: 1, time: '09:00', by: 'owner', customer: 2, services: ['Diagnóstico con escáner'], notes: 'Luz de motor encendida' },
    { day: 1, time: '11:00', by: 'staff', customer: 0, services: ['Cambio de pastillas de freno'] },
    { day: 2, time: '08:30', by: 'owner', customer: 5, services: ['Mantención por kilometraje'], status: 'CANCELLED' },
    { day: 3, time: '10:00', by: 'staff', customer: 1, services: ['Cambio de aceite y filtro', 'Alineación y balanceo'], status: 'PENDING' },
  ],
};
