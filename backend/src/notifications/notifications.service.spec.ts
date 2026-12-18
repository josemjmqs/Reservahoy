import { jest } from '@jest/globals'; // en modo ESM, jest no es global
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  isTransient,
  mapsUrl,
  NotificationsService,
} from './notifications.service';

type Result = {
  error: { name: string; message: string; statusCode: number | null } | null;
};

// Resend simulado: devuelve las respuestas en orden y anota cada llamada
function setup(
  responses: (Result | Error)[],
  env: Record<string, string> = {},
) {
  const calls: {
    to: unknown;
    subject?: string;
    replyTo?: unknown;
    html?: string;
    attachments?: unknown;
    idempotencyKey?: string;
  }[] = [];
  const service = new NotificationsService({
    get: (key: string) => env[key],
  } as unknown as ConfigService);
  Object.assign(service, {
    retryDelaysMs: [0, 0],
    resend: {
      emails: {
        send: (
          email: {
            to: unknown;
            subject?: string;
            replyTo?: unknown;
            html?: string;
            attachments?: unknown;
          },
          opts: { idempotencyKey?: string },
        ) => {
          calls.push({
            to: email.to,
            subject: email.subject,
            replyTo: email.replyTo,
            html: email.html,
            attachments: email.attachments,
            idempotencyKey: opts?.idempotencyKey,
          });
          const next = responses.shift() ?? { error: null };
          return next instanceof Error
            ? Promise.reject(next)
            : Promise.resolve(next);
        },
      },
    },
  });
  return { service, calls };
}

const fail = (name: string, statusCode: number | null = null): Result => ({
  error: { name, message: name, statusCode },
});
const reset = (service: NotificationsService) =>
  service.passwordReset('a@test.local', 'A', 'token');

beforeAll(() => Logger.overrideLogger(false)); // sin ruido de logs en los tests

describe('NotificationsService: reintentos de correo', () => {
  it('reintenta una falla pasajera y usa la misma clave de idempotencia', async () => {
    const { service, calls } = setup([fail('rate_limit_exceeded', 429)]);
    await reset(service);
    expect(calls).toHaveLength(2);
    expect(calls[0].idempotencyKey).toBeTruthy();
    expect(calls[1].idempotencyKey).toBe(calls[0].idempotencyKey);
  });

  it('reintenta si se cae la conexión (excepción) y se rinde tras 3 intentos sin lanzar', async () => {
    const { service, calls } = setup([
      new Error('ECONNRESET'),
      fail('application_error'),
      fail('internal_server_error', 500),
      fail('internal_server_error', 500),
    ]);
    await expect(reset(service)).resolves.toBeUndefined();
    expect(calls).toHaveLength(3);
  });

  it('no reintenta errores definitivos', async () => {
    const { service, calls } = setup([fail('validation_error', 422)]);
    await reset(service);
    expect(calls).toHaveLength(1);
  });

  it('cada correo tiene su propia clave de idempotencia', async () => {
    const { service, calls } = setup([]);
    await reset(service);
    await reset(service);
    expect(calls[0].idempotencyKey).not.toBe(calls[1].idempotencyKey);
  });
});

describe('NotificationsService: cliente borrado', () => {
  it('no le escribe a un cliente borrado (correo @invalid)', async () => {
    const { service, calls } = setup([]);
    await service.passwordReset('borrado-c1@invalid', 'A', 'token');
    expect(calls).toEqual([]);
  });

  it('de varios destinatarios, solo deja fuera al borrado', async () => {
    const { service, calls } = setup([]);
    await (
      service as unknown as {
        send(label: string, email: object): Promise<void>;
      }
    ).send('prueba', {
      from: 'x@test.local',
      to: ['a@test.local', 'borrado-c2@INVALID'],
      subject: 's',
      html: 'h',
    });
    expect(calls.map((c) => c.to)).toEqual([['a@test.local']]);
  });
});

// Una reserva anotada desde el panel puede no tener el correo del cliente
// (docs/plan-reservas-panel.md): no se le escribe nada
describe('NotificationsService: cliente sin correo', () => {
  it('no le escribe la confirmación, la cancelación ni el servicio listo', async () => {
    const { service, calls } = setup([]);
    const common = {
      to: null,
      customerName: 'Ana',
      businessName: 'Taller',
      serviceName: 'Corte',
      startsAt: new Date('2026-12-01T15:00:00Z'),
      timezone: 'America/Santiago',
    };
    await service.bookingConfirmed({
      ...common,
      manageToken: 'tok',
      businessAddress: null,
      cancelNoticeMinutes: 120,
    });
    await service.bookingCancelledByBusiness({
      ...common,
      businessSlug: 'taller',
      businessPhone: null,
      reason: null,
    });
    await service.bookingCompleted({
      ...common,
      businessPhone: null,
      businessAddress: null,
    });
    expect(calls).toEqual([]);
  });

  it('al negocio le llega la reserva con solo el teléfono, o solo el nombre', async () => {
    const { service, calls } = setup([]);
    const data = {
      to: 'duena@test.local',
      recipientName: 'Carla',
      businessName: 'Canchas',
      customerName: 'Ana',
      customerEmail: null,
      customerPhone: '+56 9 1111 2222',
      serviceName: 'Arriendo',
      memberName: 'Cancha 1',
      notes: null,
      startsAt: new Date('2026-12-01T23:00:00Z'),
      timezone: 'America/Santiago',
      agendaDate: '2026-12-01',
    };
    await service.newBookingForStaff(data);
    await service.newBookingForStaff({ ...data, customerPhone: null });
    expect(calls[0].html).toContain('<li>Ana · +56 9 1111 2222</li>');
    expect(calls[1].html).toContain('<li>Ana</li>');
  });
});

