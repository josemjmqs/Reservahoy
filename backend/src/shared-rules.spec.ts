import { BookingStatus, BusinessKind, MemberRole } from '@prisma/client';
import {
  BUSINESS_KINDS,
  kindFeatures as panelKindFeatures,
} from '../../frontend/src/lib/business-kind';
import { kindFeatures } from './business/kind-features';
import {
  DEFAULT_DEMO_KIND as PANEL_DEFAULT_DEMO_KIND,
  DEMO_CHOICES,
  demoKindOf,
  DEMOS as PANEL_DEMOS,
} from '../../frontend/src/lib/demos';
import { DEFAULT_DEMO_KIND, DEMO_SLUGS } from './business/demos';
import { can, PERMISSIONS_LIST } from './auth/membership';
import {
  PERMISSIONS_LIST as PANEL_PERMISSIONS,
  roleCan,
} from '../../frontend/src/lib/permissions';
import { dayError, weekError } from '../../frontend/src/lib/hours';
import { agendaToday } from '../../frontend/src/lib/agenda-day';
import { DateTime } from 'luxon';
import { agendaRange, dayStartTime } from './agenda/agenda-day';
import { mapsUrl as frontendMapsUrl } from '../../frontend/src/lib/maps';
import {
  bookingAmounts as frontendBookingAmounts,
  depositFor as frontendDepositFor,
  HOLD_MIN,
  MIN_CHARGE as FRONTEND_MIN_CHARGE,
  PAY_WINDOW_MIN,
} from '../../frontend/src/lib/payments';
import { canComplete } from '../../frontend/src/lib/types';
import {
  ERASED_NAME as PANEL_ERASED_NAME,
  isErasedEmail as panelIsErasedEmail,
  MIN_PHONE_DIGITS as PANEL_MIN_PHONE_DIGITS,
  phoneKey as panelPhoneKey,
} from '../../frontend/src/lib/customers';
import { ERASED_NAME, erasedEmail, isErasedEmail } from './customers/erased';
import { MIN_PHONE_DIGITS, phoneKey } from './customers/phone';
import {
  MAX_PRODUCT_LINES as PANEL_MAX_PRODUCT_LINES,
  MAX_PRODUCT_QUANTITY as PANEL_MAX_PRODUCT_QUANTITY,
  MAX_SERVICES_PER_BOOKING as PANEL_MAX_SERVICES,
} from '../../frontend/src/lib/booking-limits';
import {
  MAX_PRODUCT_LINES,
  MAX_PRODUCT_QUANTITY,
  MAX_SERVICES_PER_BOOKING,
} from './availability/booking-limits';
import { whatsappUrl as frontendWhatsappUrl } from '../../frontend/src/lib/whatsapp';
import { COMPLETABLE } from './agenda/agenda.service';
import {
  bookingAmounts,
  depositFor,
  HOLD_MS,
  MIN_CHARGE,
  ORDER_TTL_MIN,
} from './bookings/charges.service';
import {
  dayHoursError,
  weekHoursError,
} from './working-hours/dto/set-working-hours.dto';
import { mapsUrl, whatsappUrl } from './notifications/notifications.service';
import { productLine } from './bookings/booking-products';
import { productLine as panelProductLine } from '../../frontend/src/lib/booking-products';
import {
  CLOSED_ORDERS_LIMIT as PANEL_CLOSED_ORDERS_LIMIT,
  OPEN_ORDER as PANEL_OPEN_ORDER,
  CUSTOMER_CANCELLABLE_ORDER as PANEL_CUSTOMER_CANCELLABLE_ORDER,
  ORDER_FROM as PANEL_ORDER_FROM,
} from '../../frontend/src/lib/orders';
import {
  CUSTOMER_CANCELLABLE_ORDER,
  OPEN_ORDER,
  ORDER_FROM,
} from './orders/order-status';
import { CLOSED_ORDERS_LIMIT } from './orders/orders.service';
import {
  CANCEL_NOTICE_OPTIONS as PANEL_CANCEL_NOTICE_OPTIONS,
  canCustomerCancel as panelCanCustomerCancel,
  cancelDeadline as panelCancelDeadline,
  cancelNoticeText as panelCancelNoticeText,
  DEFAULT_CANCEL_NOTICE_MINUTES as PANEL_DEFAULT_CANCEL_NOTICE_MINUTES,
} from '../../frontend/src/lib/cancel-notice';
import {
  CANCEL_NOTICE_OPTIONS,
  canCustomerCancel,
  cancelDeadline,
  cancelNoticeText,
  DEFAULT_CANCEL_NOTICE_MINUTES,
} from './bookings/cancel-notice';

