import {
  canCustomerCancel,
  cancelDeadline,
  cancelNoticeText,
} from './cancel-notice';

// El plazo para cancelar con el enlace (docs/plan-cancelacion.md)
const start = new Date('2026-12-17T17:00:00Z');
const minutesBefore = (m: number) => start.getTime() - m * 60_000;
const confirmed = { status: 'CONFIRMED', startsAt: start };

describe('canCustomerCancel', () => {
  it('con 2 horas: hasta justo antes de las 2 horas previas', () => {
    expect(canCustomerCancel(confirmed, 120, minutesBefore(121))).toBe(true);
    expect(canCustomerCancel(confirmed, 120, minutesBefore(120))).toBe(false);
    expect(canCustomerCancel(confirmed, 120, minutesBefore(60))).toBe(false);
  });

  it('con 0: hasta que empieza', () => {
    expect(canCustomerCancel(confirmed, 0, minutesBefore(1))).toBe(true);
    expect(canCustomerCancel(confirmed, 0, minutesBefore(0))).toBe(false);
  });

  it('con null no se puede con el enlace, ni con días de anticipación', () => {
    expect(canCustomerCancel(confirmed, null, minutesBefore(10_000))).toBe(
      false,
    );
  });

  it('una por pagar se cancela hasta que empieza, aunque esté dentro del plazo o sea null', () => {
    const unpaid = {
      status: 'PENDING',
      startsAt: start.toISOString(),
      payment: { status: 'PENDING' },
    };
    expect(canCustomerCancel(unpaid, 120, minutesBefore(30))).toBe(true);
    expect(canCustomerCancel(unpaid, null, minutesBefore(30))).toBe(true);
    expect(canCustomerCancel(unpaid, 120, minutesBefore(0))).toBe(false);
  });

  it('una pagada sigue el plazo', () => {
    const paid = { ...confirmed, payment: { status: 'APPROVED' } };
    expect(canCustomerCancel(paid, 120, minutesBefore(180))).toBe(true);
    expect(canCustomerCancel(paid, 120, minutesBefore(30))).toBe(false);
  });

  it('una PENDING sin pago (la demo) sigue el plazo', () => {
    const pending = { status: 'PENDING', startsAt: start, payment: null };
    expect(canCustomerCancel(pending, 120, minutesBefore(30))).toBe(false);
    expect(canCustomerCancel(pending, 120, minutesBefore(180))).toBe(true);
  });

  it.each(['COMPLETED', 'NO_SHOW', 'CANCELLED'])(
    'una %s no se cancela',
    (status) => {
      expect(
        canCustomerCancel({ status, startsAt: start }, 0, minutesBefore(600)),
      ).toBe(false);
    },
  );
});

describe('cancelDeadline', () => {
  it('es el inicio menos el plazo; null si no se puede con el enlace', () => {
    expect(cancelDeadline(confirmed, 120)).toEqual(
      new Date('2026-12-17T15:00:00Z'),
    );
    expect(cancelDeadline(confirmed, 0)).toEqual(start);
    expect(cancelDeadline(confirmed, null)).toBeNull();
  });
});

describe('cancelNoticeText', () => {
  it.each([
    [0, 'hasta que empieza la hora'],
    [60, 'hasta 1 hora antes'],
    [120, 'hasta 2 horas antes'],
    [2880, 'hasta 48 horas antes'],
    [45, 'hasta 45 minutos antes'],
    [null, 'solo hablando con el negocio'],
  ])('%s → %s', (minutes, text) => {
    expect(cancelNoticeText(minutes)).toBe(text);
  });
});