describe('NotificationsService: confirmación de reserva', () => {
  const booking = {
    to: 'cliente@test.local',
    customerName: 'Ana',
    businessName: 'Taller',
    serviceName: 'Corte',
    startsAt: new Date('2026-12-01T15:00:00Z'),
    timezone: 'America/Santiago',
    manageToken: 'tok',
    cancelNoticeMinutes: 120,
  };

  it('incluye la dirección con su enlace a Google Maps, escapada', async () => {
    const { service, calls } = setup([]);
    await service.bookingConfirmed({
      ...booking,
      businessAddress: 'Av. Matta & Lira 100, Ñuñoa',
    });
    const html = calls[0].html ?? '';
    expect(html).toContain(
      'href="https://www.google.com/maps/search/?api=1&amp;query=Av.%20Matta%20%26%20Lira%20100%2C%20%C3%91u%C3%B1oa"',
    );
    expect(html).toContain('>Av. Matta &amp; Lira 100, Ñuñoa</a>');
  });

  it('sin dirección no muestra la línea', async () => {
    const { service, calls } = setup([]);
    await service.bookingConfirmed({ ...booking, businessAddress: null });
    expect(calls[0].html).not.toContain('Dirección');
  });

  // Hasta cuándo puede cancelar con el enlace (docs/plan-cancelacion.md)
  describe('el plazo para cancelar', () => {
    // Jueves 17 de diciembre de 2026, 14:00 en Santiago (verano, UTC-3)
    const startsAt = new Date('2026-12-17T17:00:00Z');
    const html = async (cancelNoticeMinutes: number | null, now: string) => {
      jest.useFakeTimers({ now: new Date(now), doNotFake: ['setTimeout'] });
      try {
        const { service, calls } = setup([]);
        await service.bookingConfirmed({
          ...booking,
          businessName: 'Taller <Lira>',
          startsAt,
          businessAddress: null,
          cancelNoticeMinutes,
        });
        return calls[0].html ?? '';
      } finally {
        jest.useRealTimers();
      }
    };

    it('dice hasta cuándo, con el plazo del negocio', async () => {
      expect(await html(120, '2026-12-15T12:00:00Z')).toContain(
        '<a href="http://localhost:3001/reserva/tok">administrar mi reserva</a>. Puedes cancelarla con ese enlace hasta el jueves 17 de diciembre a las 12:00.',
      );
      expect(await html(0, '2026-12-15T12:00:00Z')).toContain(
        'hasta el jueves 17 de diciembre a las 14:00.',
      );
    });

    it('hecha dentro del plazo: que hable con el negocio', async () => {
      const text = await html(120, '2026-12-17T16:00:00Z');
      expect(text).toContain(
        '<a href="http://localhost:3001/reserva/tok">ver mi reserva</a>. Ya no se puede cancelar por el enlace: si necesitas cancelarla, comunícate con Taller &lt;Lira&gt;.',
      );
      expect(text).not.toContain('administrar mi reserva');
    });

    it('si el negocio no deja cancelar con el enlace, no ofrece cancelarla', async () => {
      const text = await html(null, '2026-12-01T12:00:00Z');
      expect(text).toContain(
        'Para verla: <a href="http://localhost:3001/reserva/tok">ver mi reserva</a>. Si necesitas cancelarla, comunícate con Taller &lt;Lira&gt;.',
      );
      expect(text).not.toContain('Puedes cancelarla');
    });
  });
});

describe('NotificationsService: servicio listo', () => {
  const data = {
    to: 'cliente@test.local',
    customerName: 'Ana <b>',
    businessName: 'Taller & Cía',
    businessPhone: '+56 9 1234 5678',
    businessAddress: 'Av. Matta 100, Ñuñoa',
    serviceName: 'Lavado + Encerado',
  };

  it('le dice al cliente que su servicio está listo, con dirección y teléfono, escapado', async () => {
    const { service, calls } = setup([]);
    await service.bookingCompleted(data);
    const html = calls[0].html ?? '';
    expect(calls[0].to).toBe('cliente@test.local');
    expect(html).toContain('Hola Ana &lt;b&gt;');
    expect(html).toContain('<strong>Taller &amp; Cía</strong> terminó tu');
    expect(html).toContain('<strong>Lavado + Encerado</strong>');
    expect(html).toContain(
      'href="https://www.google.com/maps/search/?api=1&amp;query=Av.%20Matta%20100%2C%20%C3%91u%C3%B1oa"',
    );
    expect(html).toContain(
      'escribir por WhatsApp al <a href="https://wa.me/56912345678">+56 9 1234 5678</a>',
    );
  });

  it('el asunto lleva el nombre del negocio sin escapar (es texto plano)', async () => {
    const { service, calls } = setup([]);
    await service.bookingCompleted(data);
    expect(calls[0].subject).toBe('Tu servicio en Taller & Cía está listo');
    expect(calls[0].html).toContain('. Ya puedes pasar a buscarlo.');
  });

  it('un rubro sin textos propios usa los de siempre', async () => {
    const { service, calls } = setup([]);
    await service.bookingCompleted({ ...data, businessKind: 'MECHANIC' });
    expect(calls[0].subject).toBe('Tu servicio en Taller & Cía está listo');
  });

  it('las fotos van dentro del correo (cid) y como adjuntos en línea', async () => {
    const { service, calls } = setup([]);
    const jpg = Buffer.from([0xff, 0xd8, 0xff]);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    await service.bookingCompleted({
      ...data,
      photos: [
        { content: jpg, mime: 'image/jpeg', ext: 'jpg' },
        { content: png, mime: 'image/png', ext: 'png' },
      ],
    });
    expect(calls[0].attachments).toEqual([
      {
        filename: 'foto-1.jpg',
        content: jpg,
        contentType: 'image/jpeg',
        contentId: 'foto-1',
      },
      {
        filename: 'foto-2.png',
        content: png,
        contentType: 'image/png',
        contentId: 'foto-2',
      },
    ]);
    const html = calls[0].html ?? '';
    expect(html).toContain('fotos de cómo quedó');
    expect(html).toContain('src="cid:foto-1"');
    expect(html).toContain('src="cid:foto-2"');
  });

  it('sin fotos no hay adjuntos ni galería', async () => {
    const { service, calls } = setup([]);
    await service.bookingCompleted(data);
    expect(calls[0].attachments).toBeUndefined();
    expect(calls[0].html).not.toContain('cid:');
  });

  it('sin dirección ni teléfono no muestra esas líneas', async () => {
    const { service, calls } = setup([]);
    await service.bookingCompleted({
      ...data,
      businessAddress: null,
      businessPhone: null,
    });
    expect(calls[0].html).not.toContain('Dirección');
    expect(calls[0].html).not.toContain('Si tienes dudas');
  });
});

