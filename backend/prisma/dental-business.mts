// Demo de dentista (/demo-dentista): una consulta con dos dentistas, uno de
// ellos con ortodoncia, y reservas alrededor de hoy. Sin fotos
import { DEMO_SLUGS } from '../src/business/demos.ts';
import type { BusinessSpec } from './demo-business.mts';
import type { ExampleBusiness, WeekHours } from './example-business.mts';

export const DENTAL_DEMO: BusinessSpec = {
  slug: DEMO_SLUGS.DENTAL,
  demo: true,
  owner: { email: 'duena@dentista.demo.reservahoy.cl', name: 'Dra. Paula Contreras' },
  staff: { email: 'profesional@dentista.demo.reservahoy.cl', name: 'Dr. Andrés Muñoz' },
  password: null,
  bookingsToday: true,
};

const day = (opens: string, closes: string) => ({
  opens,
  closes,
  lunch: ['13:30', '14:30'] as [string, string],
});

export const DENTAL: ExampleBusiness = {
  name: 'Clínica Dental Demo',
  kind: 'DENTAL',
  phone: '+56 2 2345 6789',
  address: 'Av. Pedro de Valdivia 1800, Providencia',
  hours: {
    owner: Object.fromEntries([1, 2, 3, 4, 5].map((d) => [d, day('09:00', '18:00')])),
    // El ortodoncista atiende en la tarde y algunos sábados en la mañana
    staff: {
      ...Object.fromEntries([1, 3, 5].map((d) => [d, day('11:00', '19:00')])),
      6: { opens: '09:00', closes: '13:00' },
    } as WeekHours,
  },
  services: [
    {
      name: 'Evaluación y presupuesto',
      durationMin: 30,
      price: 15000,
      category: 'General',
      description: 'Revisión completa y radiografía si hace falta. Sale con un presupuesto por escrito.',
      by: ['owner', 'staff'],
    },
    {
      name: 'Limpieza dental',
      durationMin: 45,
      price: 35000,
      category: 'General',
      description: 'Destartraje y pulido.',
      by: ['owner', 'staff'],
    },
    {
      name: 'Tapadura de resina',
      durationMin: 60,
      price: 45000,
      category: 'General',
      by: ['owner'],
    },
    {
      name: 'Extracción simple',
      durationMin: 45,
      price: 50000,
      category: 'General',
      by: ['owner'],
    },
    {
      name: 'Urgencia dental',
      durationMin: 30,
      price: 30000,
      category: 'Urgencias',
      description: 'Dolor, inflamación o una pieza rota: se alivia el dolor y se ve el tratamiento.',
      by: ['owner', 'staff'],
    },
    {
      name: 'Blanqueamiento',
      durationMin: 90,
      price: 180000,
      category: 'Estética dental',
      by: ['owner'],
    },
    {
      name: 'Evaluación de ortodoncia',
      durationMin: 30,
      price: 20000,
      category: 'Ortodoncia',
      by: ['staff'],
    },
    {
      name: 'Control de brackets',
      durationMin: 30,
      price: 25000,
      category: 'Ortodoncia',
      by: ['staff'],
    },
  ],
  customers: [
    ['Roberto Silva', 'roberto@ejemplo.cl', '+56 9 7654 1111'],
    ['Francisca Núñez', 'francisca@ejemplo.cl', null],
    ['Vicente Pizarro', 'vicente@ejemplo.cl', '+56 9 7654 2222'],
    ['Carolina Espinoza', 'carolina@ejemplo.cl', null],
    ['Agustín Bravo', 'agustin@ejemplo.cl', '+56 9 7654 3333'],
    ['Isidora Medina', 'isidora@ejemplo.cl', null],
  ],
  bookings: [
    { day: -1, time: '09:30', by: 'owner', customer: 0, services: ['Limpieza dental'], status: 'COMPLETED' },
    { day: -1, time: '11:00', by: 'staff', customer: 1, services: ['Control de brackets'], status: 'COMPLETED' },
    { day: -1, time: '15:00', by: 'owner', customer: 2, services: ['Tapadura de resina'], status: 'NO_SHOW' },
    { day: 0, time: '10:00', by: 'owner', customer: 3, services: ['Evaluación y presupuesto'] },
    { day: 0, time: '12:00', by: 'owner', customer: 4, services: ['Urgencia dental'], status: 'PENDING' },
    { day: 0, time: '16:00', by: 'staff', customer: 5, services: ['Evaluación de ortodoncia'] },
    { day: 1, time: '09:00', by: 'owner', customer: 1, services: ['Blanqueamiento'] },
    { day: 1, time: '17:00', by: 'staff', customer: 0, services: ['Control de brackets'] },
    { day: 2, time: '11:30', by: 'owner', customer: 2, services: ['Extracción simple'], status: 'CANCELLED' },
    { day: 3, time: '15:00', by: 'owner', customer: 5, services: ['Limpieza dental'], status: 'PENDING' },
  ],
};
