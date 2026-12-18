'use client';

import { use, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { PhoneLink } from '@/components/PhoneLink';
import { Button, buttonClass, Card } from '@/components/ui';
import { capitalize, formatTime, formatTotal } from '@/lib/format';
import { mapsUrl } from '@/lib/maps';
import { cancelDeadline, canCustomerCancel } from '@/lib/cancel-notice';
import { productLine } from '@/lib/booking-products';
import { formatPrice, payBy } from '@/lib/payments';
import type { BookingStatus, ManagedBooking } from '@/lib/types';
import { vocabularyFor } from '@/lib/vocabulary';

const LABELS: Record<BookingStatus, string> = {
  PENDING: 'Pendiente',
  CONFIRMED: 'Confirmada',
  COMPLETED: 'Completada',
  CANCELLED: 'Cancelada',
  NO_SHOW: 'No se presentó',
};

const BADGE: Record<BookingStatus, string> = {
  PENDING: 'bg-amber-50 text-amber-700 ring-amber-200',
  CONFIRMED: 'bg-indigo-50 text-indigo-700 ring-indigo-200',
  COMPLETED: 'bg-green-50 text-green-700 ring-green-200',
  CANCELLED: 'bg-gray-100 text-gray-600 ring-gray-200',
  NO_SHOW: 'bg-red-50 text-red-700 ring-red-200',
};

// La reserva y, si está por pagar, su pago revisado en Mercado Pago (el
// cliente pudo pagar después de la última vez que se supo)
async function load(token: string): Promise<ManagedBooking> {
  const booking = await api<ManagedBooking>(`/public/bookings/${token}`);
  if (booking.payment?.status !== 'PENDING') return booking;
  return api<ManagedBooking>(`/public/bookings/${token}/payment`, {
    method: 'POST',
  }).catch(() => booking);
}

export default function ManageBookingPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const [booking, setBooking] = useState<ManagedBooking | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // Cuándo se cargó o revisó: la regla de pureza no permite Date.now() en el render
  const [now, setNow] = useState(() => Date.now());
  const [checking, setChecking] = useState(false);
  // Se revisó el pago a pedido del cliente y sigue sin pagar
  const [stillPending, setStillPending] = useState(false);

  useEffect(() => {
    load(token)
      .then(setBooking)
      .catch(() => setNotFound(true));
  }, [token]);

  async function recheck() {
    setError('');
    setChecking(true);
    try {
      const next = await api<ManagedBooking>(
        `/public/bookings/${token}/payment`,
        { method: 'POST' },
      );
      setBooking(next);
      setNow(Date.now());
      setStillPending(next.payment?.status === 'PENDING');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error inesperado');
    } finally {
      setChecking(false);
    }
  }

  async function cancel() {
    // Pagada: lo que pasa con el abono lo decide la política del negocio
    const paid = booking?.payment?.status === 'APPROVED';
    const question = paid
      ? `¿Seguro que quieres cancelar esta reserva? La devolución de los ${formatPrice(booking.payment!.amount)} que pagaste depende de la política de ${booking.business.name}.`
      : '¿Seguro que quieres cancelar esta reserva?';
    if (!confirm(question)) return;
    setError('');
    setLoading(true);
    try {
      await api(`/public/bookings/${token}/cancel`, { method: 'POST' });
      // De nuevo entera: cancelar una por pagar también cancela su pago
      const next = await api<ManagedBooking>(`/public/bookings/${token}`).catch(
        () => null,
      );
      setBooking((b) => next ?? (b ? { ...b, status: 'CANCELLED' } : b));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error inesperado');
      // Pudo vencer el plazo con la página abierta: deja de ofrecer cancelar
      setNow(Date.now());
    } finally {
      setLoading(false);
    }
  }

  if (notFound)
    return (
      <main className="mx-auto max-w-md px-6 py-12">
        <Card className="p-6 text-center">
          <p className="font-medium">Reserva no encontrada</p>
          <p className="mt-1 text-sm text-gray-600">
            Revisa que el enlace esté completo.
          </p>
        </Card>
      </main>
    );
  if (!booking) return <p className="p-6 text-gray-600">Cargando...</p>;

  const tz = booking.business.timezone;
  const v = vocabularyFor(booking.business.kind);
  const labels = { ...LABELS, COMPLETED: v.completed };
  const day = new Date(booking.startsAt).toLocaleDateString('es-CL', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: tz,
  });
  const time = formatTime(booking.startsAt, tz);
  // Por pagar: la reserva espera el pago (sin pago, PENDING sigue "Pendiente")
  const unpaid =
    booking.status === 'PENDING' && booking.payment?.status === 'PENDING';
  // El plazo del negocio para cancelar con el enlace (docs/plan-cancelacion.md;
  // el backend aplica la misma regla)
  const notice =
    booking.business.cancelNoticeMinutes === undefined
      ? 0
      : booking.business.cancelNoticeMinutes;
  const canCancel = canCustomerCancel(booking, notice, now);
  // Activa y sin empezar, pero fuera del plazo: que hable con el negocio
  const tooLate =
    !canCancel &&
    (booking.status === 'CONFIRMED' || booking.status === 'PENDING') &&
    new Date(booking.startsAt).getTime() > now;
  // Una por pagar se cancela hasta que empieza: el plazo para pagar ya lo dice
  const deadline = canCancel && !unpaid ? cancelDeadline(booking, notice) : null;

  return (
    <main className="mx-auto max-w-md px-6 py-10">
      <p className="text-sm font-medium text-indigo-600">
        {booking.business.name}
      </p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">
        Tu reserva
      </h1>

      <Card className="mt-5 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-medium">
              {booking.services.map((s) => s.name).join(" + ")}
            </p>
            <p className="text-sm text-gray-600">
              {formatTotal(
                booking.services.reduce((sum, s) => sum + s.durationMin, 0),
              )}
            </p>
          </div>
          <span
            className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${BADGE[booking.status]}`}
          >
            {unpaid ? 'Por pagar' : labels[booking.status]}
          </span>
        </div>

        <div className="mt-4 border-t border-gray-100 pt-4">
          <p>{capitalize(day)}</p>
          <p className="text-3xl time">{time}</p>
        </div>

        {Boolean(booking.products?.length) && (
          <ProductsSection booking={booking} />
        )}

        {booking.payment && (
          <PaymentSection
            booking={booking}
            now={now}
            checking={checking}
            stillPending={stillPending}
            onRecheck={recheck}
          />
        )}

        {booking.business.address && (
          <p className="mt-4 text-sm text-gray-600">
            Dirección:{' '}
            <a
              href={mapsUrl(booking.business.address)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-indigo-700 underline underline-offset-2 hover:text-indigo-900"
            >
              {booking.business.address}
            </a>
          </p>
        )}
        {booking.business.phone && (
          <p
            className={`${booking.business.address ? 'mt-1' : 'mt-4'} text-sm text-gray-600`}
          >
            Contacto:{' '}
            <PhoneLink
              phone={booking.business.phone}
              className="inline-flex items-center gap-1 align-bottom font-medium text-indigo-700 underline underline-offset-2 hover:text-indigo-900"
            />
          </p>
        )}
      </Card>

      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}

      {deadline && (
        <p className="mt-4 text-sm text-gray-600">
          Puedes cancelarla hasta el {midSentenceDay(deadline, tz)} a las{' '}
          <span className="time">{formatTime(deadline.toISOString(), tz)}</span>
          .
        </p>
      )}

      {canCancel && (
        <Button
          variant="danger"
          onClick={cancel}
          disabled={loading}
          className={`${deadline ? 'mt-3' : 'mt-4'} w-full`}
        >
          {loading ? 'Cancelando...' : 'Cancelar reserva'}
        </Button>
      )}

      {tooLate && !error && (
        <div className="mt-4 text-sm text-gray-600">
          <p>
            {notice === null
              ? 'Las reservas no se cancelan por el enlace'
              : 'Ya no se puede cancelar por el enlace'}
            : si necesitas cancelarla, comunícate con {booking.business.name}.
          </p>
          {booking.business.phone && (
            <PhoneLink
              phone={booking.business.phone}
              className="mt-2 inline-flex items-center gap-1 font-medium text-indigo-700 underline underline-offset-2 hover:text-indigo-900"
            />
          )}
        </div>
      )}
    </main>
  );
}

// "jueves 17 de diciembre", sin la coma que es-CL pone tras el día de la
// semana, para ir en medio de una frase
function midSentenceDay(date: Date, timeZone: string): string {
  const weekday = date.toLocaleDateString('es-CL', { weekday: 'long', timeZone });
  const day = date.toLocaleDateString('es-CL', {
    day: 'numeric',
    month: 'long',
    timeZone,
  });
  return `${weekday} ${day}`;
}

// El cobro de la reserva, bajo el día y la hora: cuánto se pagó (o falta
// pagar) y cuánto queda para el local, con la política que aceptó el cliente;
// o en qué quedó un pago que no llegó a confirmarla
// Lo que el cliente sumó a la reserva, con los precios de cuando reservó, y
// lo que suma todo. Si un servicio no tiene precio el total no se sabe: en su
// lugar, que ese servicio se paga en el local (como al reservar)
function ProductsSection({ booking }: { booking: ManagedBooking }) {
  const v = vocabularyFor(booking.business.kind);
  return (
    <div className="mt-4 border-t border-gray-100 pt-4 text-sm">
      <p className="text-gray-700">Sumaste a tu reserva</p>
      <dl className="mt-1 flex flex-col gap-1">
        {booking.products!.map((p, i) => (
          <div key={i} className="flex items-baseline justify-between gap-3">
            <dt className="min-w-0 wrap-anywhere text-gray-900">
              {productLine(p)}
            </dt>
            <dd className="shrink-0 tabular-nums text-gray-700">
              {formatPrice(p.unitPrice * p.quantity)}
            </dd>
          </div>
        ))}
        {typeof booking.total === 'number' && (
          <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-gray-100 pt-2">
            <dt className="font-medium text-gray-900">Total</dt>
            <dd className="shrink-0 font-semibold tabular-nums text-gray-900">
              {formatPrice(booking.total)}
            </dd>
          </div>
        )}
      </dl>
      {booking.total === null && (
        <p className="mt-2 text-gray-600">{v.unpricedServicesNote}</p>
      )}
    </div>
  );
}

function PaymentSection({
  booking,
  now,
  checking,
  stillPending,
  onRecheck,
}: {
  booking: ManagedBooking;
  now: number;
  checking: boolean;
  stillPending: boolean;
  onRecheck: () => void;
}) {
  const payment = booking.payment!;
  const amount = formatPrice(payment.amount);
  const atBusiness = payment.total - payment.amount;
  const pending = payment.status === 'PENDING';
  // Pagada y cancelada: lo del local ya no corre, y la devolución depende de
  // la política del negocio
  const cancelledPaid =
    payment.status === 'APPROVED' && booking.status === 'CANCELLED';
  const deadline = payBy(payment.expiresAt);
  const canPay = pending && Boolean(payment.checkoutUrl) && now < deadline;

  const note: Partial<Record<typeof payment.status, string>> = {
    EXPIRED:
      'No se recibió el pago a tiempo y la hora quedó libre. No se te cobró nada.',
    CANCELLED: 'La reserva se canceló antes del pago. No se te cobró nada.',
    WAIVED:
      booking.status === 'CANCELLED'
        ? 'La reserva se canceló. No se te cobró nada.'
        : `${booking.business.name} confirmó tu reserva sin el pago en línea: no se te cobró nada.`,
    UNMATCHED: `Recibimos tu pago de ${amount} cuando la hora ya no estaba disponible. ${booking.business.name} te devolverá el dinero o te ofrecerá otra hora.`,
    REFUNDED: `${booking.business.name} te devolvió el pago de ${amount}.`,
    CHARGED_BACK: `El pago de ${amount} se revirtió en Mercado Pago.`,
  };

  if (!pending && payment.status !== 'APPROVED')
    return (
      <p className="mt-4 border-t border-gray-100 pt-4 text-sm text-gray-700">
        {note[payment.status]}
      </p>
    );

  return (
    <div className="mt-4 border-t border-gray-100 pt-4 text-sm">
      <dl className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-gray-700">
            {pending ? 'Por pagar ahora' : 'Pagaste con Mercado Pago'}
          </dt>
          <dd className="font-semibold tabular-nums text-gray-900">{amount}</dd>
        </div>
        {Boolean(payment.refundedAmount) && (
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-gray-700">Te devolvieron</dt>
            <dd className="tabular-nums text-gray-700">
              {formatPrice(payment.refundedAmount!)}
            </dd>
          </div>
        )}
        {atBusiness > 0 && !cancelledPaid && (
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-gray-700">En el local</dt>
            <dd className="tabular-nums text-gray-700">
              {formatPrice(atBusiness)}
            </dd>
          </div>
        )}
      </dl>

      {pending && (
        <>
          <p className="mt-3 text-gray-700">
            {canPay ? (
              <>
                Tienes hasta las{' '}
                <span className="time">
                  {formatTime(new Date(deadline).toISOString(), booking.business.timezone)}
                </span>{' '}
                para pagar con Mercado Pago. Si no, la hora queda libre para
                otra persona.
              </>
            ) : (
              'Se acabó el tiempo para pagar. Si alcanzaste a pagar, lo veremos en unos minutos.'
            )}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {canPay && (
              <a
                href={payment.checkoutUrl!}
                className={buttonClass(
                  'primary',
                  'inline-flex h-10 items-center whitespace-nowrap',
                )}
              >
                Pagar {amount}
              </a>
            )}
            <button
              type="button"
              onClick={onRecheck}
              disabled={checking}
              className={buttonClass(
                'secondary',
                'inline-flex h-10 items-center whitespace-nowrap',
              )}
            >
              {checking ? 'Revisando...' : 'Ya pagué, revisar'}
            </button>
          </div>
          {stillPending && !checking && (
            <p role="status" className="mt-2 text-gray-600">
              Todavía no vemos el pago. Si acabas de pagar, espera unos
              segundos y vuelve a revisar.
            </p>
          )}
        </>
      )}

      {cancelledPaid && (
        <p className="mt-3 text-gray-700">
          La reserva se canceló. Si corresponde devolverte el pago según la
          política, {booking.business.name} lo hace desde su cuenta de Mercado
          Pago.
        </p>
      )}

      {payment.policyText && (
        <div className="mt-3">
          <p className="font-medium text-gray-900">Política de devolución</p>
          <p className="mt-0.5 whitespace-pre-line break-words text-gray-600">
            {payment.policyText}
          </p>
        </div>
      )}
    </div>
  );
}