describe('NotificationsService: ayuda y sugerencias', () => {
  const data = {
    id: 'req1',
    kind: 'PROBLEM' as const,
    message: 'No puedo <b>guardar</b> el horario\nSale un error rojo',
    page: '/dashboard/hours',
    userAgent: 'Mozilla/5.0 (Android)',
    createdAt: new Date('2032-01-20T15:00:00Z'),
    userName: 'Ana',
    userEmail: 'ana@test.local',
    memberName: 'Ana P.',
    role: 'STAFF',
    businessName: 'Peluquería & Co',
    businessSlug: 'peluqueria',
  };

  it('llega al buzón del equipo, con el correo del usuario para responder', async () => {
    const { service, calls } = setup([]);
    Object.assign(service, { supportEmail: 'equipo@test.local' });
    await service.supportRequest(data);
    expect(calls).toHaveLength(1);
    expect(calls[0].to).toBe('equipo@test.local');
    expect(calls[0].replyTo).toBe('ana@test.local');
    // Solo la primera línea del mensaje va en el asunto
    expect(calls[0].subject).toBe(
      '[Problema] Peluquería & Co: No puedo <b>guardar</b> el horario',
    );
    expect(calls[0].html).toContain('No puedo &lt;b&gt;guardar&lt;/b&gt;');
    expect(calls[0].html).toContain('Peluquería &amp; Co');
    expect(calls[0].html).toContain('profesional');
    expect(calls[0].html).toContain('/dashboard/hours');
    expect(calls[0].html).toContain('Mozilla/5.0 (Android)');
  });

  it('dice el rol de quien escribe: dueño o recepción', async () => {
    const { service, calls } = setup([]);
    Object.assign(service, { supportEmail: 'equipo@test.local' });
    await service.supportRequest({ ...data, role: 'OWNER' });
    await service.supportRequest({ ...data, role: 'RECEPTION' });
    expect(calls[0].html).toContain('dueño de');
    expect(calls[1].html).toContain('recepción de');
  });

  it('acorta un asunto largo', async () => {
    const { service, calls } = setup([]);
    Object.assign(service, { supportEmail: 'equipo@test.local' });
    await service.supportRequest({
      ...data,
      kind: 'SUGGESTION',
      message: 'x'.repeat(100),
    });
    expect(calls[0].subject).toBe(
      `[Sugerencia] Peluquería & Co: ${'x'.repeat(60)}…`,
    );
  });

  it('sin SUPPORT_EMAIL no envía (el mensaje queda en la base)', async () => {
    const { service, calls } = setup([]);
    await service.supportRequest(data);
    expect(calls).toHaveLength(0);
  });
});

describe('NotificationsService: negocio nuevo', () => {
  const data = {
    businessName: 'Peluquería & Co',
    businessSlug: 'peluqueria-co',
    createdAt: new Date('2032-01-20T15:00:00Z'),
    verifiedAt: new Date('2032-01-20T15:05:00Z'),
    ownerName: 'Ana <b>',
    ownerEmail: 'ana@test.local',
  };

  it('llega al buzón del equipo, con el correo del dueño para responder', async () => {
    const { service, calls } = setup([], {
      FRONTEND_URL: 'https://reservahoy.cl',
    });
    Object.assign(service, { supportEmail: 'equipo@test.local' });
    await service.newBusiness(data);
    expect(calls).toHaveLength(1);
    expect(calls[0].to).toBe('equipo@test.local');
    expect(calls[0].replyTo).toBe('ana@test.local');
    expect(calls[0].subject).toBe('Nuevo negocio: Peluquería & Co');
    expect(calls[0].html).toContain('Peluquería &amp; Co');
    expect(calls[0].html).toContain('https://reservahoy.cl/peluqueria-co');
    expect(calls[0].html).toContain('Ana &lt;b&gt; (ana@test.local)');
    // En hora de Chile (verano: UTC-3)
    expect(calls[0].html).toContain('Se registró: 20 de enero 2032, 12:00');
    expect(calls[0].html).toContain(
      'Confirmó el correo: 20 de enero 2032, 12:05',
    );
  });

  it('sin SUPPORT_EMAIL no envía', async () => {
    const { service, calls } = setup([]);
    await service.newBusiness(data);
    expect(calls).toHaveLength(0);
  });
});

describe('NotificationsService: cancelación por el negocio', () => {
  const data = {
    to: 'cliente@test.local',
    customerName: 'Ana <b>',
    businessName: 'Taller & Cía',
    businessSlug: 'taller',
    businessPhone: '+56 9 1234 5678',
    serviceName: 'Corte + Barba',
    // 12:00 en Santiago (verano, UTC-3)
    startsAt: new Date('2026-12-01T15:00:00Z'),
    timezone: 'America/Santiago',
    reason: 'Se cortó la luz <script>',
  };

  it('le dice qué se canceló, cuándo y por qué, escapado, con el enlace para reservar otra hora', async () => {
    const { service, calls } = setup([]);
    await service.bookingCancelledByBusiness(data);
    const html = calls[0].html ?? '';
    expect(calls[0].to).toBe('cliente@test.local');
    expect(calls[0].subject).toBe('Tu reserva en Taller & Cía fue cancelada');
    expect(html).toContain('Hola Ana &lt;b&gt;');
    expect(html).toContain('<strong>Taller &amp; Cía</strong> canceló');
    expect(html).toContain('<strong>Corte + Barba</strong>');
    expect(html).toContain(
      '<strong>martes 1 de diciembre a las 12:00</strong>',
    );
    expect(html).toContain('Motivo: Se cortó la luz &lt;script&gt;');
    expect(html).toContain('href="http://localhost:3001/taller"');
    expect(html).toContain(
      'escribir por WhatsApp al <a href="https://wa.me/56912345678">+56 9 1234 5678</a>',
    );
    expect(html).not.toMatch(/<b>|<script>/);
  });

  it('sin motivo ni teléfono no muestra esas líneas', async () => {
    const { service, calls } = setup([]);
    await service.bookingCancelledByBusiness({
      ...data,
      reason: null,
      businessPhone: null,
    });
    const html = calls[0].html ?? '';
    expect(html).not.toContain('Motivo');
    expect(html).not.toContain('Si tienes dudas');
  });

  it('un teléfono fijo (sin WhatsApp) queda para llamar', async () => {
    const { service, calls } = setup([]);
    await service.bookingCancelledByBusiness({
      ...data,
      businessPhone: '+56 2 2123 4567',
    });
    const html = calls[0].html ?? '';
    expect(html).toContain('puedes llamar al +56 2 2123 4567.');
    expect(html).not.toContain('wa.me');
  });

  it('el enlace usa la dirección pública del sitio', async () => {
    const { service, calls } = setup([], {
      FRONTEND_URL: 'https://reservahoy.cl',
    });
    await service.bookingCancelledByBusiness(data);
    expect(calls[0].html).toContain('href="https://reservahoy.cl/taller"');
  });

  it('pagada: dice lo pagado y que la devolución la hace el negocio según la política aceptada', async () => {
    const { service, calls } = setup([]);
    await service.bookingCancelledByBusiness({
      ...data,
      paid: { amount: 6000, policy: 'Se devuelve <i>avisando</i> antes.' },
    });
    const html = calls[0].html ?? '';
    expect(html).toContain('Habías pagado <strong>$6.000</strong>');
    expect(html).toContain('Taller &amp; Cía lo hace desde su cuenta');
    expect(html).toContain('Se devuelve &lt;i&gt;avisando&lt;/i&gt; antes.');
    // Sin pago, nada de eso
    await service.bookingCancelledByBusiness(data);
    expect(calls[1].html).not.toContain('Mercado Pago');
  });
});

