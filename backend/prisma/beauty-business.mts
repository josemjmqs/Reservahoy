// Demo de estética (/demo-estetica): un centro con dos personas que atienden,
// categorías con subcategorías y reservas alrededor de hoy. Sin fotos. Para un
// catálogo grande está demo-catalogo (catalog-business.mts, solo local)
import { DEMO_SLUGS } from '../src/business/demos.ts';
import type { BusinessSpec } from './demo-business.mts';
import type { ExampleBusiness, WeekHours } from './example-business.mts';

export const BEAUTY_DEMO: BusinessSpec = {
  slug: DEMO_SLUGS.BEAUTY,
  demo: true,
  owner: { email: 'duena@estetica.demo.reservahoy.cl', name: 'Antonia Vidal' },
  staff: { email: 'profesional@estetica.demo.reservahoy.cl', name: 'Sofía Castro' },
  password: null,
  bookingsToday: true,
};

const WEEK: WeekHours = Object.fromEntries(
  [1, 2, 3, 4, 5].map((d) => [d, { opens: '10:00', closes: '19:00', lunch: ['14:00', '15:00'] }]),
);

export const BEAUTY: ExampleBusiness = {
  name: 'Estética Demo',
  kind: 'BEAUTY',
  phone: '+56 9 2345 6789',
  address: 'Av. Apoquindo 4500, Las Condes',
  hours: {
    owner: { ...WEEK, 6: { opens: '10:00', closes: '14:00' } },
    staff: WEEK,
  },
  services: [
    {
      name: 'Limpieza facial profunda',
      durationMin: 60,
      price: 35000,
      category: 'Rostro',
      description: 'Extracción, exfoliación y mascarilla según tu tipo de piel.',
      by: ['owner', 'staff'],
    },
    {
      name: 'Hidratación facial',
      durationMin: 45,
      price: 28000,
      category: 'Rostro',
      by: ['owner', 'staff'],
    },
    {
      name: 'Peeling químico',
      durationMin: 45,
      price: 40000,
      category: 'Rostro',
      description: 'Renueva la piel y atenúa manchas. Se agenda primero una evaluación.',
      by: ['owner'],
    },
    {
      name: 'Manicure tradicional',
      durationMin: 45,
      price: 12000,
      category: 'Uñas',
      subcategories: ['Manos'],
      by: ['staff'],
    },
    {
      name: 'Manicure permanente',
      durationMin: 60,
      price: 18000,
      category: 'Uñas',
      subcategories: ['Manos'],
      description: 'Esmalte semipermanente que dura de dos a tres semanas.',
      by: ['staff'],
    },
    {
      name: 'Pedicure',
      durationMin: 60,
      price: 18000,
      category: 'Uñas',
      subcategories: ['Pies'],
      by: ['staff'],
    },
    {
      name: 'Depilación de piernas completas',
      durationMin: 45,
      price: 20000,
      category: 'Depilación',
      by: ['owner', 'staff'],
    },
    {
      name: 'Depilación de axilas',
      durationMin: 15,
      price: 6000,
      category: 'Depilación',
      by: ['owner', 'staff'],
    },
    {
      name: 'Depilación de rostro',
      durationMin: 20,
      price: 8000,
      category: 'Depilación',
      by: ['owner', 'staff'],
    },
    {
      name: 'Lifting de pestañas',
      durationMin: 60,
      price: 25000,
      category: 'Cejas y pestañas',
      by: ['owner'],
    },
    {
      name: 'Diseño de cejas',
      durationMin: 30,
      price: 10000,
      category: 'Cejas y pestañas',
      by: ['owner', 'staff'],
    },
    {
      name: 'Masaje descontracturante',
      durationMin: 60,
      price: 30000,
      category: 'Masajes',
      by: ['owner'],
    },
    {
      name: 'Masaje relajante',
      durationMin: 60,
      price: 28000,
      category: 'Masajes',
      by: ['owner'],
    },
  ],
  customers: [
    ['Javiera Morales', 'javiera@ejemplo.cl', '+56 9 8765 1111'],
    ['Constanza Pino', 'constanza@ejemplo.cl', null],
    ['Daniela Fuentes', 'daniela@ejemplo.cl', '+56 9 8765 2222'],
    ['Paula Herrera', 'paula@ejemplo.cl', null],
    ['Camila Torres', 'camila.t@ejemplo.cl', '+56 9 8765 3333'],
    ['Ignacia Lagos', 'ignacia@ejemplo.cl', null],
  ],
  bookings: [
    { day: -1, time: '10:00', by: 'owner', customer: 0, services: ['Limpieza facial profunda'], status: 'COMPLETED' },
    { day: -1, time: '12:00', by: 'staff', customer: 1, services: ['Manicure permanente'], status: 'COMPLETED' },
    { day: -1, time: '16:00', by: 'staff', customer: 2, services: ['Pedicure'], status: 'NO_SHOW' },
    { day: 0, time: '11:00', by: 'owner', customer: 3, services: ['Lifting de pestañas', 'Diseño de cejas'] },
    { day: 0, time: '15:30', by: 'staff', customer: 4, services: ['Manicure tradicional', 'Pedicure'], status: 'PENDING' },
    { day: 0, time: '17:00', by: 'owner', customer: 5, services: ['Masaje relajante'] },
    { day: 1, time: '10:30', by: 'owner', customer: 1, services: ['Hidratación facial'] },
    { day: 1, time: '12:00', by: 'staff', customer: 0, services: ['Depilación de piernas completas', 'Depilación de axilas'] },
    { day: 1, time: '16:00', by: 'owner', customer: 2, services: ['Peeling químico'], status: 'CANCELLED' },
    { day: 2, time: '11:00', by: 'staff', customer: 5, services: ['Manicure permanente'] },
    { day: 3, time: '17:00', by: 'owner', customer: 4, services: ['Masaje descontracturante'], status: 'PENDING' },
  ],
};