// Reglas que están dos veces, en el backend y en el panel: el panel avisa antes
// de enviar (o arma el mismo enlace) y el backend es quien decide. Si se cambia
// una copia y no la otra, falla aquí. (La limpieza de lo que va a Sentry se
// revisa igual en monitoring/scrub.spec.ts)

describe('reglas repetidas en el frontend', () => {
  it('la tabla de permisos del panel dice lo mismo que la del backend', () => {
    expect([...PANEL_PERMISSIONS]).toEqual([...PERMISSIONS_LIST]);
    // Todos los roles de la base y uno que todavía no existe (parte sin nada)
    for (const role of [...Object.values(MemberRole), 'NEW_ROLE']) {
      for (const permission of PERMISSIONS_LIST) {
        expect([role, permission, roleCan(role, permission)]).toEqual([
          role,
          permission,
          can({ role: role as MemberRole }, permission),
        ]);
      }
    }
  });

  it('el panel reconoce a un cliente borrado igual que el backend', () => {
    expect(PANEL_ERASED_NAME).toBe(ERASED_NAME);
    for (const email of [
      erasedEmail('c1'),
      'borrado-c2@INVALID',
      'ana@test.local',
      'ana@invalid.cl',
      'invalid@test.local',
      // Sin correo (una reserva anotada desde el panel): no está borrado
      null,
    ]) {
      expect([email, panelIsErasedEmail(email)]).toEqual([
        email,
        isErasedEmail(email),
      ]);
    }
  });

  it('la página pública y el panel permiten los mismos servicios por reserva que el backend', () => {
    expect(PANEL_MAX_SERVICES).toBe(MAX_SERVICES_PER_BOOKING);
  });

  it('la página pública permite los mismos productos por reserva que el backend', () => {
    expect([PANEL_MAX_PRODUCT_LINES, PANEL_MAX_PRODUCT_QUANTITY]).toEqual([
      MAX_PRODUCT_LINES,
      MAX_PRODUCT_QUANTITY,
    ]);
  });

  it('el panel calcula la clave de un teléfono igual que el backend', () => {
    expect(PANEL_MIN_PHONE_DIGITS).toBe(MIN_PHONE_DIGITS);
    const cases: [string, string][] = [
      ['+56 9 1234 5678', '912345678'],
      ['912345678', '912345678'],
      ['0056 9 1234 5678', '912345678'],
      ['(56) 2 2123 4567', '221234567'],
      ['+54 9 11 2345 6789', '5491123456789'],
      // 56 adelante sin ser un número chileno completo: queda igual
      ['56 1234 567', '561234567'],
      ['', ''],
      ['sin número', ''],
    ];
    for (const [phone, key] of cases) {
      expect([phone, phoneKey(phone)]).toEqual([phone, key]);
      expect([phone, panelPhoneKey(phone)]).toEqual([phone, key]);
    }
  });

  it('los botones de un pedido en el panel siguen los cambios de estado del backend', () => {
    expect(PANEL_ORDER_FROM).toEqual(ORDER_FROM);
    expect(PANEL_OPEN_ORDER).toEqual(OPEN_ORDER);
    // "Cancelar pedido" de /pedido/[token]
    expect(PANEL_CUSTOMER_CANCELLABLE_ORDER).toEqual(CUSTOMER_CANCELLABLE_ORDER);
    expect(PANEL_CLOSED_ORDERS_LIMIT).toBe(CLOSED_ORDERS_LIMIT);
  });

  it('/reserva/[token] ofrece cancelar con el mismo plazo que acepta el backend', () => {
    expect(PANEL_CANCEL_NOTICE_OPTIONS).toEqual(CANCEL_NOTICE_OPTIONS);
    expect(PANEL_DEFAULT_CANCEL_NOTICE_MINUTES).toBe(
      DEFAULT_CANCEL_NOTICE_MINUTES,
    );
    const start = new Date('2026-12-17T17:00:00Z');
    const now = start.getTime();
    const payments = [undefined, null, { status: 'PENDING' }, { status: 'APPROVED' }];
    for (const minutes of [...CANCEL_NOTICE_OPTIONS, 45, 60]) {
      expect([minutes, panelCancelNoticeText(minutes)]).toEqual([
        minutes,
        cancelNoticeText(minutes),
      ]);
      for (const status of Object.values(BookingStatus)) {
        for (const payment of payments) {
          const booking = { status, startsAt: start.toISOString(), payment };
          expect(panelCancelDeadline(booking, minutes)).toEqual(
            cancelDeadline(booking, minutes),
          );
          // Cada 15 minutos desde tres días antes hasta una hora después
          for (let m = -3 * 24 * 60; m <= 60; m += 15) {
            const at = now + m * 60_000;
            expect([minutes, status, payment, m, panelCanCustomerCancel(booking, minutes, at)]).toEqual([
              minutes,
              status,
              payment,
              m,
              canCustomerCancel(booking, minutes, at),
            ]);
          }
        }
      }
    }
  });

  it('canComplete deja completar desde los mismos estados que COMPLETABLE', () => {
    // Todos los estados de la base, también los que se agreguen después
    for (const status of Object.values(BookingStatus)) {
      expect([status, canComplete(status)]).toEqual([
        status,
        COMPLETABLE.includes(status),
      ]);
    }
  });

  it('el panel conoce los mismos rubros que la base, en el mismo orden', () => {
    expect(BUSINESS_KINDS.map((k) => k.value)).toEqual(
      Object.values(BusinessKind),
    );
  });

  it('el panel cambia lo mismo que el backend en cada rubro', () => {
    for (const kind of [...Object.values(BusinessKind), undefined]) {
      expect(panelKindFeatures(kind)).toEqual(kindFeatures(kind));
    }
  });

  it('el panel conoce las mismas demos que el backend, con su slug', () => {
    expect(
      Object.fromEntries(
        Object.entries(PANEL_DEMOS).map(([kind, demo]) => [kind, demo.slug]),
      ),
    ).toEqual(DEMO_SLUGS);
    // Sin rubro (un backend anterior) o con uno sin demo, la misma de siempre
    expect(PANEL_DEFAULT_DEMO_KIND).toBe(DEFAULT_DEMO_KIND);
    expect(demoKindOf(undefined)).toBe(DEFAULT_DEMO_KIND);
    expect(demoKindOf('OTHER')).toBe(DEFAULT_DEMO_KIND);
    for (const kind of Object.keys(DEMO_SLUGS)) {
      expect(demoKindOf(kind as BusinessKind)).toBe(kind);
    }
    // Para elegir en /login y en la franja: cada demo una vez, en el orden de
    // los rubros
    expect(DEMO_CHOICES.map((d) => d.kind)).toEqual(
      Object.values(BusinessKind).filter((k) => k in DEMO_SLUGS),
    );
  });

  it('depositFor calcula el mismo abono que se cobra', () => {
    const cases: [(number | null)[], number][] = [
      [[20000], 30],
      [[20000, null], 30],
      [[12345], 10],
      [[12345, 6789], 33],
      [[15000, 5000], 100],
      [[1], 50],
      [[3], 50],
      [[null], 50],
      [[], 10],
      // Alrededor del pago mínimo de Mercado Pago
      [[5000], 10],
      [[999], 100],
      [[1000], 10],
      [[9999], 10],
      [[10010], 10],
    ];
    for (const [prices, percent] of cases) {
      expect(frontendDepositFor(prices, percent)).toEqual(
        depositFor(prices, percent),
      );
    }
  });

  it('bookingAmounts suma los productos por su cantidad, igual que el cobro', () => {
    const cases: [(number | null)[], { price: number; quantity: number }[]][] =
      [
        [[20000, null], []],
        [[20000], [{ price: 8990, quantity: 2 }]],
        [
          [null],
          [
            { price: 12990, quantity: 1 },
            { price: 500, quantity: 20 },
          ],
        ],
        [[], []],
      ];
    for (const [prices, products] of cases) {
      expect(frontendBookingAmounts(prices, products)).toEqual(
        bookingAmounts(prices, products),
      );
    }
    // y el abono con productos también es el mismo
    const amounts = bookingAmounts(
      [20000, null],
      [{ price: 8990, quantity: 2 }],
    );
    expect(frontendDepositFor(amounts, 30)).toEqual(depositFor(amounts, 30));
  });

  it('el pago mínimo de Mercado Pago es el mismo', () => {
    expect(FRONTEND_MIN_CHARGE).toBe(MIN_CHARGE);
  });

  it('el plazo para pagar y la hora retenida son los mismos', () => {
    expect(PAY_WINDOW_MIN).toBe(ORDER_TTL_MIN);
    expect(HOLD_MIN * 60_000).toBe(HOLD_MS);
  });

  it('un producto de la reserva se nombra igual en el panel y en los correos', () => {
    for (const p of [
      { name: 'Filtro de aceite', quantity: 1 },
      { name: 'Arriendo de pelota', quantity: 3 },
    ])
      expect(panelProductLine(p)).toBe(productLine(p));
    expect(productLine({ name: 'Filtro de aceite', quantity: 2 })).toBe(
      'Filtro de aceite × 2',
    );
  });

  it('mapsUrl arma el mismo enlace a Google Maps', () => {
    for (const address of [
      'Av. Matta & Lira 100, Ñuñoa',
      'Calle 5 #123, depto 4/B?',
      '  espacios  ',
    ]) {
      expect(frontendMapsUrl(address)).toBe(mapsUrl(address));
    }
  });

  it('whatsappUrl arma el mismo enlace (o ninguno, para un fijo)', () => {
    const cases: [string, string | null][] = [
      ['+56 9 1234 5678', 'https://wa.me/56912345678'],
      ['9 1234 5678', 'https://wa.me/56912345678'],
      ['56912345678', 'https://wa.me/56912345678'],
      ['0056 9 1234 5678', 'https://wa.me/56912345678'],
      ['+54 9 11 1234 5678', 'https://wa.me/5491112345678'],
      ['+1 (415) 555-0100', 'https://wa.me/14155550100'],
      ['22 123 4567', null],
      ['+56 2 2123 4567', null],
      ['+56 41 212 3456', null],
      ['8765 4321', null],
    ];
    for (const [phone, expected] of cases) {
      expect([phone, whatsappUrl(phone)]).toEqual([phone, expected]);
      expect([phone, frontendWhatsappUrl(phone)]).toEqual([phone, expected]);
    }
  });

  describe('dayError del horario y dayHoursError de la API', () => {
    // El panel guarda las horas del almuerzo aunque esté quitado (hasBreak en
    // false); la API recibe null en las dos
    const day = (
      opensAt: string,
      closesAt: string,
      lunch?: [string, string],
    ) => ({
      panel: {
        opensAt,
        closesAt,
        hasBreak: !!lunch,
        breakStartsAt: lunch?.[0] ?? '13:00',
        breakEndsAt: lunch?.[1] ?? '14:00',
      },
      api: {
        weekday: 1,
        opensAt,
        closesAt,
        breakStartsAt: lunch?.[0] ?? null,
        breakEndsAt: lunch?.[1] ?? null,
      },
    });

    it.each([
      ['un día normal', day('09:00', '18:00')],
      ['con almuerzo', day('09:00', '18:00', ['13:00', '14:00'])],
      ['minutos sueltos', day('09:07', '18:03', ['13:01', '13:59'])],
      ['abre al cerrar', day('18:00', '18:00')],
      ['abre después de cerrar', day('19:00', '09:00')],
      ['almuerzo al revés', day('09:00', '18:00', ['14:00', '13:00'])],
      ['almuerzo de cero minutos', day('09:00', '18:00', ['13:00', '13:00'])],
      ['almuerzo justo al abrir', day('09:00', '18:00', ['09:00', '10:00'])],
      ['almuerzo justo al cerrar', day('09:00', '18:00', ['17:00', '18:00'])],
      ['almuerzo antes de abrir', day('09:00', '18:00', ['08:00', '10:00'])],
      ['almuerzo después de cerrar', day('09:00', '18:00', ['17:30', '19:00'])],
      ['cierra a medianoche', day('18:00', '00:00')],
      ['cierra de madrugada', day('18:00', '01:30')],
      ['cierra a las 06:00', day('20:00', '06:00')],
      ['cierra pasadas las 06:00', day('20:00', '06:05')],
      ['24 horas', day('00:00', '00:00')],
      [
        'almuerzo pasada la medianoche',
        day('18:00', '04:00', ['00:30', '01:00']),
      ],
      [
        'almuerzo que cruza la medianoche',
        day('18:00', '04:00', ['23:30', '00:30']),
      ],
      [
        'almuerzo después del cierre de madrugada',
        day('18:00', '02:00', ['01:30', '02:30']),
      ],
      [
        'almuerzo de madrugada al revés',
        day('18:00', '04:00', ['01:00', '23:00']),
      ],
    ])('%s: los dos dicen lo mismo', (_, { panel, api }) => {
      const fromApi = dayHoursError(api);
      // El panel lo muestra a continuación del día ("Lunes: la hora...")
      const expected = fromApi && fromApi[0].toLowerCase() + fromApi.slice(1);
      expect(dayError(panel)).toBe(expected);
    });
  });

  describe('weekError del horario y weekHoursError de la API', () => {
    const d = (weekday: number, opensAt: string, closesAt: string) => ({
      weekday,
      opensAt,
      closesAt,
    });
    it.each([
      ['sin madrugada', [d(1, '09:00', '18:00'), d(2, '09:00', '18:00')]],
      [
        'cierra antes de que abra el siguiente',
        [d(1, '18:00', '02:00'), d(2, '09:00', '18:00')],
      ],
      [
        'cierra justo cuando abre el siguiente',
        [d(1, '18:00', '02:00'), d(2, '02:00', '18:00')],
      ],
      [
        'cierra después de que abre el siguiente',
        [d(1, '18:00', '05:00'), d(2, '04:00', '18:00')],
      ],
      [
        'el sábado pasa al domingo',
        [d(6, '18:00', '05:00'), d(0, '04:00', '18:00')],
      ],
      ['el día siguiente cerrado', [d(1, '18:00', '05:00')]],
      ['24 horas seguidas', [d(1, '00:00', '00:00'), d(2, '00:00', '00:00')]],
    ])('%s: los dos dicen lo mismo', (_, week) => {
      expect(weekError(week)).toBe(weekHoursError(week));
    });

    it('avisa del cruce', () => {
      expect(
        weekHoursError([d(6, '18:00', '05:00'), d(0, '04:00', '18:00')]),
      ).toBe(
        'El sábado cierra a las 05:00 del día siguiente, después de que abre el domingo',
      );
    });
  });

  it('"Hoy" del panel es el día de la Agenda que contiene la hora actual', () => {
    const tz = 'America/Santiago';
    const h = (weekday: number, opensAt: string, closesAt: string) => ({
      weekday,
      opensAt,
      closesAt,
    });
    const weeks = [
      [],
      [h(1, '20:00', '01:00'), h(2, '10:00', '14:00')],
      // El sábado pasa la medianoche del cambio de horario (septiembre)
      [h(6, '18:00', '02:30'), h(0, '18:00', '06:00'), h(1, '18:00', '00:00')],
    ];
    // Cada 10 minutos de una semana común y de la del cambio de horario
    const starts = ['2026-12-13T00:00', '2026-09-04T00:00', '2026-04-03T00:00'];
    for (const hours of weeks) {
      const dayStarts = Array.from({ length: 7 }, (_, w) =>
        dayStartTime(hours, w),
      );
      for (const start of starts) {
        const first = DateTime.fromISO(start, { zone: tz });
        for (let i = 0; i < 7 * 24 * 6; i++) {
          const now = first.plus({ minutes: i * 10 });
          const today = agendaToday(now.toJSDate(), tz, dayStarts);
          const range = agendaRange(today, today, tz, hours);
          expect([
            now.toISO(),
            now >= DateTime.fromJSDate(range.start),
          ]).toEqual([now.toISO(), true]);
          expect([now.toISO(), now < DateTime.fromJSDate(range.end)]).toEqual([
            now.toISO(),
            true,
          ]);
        }
      }
    }
  });
});