describe('NotificationsService: cancelación de una reserva pagada, a los dueños', () => {
  const data = {
    to: 'duena@test.local',
    recipientName: 'Ana',
    businessName: 'Taller & Cía',
    customerName: 'Clienta <b>',
    customerEmail: 'clienta@test.local',
    customerPhone: '+56 9 8765 4321',
    serviceName: 'Corte',
    memberName: 'Diego',
    startsAt: new Date('2026-12-01T15:00:00Z'),
    timezone: 'America/Santiago',
    agendaDate: '2026-12-01',
    amount: 6000,
    policy: 'Se devuelve avisando antes.',
    cancelledBy: null,
  };

  it('el cliente con su enlace: lo pagado, sus datos, la política y la agenda de ese día', async () => {
    const { service, calls } = setup([]);
    await service.paidBookingCancelledForOwner(data);
    const html = calls[0].html ?? '';
    expect(calls[0].to).toBe('duena@test.local');
    expect(calls[0].subject).toBe(
      'Reserva pagada cancelada: Clienta <b> había pagado $6.000',
    );
    expect(html).toContain(
      'Clienta &lt;b&gt; canceló con su enlace una reserva que había pagado',
    );
    expect(html).toContain('martes 1 de diciembre a las 12:00, con Diego');
    expect(html).toContain('clienta@test.local · +56 9 8765 4321');
    expect(html).toContain('Pagó <strong>$6.000</strong>');
    expect(html).toContain('Se devuelve avisando antes.');
    expect(html).toContain(
      'href="http://localhost:3001/dashboard/agenda?date=2026-12-01"',
    );
    expect(html).not.toContain('<b>');
  });

  it('un profesional: dice quién la canceló', async () => {
    const { service, calls } = setup([]);
    await service.paidBookingCancelledForOwner({
      ...data,
      cancelledBy: 'Diego',
    });
    expect(calls[0].html).toContain(
      'Diego canceló desde la Agenda una reserva que Clienta &lt;b&gt; había pagado',
    );
  });
});

describe('NotificationsService: pago sin reserva', () => {
  const base = {
    businessName: 'Taller & Cía',
    customerName: 'Clienta <b>',
    serviceName: 'Corte <i>',
    startsAt: new Date('2026-12-01T15:00:00Z'),
    timezone: 'America/Santiago',
    amount: 6000,
    reason: 'taken' as const,
  };
  const customer = {
    ...base,
    to: 'clienta@test.local',
    businessPhone: '+56 9 1234 5678',
  };
  const owner = {
    ...base,
    to: 'duena@test.local',
    recipientName: 'Ana',
    memberName: 'Diego',
    customerEmail: 'clienta@test.local',
    customerPhone: '+56 9 8765 4321',
    agendaDate: '2026-12-01',
  };

  it('al cliente: su pago llegó pero la hora no, y que el negocio le devuelve o le da otra hora, escapado', async () => {
    const { service, calls } = setup([]);
    await service.unmatchedPaymentForCustomer(customer);
    const html = calls[0].html ?? '';
    expect(calls[0].to).toBe('clienta@test.local');
    expect(calls[0].subject).toBe(
      'Tu pago en Taller & Cía: la reserva no quedó confirmada',
    );
    expect(html).toContain('Hola Clienta &lt;b&gt;');
    expect(html).toContain('Recibimos tu pago de <strong>$6.000</strong>');
    expect(html).toContain('<strong>Corte &lt;i&gt;</strong>');
    expect(html).toContain('<strong>Taller &amp; Cía</strong>');
    expect(html).toContain('martes 1 de diciembre a las 12:00');
    expect(html).toContain('la hora la tomó otra reserva');
    expect(html).toMatch(
      /para que te devuelva el\s+pago o te ofrezca otra hora/,
    );
    expect(html).toContain(
      'escribir por WhatsApp al <a href="https://wa.me/56912345678">+56 9 1234 5678</a>',
    );
    expect(html).not.toContain('<b>');
    expect(html).not.toContain('<i>');
  });

  it('al cliente: si la reserva se canceló lo dice, y sin teléfono no muestra la línea', async () => {
    const { service, calls } = setup([]);
    await service.unmatchedPaymentForCustomer({
      ...customer,
      reason: 'cancelled',
      businessPhone: null,
    });
    const html = calls[0].html ?? '';
    expect(html).toContain(
      'la reserva se canceló antes de que llegara el pago',
    );
    expect(html).not.toContain('Si tienes dudas');
  });

  it('a los dueños: lo pagado, los datos del cliente para devolverle y la agenda de ese día, escapado', async () => {
    const { service, calls } = setup([]);
    await service.unmatchedPaymentForOwner(owner);
    const html = calls[0].html ?? '';
    expect(calls[0].to).toBe('duena@test.local');
    expect(calls[0].subject).toBe('Pago sin reserva: Clienta <b> pagó $6.000');
    expect(html).toContain('Hola Ana');
    expect(html).toContain('Clienta &lt;b&gt; pagó <strong>$6.000</strong>');
    expect(html).toContain('la hora la tomó otra reserva');
    expect(html).toContain('<strong>Corte &lt;i&gt;</strong>');
    expect(html).toContain('martes 1 de diciembre a las 12:00, con Diego');
    expect(html).toContain(
      'Clienta &lt;b&gt; · clienta@test.local · +56 9 8765 4321',
    );
    expect(html).toContain('devuélvele el pago desde Mercado Pago');
    expect(html).toContain(
      'href="http://localhost:3001/dashboard/agenda?date=2026-12-01"',
    );
    expect(html).not.toContain('<b>');
    expect(html).not.toContain('<i>');
  });

  it('a los dueños: sin teléfono del cliente queda solo el correo', async () => {
    const { service, calls } = setup([]);
    await service.unmatchedPaymentForOwner({
      ...owner,
      reason: 'cancelled',
      customerPhone: null,
    });
    const html = calls[0].html ?? '';
    expect(html).toContain('Clienta &lt;b&gt; · clienta@test.local</li>');
    expect(html).toContain(
      'la reserva se canceló antes de que llegara el pago',
    );
  });
});

