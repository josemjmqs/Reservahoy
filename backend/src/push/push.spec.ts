import { isPushEndpoint } from './push-endpoint';
import { newBookingPush, newOrderPush } from './push-message';

describe('isPushEndpoint', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://web.push.apple.com/QGx0',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
  ])('acepta el servicio de push de un navegador: %s', (url) => {
    expect(isPushEndpoint(url)).toBe(true);
  });

  // El backend le hace un POST: nada que lo lleve a otra parte
  it.each([
    'http://fcm.googleapis.com/fcm/send/abc', // sin https
    'https://fcm.googleapis.com:8443/fcm/send/abc', // otro puerto
    'https://evil.com/fcm.googleapis.com', // el servicio en la ruta
    'https://fcm.googleapis.com.evil.com/x', // el servicio como prefijo
    'https://notfcm.googleapis.com/x', // termina igual sin ser subdominio
    'https://user:pass@fcm.googleapis.com/x',
    'https://localhost/x',
    'https://169.254.169.254/latest/meta-data',
    'no es una url',
  ])('rechaza %s', (url) => {
    expect(isPushEndpoint(url)).toBe(false);
  });
});

describe('newBookingPush', () => {
  const base = {
    bookingId: 'b1',
    serviceName: 'Corte + Barba',
    timezone: 'America/Santiago',
    // 2 de diciembre de 2026, 9:00 en Santiago
    now: new Date('2026-12-02T12:00:00Z'),
  };
  // El día de la Agenda lo calcula quien lo manda (agendaDate); aquí, el
  // calendario del negocio
  const at = (startsAt: string, agendaDate = startsAt.slice(0, 10)) => ({
    startsAt: new Date(startsAt),
    agendaDate,
  });

  it('dice "hoy" o "mañana" según el día del negocio, con la hora de 24 horas', () => {
    expect(
      newBookingPush({ ...base, ...at('2026-12-02T18:30:00Z') }).body,
    ).toBe('Corte + Barba · hoy, 15:30');
    expect(
      newBookingPush({ ...base, ...at('2026-12-03T12:00:00Z') }).body,
    ).toBe('Corte + Barba · mañana, 09:00');
  });

  it('más adelante, el día con su nombre, y el profesional si no es quien lo recibe', () => {
    const m = newBookingPush({
      ...base,
      ...at('2026-12-09T14:00:00Z'),
      memberName: 'Diego',
    });
    expect(m).toEqual({
      title: 'Nueva reserva',
      body: 'Corte + Barba · miércoles 9 de diciembre, 11:00 · con Diego',
      url: '/dashboard/agenda?date=2026-12-09',
      tag: 'booking-b1',
    });
  });

  // 23:30 del 2 en Santiago ya es el 3 en UTC: el día es el del negocio
  it('el día es el del negocio, no el de UTC', () => {
    const m = newBookingPush({
      ...base,
      ...at('2026-12-03T02:30:00Z', '2026-12-02'),
    });
    expect(m.body).toBe('Corte + Barba · hoy, 23:30');
    expect(m.url).toBe('/dashboard/agenda?date=2026-12-02');
  });

  // 00:30 del 3 en Santiago, en la jornada del 2 (que cierra de madrugada):
  // el texto dice mañana y el enlace abre el 2, donde aparece
  it('de madrugada, el enlace abre el día de la jornada', () => {
    const m = newBookingPush({
      ...base,
      ...at('2026-12-03T03:30:00Z', '2026-12-02'),
    });
    expect(m.body).toBe('Corte + Barba · mañana, 00:30');
    expect(m.url).toBe('/dashboard/agenda?date=2026-12-02');
  });
});

describe('newOrderPush', () => {
  const product = (name: string, quantity = 1) => ({ name, quantity });

  it('nombra los productos y abre la lista de pedidos, sin datos del cliente', () => {
    expect(
      newOrderPush({
        orderId: 'o1',
        products: [product('Filtro de aceite', 2), product('Aceite 5W-30')],
      }),
    ).toEqual({
      title: 'Nuevo pedido',
      body: 'Filtro de aceite × 2, Aceite 5W-30 × 1 · para retirar',
      url: '/dashboard/orders',
      tag: 'order-o1',
    });
  });

  it('con más de tres productos, dice cuántos más', () => {
    const body = newOrderPush({
      orderId: 'o2',
      products: ['A', 'B', 'C', 'D', 'E'].map((n) => product(n)),
    }).body;
    expect(body).toBe('A × 1, B × 1, C × 1 y 2 más · para retirar');
  });
});