describe('NotificationsService: Mercado Pago rechazó la conexión', () => {
  const data = {
    to: 'duena@test.local',
    recipientName: 'Ana',
    businessName: 'Taller & Cía',
  };
  const unpaid = {
    amount: 6000,
    timezone: 'America/Santiago',
    startsAt: new Date('2026-12-01T15:00:00Z'),
    serviceName: 'Corte',
    memberName: 'Diego',
    customerName: 'Clienta <b>',
    customerEmail: 'clienta@test.local',
    customerPhone: '+56 9 8765 4321',
  };

  it('sin reservas pagándose: pide reconectar y nada más', async () => {
    const { service, calls } = setup([]);
    await service.paymentAccountDisconnected({ ...data, unpaid: [] });
    const html = calls[0].html ?? '';
    expect(calls[0].subject).toBe(
      'Vuelve a conectar Mercado Pago en Taller & Cía',
    );
    expect(html).toContain('Taller &amp; Cía');
    expect(html).not.toContain('se estaba');
  });

  it('lista las que se estaban pagando, con los datos del cliente, escapados', async () => {
    const { service, calls } = setup([]);
    await service.paymentAccountDisconnected({ ...data, unpaid: [unpaid] });
    const html = calls[0].html ?? '';
    expect(html).toContain('una reserva se estaba pagando');
    expect(html).toContain('martes 1 de diciembre a las 12:00');
    expect(html).toContain('Clienta &lt;b&gt;');
    expect(html).toContain('clienta@test.local · +56 9 8765 4321');
    expect(html).toContain('$6.000');
    expect(html).toContain(
      'Al conectar de nuevo la misma cuenta las revisamos',
    );
    expect(html).not.toContain('<b>');

    await service.paymentAccountDisconnected({
      ...data,
      unpaid: [unpaid, { ...unpaid, customerPhone: null }],
    });
    expect(calls[1].html).toContain('2 reservas se estaban pagando');
  });
});

describe('NotificationsService: reserva nueva al negocio', () => {
  // Lo que escribió el cliente en la página pública llega al correo del
  // negocio: todo va escapado
  const data = {
    to: 'duena@test.local',
    recipientName: 'Carla',
    businessName: 'Taller & Cía',
    customerName: 'Ana <img src=x>',
    customerEmail: 'ana@test.local',
    customerPhone: '+56 9 1111 2222',
    serviceName: 'Corte',
    memberName: 'Diego',
    notes: 'Llego <b>tarde</b> & con mi perro',
    // 23:00 del lunes 30 de noviembre en Santiago: ya es martes en UTC
    startsAt: new Date('2026-12-01T02:00:00Z'),
    timezone: 'America/Santiago',
    agendaDate: '2026-11-30',
  };

  it('trae la reserva, el cliente y su nota, escapados', async () => {
    const { service, calls } = setup([]);
    await service.newBookingForStaff(data);
    const html = calls[0].html ?? '';
    expect(calls[0].to).toBe('duena@test.local');
    expect(calls[0].subject).toMatch(
      /^Nueva reserva: Ana <img src=x>, lun .*23:00$/,
    );
    expect(html).toContain('Hola Carla');
    expect(html).toContain('<strong>Taller &amp; Cía</strong>');
    expect(html).toContain('lunes 30 de noviembre a las 23:00, con Diego');
    expect(html).toContain(
      'Ana &lt;img src=x&gt; · ana@test.local · +56 9 1111 2222',
    );
    expect(html).toContain(
      'Nota: Llego &lt;b&gt;tarde&lt;/b&gt; &amp; con mi perro',
    );
    expect(html).not.toMatch(/<img|<b>/);
  });

  it('el enlace abre la agenda en el día de la reserva, en la zona del negocio', async () => {
    const { service, calls } = setup([]);
    await service.newBookingForStaff(data);
    const html = calls[0].html ?? '';
    expect(html).toContain(
      'href="http://localhost:3001/dashboard/agenda?date=2026-11-30"',
    );
    expect(html).toContain('href="http://localhost:3001/dashboard/settings"');
  });

  // Una reserva de madrugada (martes 00:30) en la jornada del lunes: el correo
  // dice la fecha real y el enlace abre el lunes, donde aparece (agendaDate)
  it('de madrugada, el enlace abre el día de la jornada y el texto dice la fecha real', async () => {
    const { service, calls } = setup([]);
    await service.newBookingForStaff({
      ...data,
      startsAt: new Date('2026-12-01T03:30:00Z'),
      agendaDate: '2026-11-30',
    });
    const html = calls[0].html ?? '';
    expect(html).toContain('martes 1 de diciembre a las 00:30, con Diego');
    expect(html).toContain(
      'href="http://localhost:3001/dashboard/agenda?date=2026-11-30"',
    );
  });

  it('sin teléfono ni nota no muestra esas líneas', async () => {
    const { service, calls } = setup([]);
    await service.newBookingForStaff({
      ...data,
      customerPhone: null,
      notes: null,
    });
    const html = calls[0].html ?? '';
    expect(html).toContain('Ana &lt;img src=x&gt; · ana@test.local</li>');
    expect(html).not.toContain('Nota:');
  });
});

describe('NotificationsService: verificación de correo e invitación', () => {
  it('la verificación lleva el enlace con el token y el nombre escapado', async () => {
    const { service, calls } = setup([]);
    await service.emailVerification('nuevo@test.local', 'Ana & Co', 'a1b2c3');
    expect(calls[0].to).toBe('nuevo@test.local');
    expect(calls[0].subject).toBe('Confirma tu correo en Reservahoy');
    expect(calls[0].html).toContain('Hola Ana &amp; Co');
    expect(calls[0].html).toContain(
      'href="http://localhost:3001/verify-email?token=a1b2c3"',
    );
  });

  it('la invitación dice quién invita y a qué negocio, con su enlace', async () => {
    const { service, calls } = setup([], {
      FRONTEND_URL: 'https://reservahoy.cl',
    });
    await service.memberInvitation({
      to: 'diego@test.local',
      memberName: 'Diego <i>',
      businessName: 'Taller & Cía',
      inviterName: 'Carla "La jefa"',
      token: 'f00d',
    });
    const html = calls[0].html ?? '';
    expect(calls[0].to).toBe('diego@test.local');
    expect(calls[0].subject).toBe('Te invitaron a Taller & Cía en Reservahoy');
    expect(html).toContain('Hola Diego &lt;i&gt;');
    expect(html).toContain('Carla &quot;La jefa&quot; te invitó');
    expect(html).toContain('<strong>Taller &amp; Cía</strong>');
    expect(html).toContain('href="https://reservahoy.cl/invitacion/f00d"');
    expect(html).toContain('administrar la agenda y el negocio');
  });

  it('la invitación como recepción dice que manejará la agenda', async () => {
    const { service, calls } = setup();
    await service.memberInvitation({
      to: 'rita@test.local',
      memberName: 'Rita',
      businessName: 'Peluquería',
      inviterName: 'Camila',
      role: 'RECEPTION',
      token: 'f00d',
    });
    const html = calls[0].html ?? '';
    expect(html).toContain('<strong>Peluquería</strong> como recepción');
    expect(html).toContain('manejar la agenda de todo el equipo');
    expect(html).not.toContain('administrar la agenda y el negocio');
  });
});

describe('NotificationsService: sin RESEND_API_KEY', () => {
  it('no envía ni lanza: deja un aviso en el log', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    try {
      const service = new NotificationsService({
        get: () => undefined,
      } as unknown as ConfigService);
      await expect(
        service.emailVerification('a@test.local', 'Ana', 'token'),
      ).resolves.toBeUndefined();
      expect(warn).toHaveBeenCalledWith(
        'RESEND_API_KEY no configurada: correo "verificación de correo" omitido',
      );
    } finally {
      warn.mockRestore();
    }
  });
});

describe('mapsUrl', () => {
  it('arma la búsqueda de Google Maps con la dirección codificada', () => {
    expect(mapsUrl('Av. Providencia 1234, Providencia')).toBe(
      'https://www.google.com/maps/search/?api=1&query=Av.%20Providencia%201234%2C%20Providencia',
    );
  });
});

describe('isTransient', () => {
  it.each([
    ['rate_limit_exceeded', 429, true],
    ['application_error', null, true],
    ['internal_server_error', 500, true],
    ['daily_quota_exceeded', 429, false],
    ['invalid_api_key', 403, false],
    ['validation_error', 422, false],
  ])('%s (%s) → %s', (name, statusCode, expected) => {
    expect(isTransient({ name, message: '', statusCode })).toBe(expected);
  });
});

// Productos sumados a la reserva (docs/plan-productos.md, PR 2c): cada correo
// los nombra con su cantidad, escapados; sin productos no hay línea
describe('NotificationsService: productos de la reserva', () => {
  const products = [
    { name: 'Cera <mate>', quantity: 2 },
    { name: 'Bálsamo & aceite', quantity: 1 },
  ];
  const listed = 'Cera &lt;mate&gt; × 2, Bálsamo &amp; aceite × 1';
  const when = {
    startsAt: new Date('2026-12-01T15:00:00Z'),
    timezone: 'America/Santiago',
  };
  const customer = {
    to: 'cliente@test.local',
    customerName: 'Ana',
    businessName: 'Taller',
    serviceName: 'Corte',
  };

  it('la confirmación, la cancelación y el servicio listo los nombran', async () => {
    const { service, calls } = setup([]);
    await service.bookingConfirmed({
      ...customer,
      ...when,
      manageToken: 'tok',
      businessAddress: null,
      products,
      cancelNoticeMinutes: 120,
    });
    await service.bookingCancelledByBusiness({
      ...customer,
      ...when,
      businessSlug: 'taller',
      businessPhone: null,
      reason: null,
      products,
    });
    await service.bookingCompleted({
      ...customer,
      businessPhone: null,
      businessAddress: null,
      products,
    });
    expect(calls.map((c) => c.html)).toEqual([
      expect.stringContaining(`<p>Sumaste a tu reserva: ${listed}.</p>`),
      expect.stringContaining(`<p>La reserva incluía: ${listed}.</p>`),
      expect.stringContaining(`<p>Incluye: ${listed}.</p>`),
    ]);
  });

  it('al negocio, cada uno en su línea bajo el servicio', async () => {
    const { service, calls } = setup([]);
    await service.newBookingForStaff({
      ...when,
      to: 'duena@test.local',
      recipientName: 'Carla',
      businessName: 'Taller',
      customerName: 'Ana',
      customerEmail: null,
      customerPhone: '+56 9 1111 2222',
      serviceName: 'Corte',
      memberName: 'Diego',
      notes: null,
      agendaDate: '2026-12-01',
      products,
    });
    expect(calls[0].html).toMatch(
      /<li><strong>Corte<\/strong><\/li>\s*<li>\+ Cera &lt;mate&gt; × 2<\/li><li>\+ Bálsamo &amp; aceite × 1<\/li>/,
    );
  });

  it('sin productos no hay línea', async () => {
    const { service, calls } = setup([]);
    await service.bookingConfirmed({
      ...customer,
      ...when,
      manageToken: 'tok',
      businessAddress: null,
      products: [],
      cancelNoticeMinutes: 120,
    });
    await service.bookingCompleted({
      ...customer,
      businessPhone: null,
      businessAddress: null,
    });
    expect(calls[0].html).not.toContain('Sumaste');
    expect(calls[1].html).not.toContain('Incluye');
  });
});

describe('NotificationsService: pedidos de productos', () => {
  const products = [
    { name: 'Filtro <de> aceite', quantity: 2, unitPrice: 8990 },
    { name: 'Aceite 5W-30', quantity: 1, unitPrice: 15000 },
  ];
  const customer = {
    to: 'clienta@test.local',
    customerName: 'Clienta',
    businessName: 'Taller & Co',
    businessPhone: '+56 9 1111 2222',
    products,
    total: 32980,
  };
  const pickup = {
    ...customer,
    manageToken: 'tok123',
    businessAddress: 'Av. Siempre Viva 742',
    hours: ['Lunes a viernes: 09:00 a 18:00', 'Sábado: 10:00 a 14:00'],
  };
  const staff = {
    to: 'duena@test.local',
    recipientName: 'Dueña',
    businessName: 'Taller & Co',
    customerName: 'Clienta',
    customerEmail: 'clienta@test.local',
    customerPhone: '+56912345678',
    products,
    total: 32980,
    notes: 'Lo retira <mi> hermano',
  };

  it('pedido recibido: productos con su precio, total, dónde y cuándo retirarlo y el enlace', async () => {
    const { service, calls } = setup([], {
      FRONTEND_URL: 'https://reservahoy.cl',
    });
    await service.orderReceived(pickup);
    expect(calls).toHaveLength(1);
    const [email] = calls;
    expect(email.to).toBe('clienta@test.local');
    expect(email.subject).toBe('Recibimos tu pedido en Taller & Co');
    expect(email.html).toContain(
      '<li>Filtro &lt;de&gt; aceite × 2: $17.980</li>',
    );
    expect(email.html).toContain('<li>Aceite 5W-30 × 1: $15.000</li>');
    expect(email.html).toContain('Total: <strong>$32.980</strong>');
    expect(email.html).toContain('Se paga al retirar');
    expect(email.html).toContain('cuando esté listo para retirar');
    expect(email.html).toContain(
      mapsUrl('Av. Siempre Viva 742').replace('&', '&amp;'),
    );
    expect(email.html).toContain('<li>Lunes a viernes: 09:00 a 18:00</li>');
    expect(email.html).toContain('https://reservahoy.cl/pedido/tok123');
    expect(email.html).toContain('https://wa.me/56911112222');
  });

  it('sin dirección ni horario no los menciona', async () => {
    const { service, calls } = setup([]);
    await service.orderReceived({
      ...pickup,
      businessAddress: null,
      hours: [],
    });
    expect(calls[0].html).not.toContain('Dirección');
    expect(calls[0].html).not.toContain('Horario');
  });

  it('listo para retirar', async () => {
    const { service, calls } = setup([], {
      FRONTEND_URL: 'https://reservahoy.cl',
    });
    await service.orderReady(pickup);
    expect(calls[0].subject).toBe(
      'Tu pedido en Taller & Co está listo para retirar',
    );
    expect(calls[0].html).toContain('Puedes pasar a retirarlo');
    expect(calls[0].html).toContain('Total: <strong>$32.980</strong>');
    expect(calls[0].html).toContain('<li>Sábado: 10:00 a 14:00</li>');
    expect(calls[0].html).toContain('https://reservahoy.cl/pedido/tok123');
  });

  it('cancelado por el negocio, con y sin motivo', async () => {
    const { service, calls } = setup([], {
      FRONTEND_URL: 'https://reservahoy.cl',
    });
    const cancelled = {
      ...customer,
      businessSlug: 'taller',
      reason: 'Sin <stock>',
    };
    await service.orderCancelledByBusiness(cancelled);
    await service.orderCancelledByBusiness({ ...cancelled, reason: null });
    expect(calls[0].subject).toBe('Tu pedido en Taller & Co fue cancelado');
    expect(calls[0].html).toContain('<li>Filtro &lt;de&gt; aceite × 2</li>');
    expect(calls[0].html).toContain('Motivo: Sin &lt;stock&gt;');
    expect(calls[0].html).toContain('https://reservahoy.cl/taller');
    expect(calls[1].html).not.toContain('Motivo');
  });

  it('pedido nuevo y cancelado por el cliente, a quienes manejan los pedidos', async () => {
    const { service, calls } = setup([], {
      FRONTEND_URL: 'https://reservahoy.cl',
    });
    await service.newOrderForStaff(staff);
    await service.orderCancelledByCustomer({ ...staff, notes: null });
    expect(calls[0].to).toBe('duena@test.local');
    expect(calls[0].subject).toBe('Nuevo pedido: Clienta');
    expect(calls[0].html).toContain('Total: <strong>$32.980</strong>');
    expect(calls[0].html).toContain(
      'Clienta · clienta@test.local · +56912345678',
    );
    expect(calls[0].html).toContain('Nota: Lo retira &lt;mi&gt; hermano');
    expect(calls[0].html).toContain('https://reservahoy.cl/dashboard/orders');
    expect(calls[0].html).toContain('https://reservahoy.cl/dashboard/settings');
    expect(calls[0].html).toContain('Se paga al retirar');
    expect(calls[1].subject).toBe('Pedido cancelado: Clienta');
    expect(calls[1].html).toContain('Clienta canceló su pedido');
    expect(calls[1].html).toContain('<li>Filtro &lt;de&gt; aceite × 2</li>');
    expect(calls[1].html).not.toContain('Nota:');
    // Cancelado: ya no se retira ni se cobra
    expect(calls[1].html).not.toContain('retirar');
    expect(calls[1].html).not.toContain('Mercado Pago');
  });

  // Cobro de pedidos (docs/plan-cobro-pedidos.md, 4c-2): lo pagado y lo que
  // queda al retirar, en vez de "Se paga al retirar"
  describe('pagado con Mercado Pago', () => {
    const deposit = { amount: 9900, total: 32980 };
    const whole = { amount: 32980, total: 32980 };

    it('recibido y listo: lo pagado y lo que queda al retirar', async () => {
      const { service, calls } = setup([]);
      await service.orderReceived({ ...pickup, paid: deposit });
      await service.orderReady({ ...pickup, paid: deposit });
      for (const { html } of calls) {
        expect(html).toContain(
          'Total: <strong>$32.980</strong>. Pagaste $9.900 con Mercado Pago; quedan <strong>$23.080</strong> para pagar al retirar.',
        );
        expect(html).not.toContain('Se paga al retirar');
      }
    });

    it('pagado entero: nada que pagar al retirar', async () => {
      const { service, calls } = setup([]);
      await service.orderReceived({ ...pickup, paid: whole });
      expect(calls[0].html).toContain('Lo pagaste entero con Mercado Pago.');
      expect(calls[0].html).not.toContain('al retirar.');
    });

    it('al negocio: lo pagado y lo que queda por cobrar', async () => {
      const { service, calls } = setup([]);
      await service.newOrderForStaff({ ...staff, paid: deposit });
      await service.newOrderForStaff({ ...staff, paid: whole });
      expect(calls[0].html).toContain(
        'Pagó $9.900 con Mercado Pago; quedan <strong>$23.080</strong> por cobrar al retirar.',
      );
      expect(calls[1].html).toContain(
        'Lo pagó entero con Mercado Pago: no hay nada que cobrar al retirar.',
      );
    });

    it('cancelado por el cliente: lo había pagado y la devolución la hace un dueño', async () => {
      const { service, calls } = setup([]);
      await service.orderCancelledByCustomer({ ...staff, paid: deposit });
      expect(calls[0].html).toContain(
        'Había pagado $9.900 con Mercado Pago. Si corresponde devolverlo, lo hace un dueño',
      );
      expect(calls[0].html).not.toContain('por cobrar');
    });
  });

  it('un cliente borrado no recibe nada', async () => {
    const { service, calls } = setup([]);
    await service.orderReady({ ...pickup, to: 'borrado-c1@invalid' });
    expect(calls).toEqual([]);
  });
});

// Cobro de pedidos (docs/plan-cobro-pedidos.md, 4a-3)
describe('NotificationsService: pedidos pagados', () => {
  const products = [
    { name: 'Filtro <de> aceite', quantity: 2 },
    { name: 'Aceite 5W-30', quantity: 1 },
  ];
  const owner = {
    to: 'duena@test.local',
    recipientName: 'Ana',
    businessName: 'Taller & Co',
    customerName: 'Clienta <b>',
    customerEmail: 'clienta@test.local',
    customerPhone: '+56 9 8765 4321',
    products,
    amount: 9000,
  };

  it('pago sin pedido, al cliente: lo pagado, los productos y que el negocio sabe', async () => {
    const { service, calls } = setup([]);
    await service.unmatchedOrderPaymentForCustomer({
      to: 'clienta@test.local',
      businessName: 'Taller & Co',
      businessPhone: '+56 9 1111 2222',
      customerName: 'Clienta <b>',
      products,
      amount: 9000,
    });
    const html = calls[0].html ?? '';
    expect(calls[0].subject).toBe(
      'Tu pago en Taller & Co: el pedido no quedó confirmado',
    );
    expect(html).toContain('Hola Clienta &lt;b&gt;');
    expect(html).toContain('<strong>$9.000</strong>');
    expect(html).toContain('Filtro &lt;de&gt; aceite × 2, Aceite 5W-30 × 1');
    expect(html).toContain('el pedido se canceló antes');
    expect(html).toContain('https://wa.me/56911112222');
    expect(html).not.toContain('<b>');
  });

  it('pago sin pedido, a los dueños: los datos del cliente y la Agenda', async () => {
    const { service, calls } = setup([]);
    await service.unmatchedOrderPaymentForOwner(owner);
    const html = calls[0].html ?? '';
    expect(calls[0].to).toBe('duena@test.local');
    expect(calls[0].subject).toBe('Pago sin pedido: Clienta <b> pagó $9.000');
    expect(html).toContain('<li>Filtro &lt;de&gt; aceite × 2</li>');
    expect(html).toContain(
      'Clienta &lt;b&gt; · clienta@test.local · +56 9 8765 4321',
    );
    expect(html).toContain('href="http://localhost:3001/dashboard/agenda"');
    expect(html).not.toContain('<b>');
  });

  it('pedido pagado cancelado, a los dueños: por el cliente o por recepción', async () => {
    const { service, calls } = setup([]);
    const data = {
      ...owner,
      policy: 'Se devuelve si no se preparó.',
      cancelledBy: null,
    };
    await service.paidOrderCancelledForOwner(data);
    await service.paidOrderCancelledForOwner({
      ...data,
      customerEmail: null,
      cancelledBy: 'Rita',
    });
    const html = calls[0].html ?? '';
    expect(calls[0].subject).toBe(
      'Pedido pagado cancelado: Clienta <b> había pagado $9.000',
    );
    expect(html).toContain(
      'Clienta &lt;b&gt; canceló con su enlace un pedido que había pagado',
    );
    expect(html).toContain('Pagó <strong>$9.000</strong>');
    expect(html).toContain('Se devuelve si no se preparó.');
    expect(html).toContain('La política que aceptó al pedir');
    expect(html).toContain('href="http://localhost:3001/dashboard/orders"');
    expect(calls[1].html).toContain(
      'Rita canceló desde Pedidos un pedido que Clienta &lt;b&gt; había pagado',
    );
    expect(calls[1].html).toContain('Clienta &lt;b&gt; · +56 9 8765 4321');
  });

  it('cancelado por el negocio, al cliente: lo pagado y la política al pedir', async () => {
    const { service, calls } = setup([]);
    await service.orderCancelledByBusiness({
      to: 'clienta@test.local',
      customerName: 'Clienta',
      businessName: 'Taller & Co',
      businessPhone: null,
      products: products.map((p) => ({ ...p, unitPrice: 1000 })),
      total: 3000,
      businessSlug: 'taller',
      reason: null,
      paid: { amount: 9000, policy: 'Se devuelve si no se preparó.' },
    });
    expect(calls[0].html).toContain(
      'Habías pagado <strong>$9.000</strong> con Mercado Pago',
    );
    expect(calls[0].html).toContain('la política que aceptaste al pedir');
  });

  it('Mercado Pago rechazó la conexión: nombra los pedidos que se estaban pagando', async () => {
    const { service, calls } = setup([]);
    const order = { ...owner, customerName: 'Clienta <b>' };
    const { to, recipientName, businessName } = owner;
    await service.paymentAccountDisconnected({
      to,
      recipientName,
      businessName,
      unpaid: [],
      unpaidOrders: [order],
    });
    await service.paymentAccountDisconnected({
      to,
      recipientName,
      businessName,
      unpaidOrders: [order, { ...order, customerPhone: null }],
    });
    const html = calls[0].html ?? '';
    expect(html).toContain('Un pedido se estaba pagando');
    expect(html).not.toContain('reserva se estaba pagando');
    expect(html).toContain(
      'Filtro &lt;de&gt; aceite × 2, Aceite 5W-30 × 1: Clienta &lt;b&gt; · clienta@test.local · +56 9 8765 4321 · $9.000',
    );
    expect(html).not.toContain('<b>');
    expect(calls[1].html).toContain('2 pedidos se estaban pagando');
  });
});
