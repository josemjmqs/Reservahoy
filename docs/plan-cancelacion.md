# Plazo para cancelar una reserva

Estado: hecho (1a: el plazo en el backend, en `/reserva/[token]` y en el correo de confirmación; 1b: el ajuste del dueño en Ajustes y el aviso antes de reservar). Quedan las "Preguntas abiertas". La regla de los pedidos ya está hecha (ver "Pedidos", al final).

## Qué entra y qué no

Hoy el cliente cancela su reserva con su enlace (`/reserva/[token]`, `ManageService.cancel`) hasta el momento en que empieza, aunque falten 5 minutos. Entra:

- Un plazo para cancelar que elige el dueño, para todo el negocio: hasta cuánto antes de la hora el cliente puede cancelar con su enlace.
- Por defecto, **2 horas antes** (decidido). Vale también para los negocios que ya existen y para las reservas ya hechas: se aplica el plazo vigente al momento de cancelar.
- Pasado el plazo, la página de la reserva no ofrece "Cancelar reserva" y dice que se hable con el negocio. El backend también lo rechaza.

No entra:

- El negocio, desde la Agenda, cancela siempre, como hoy (el dueño, recepción y el profesional en lo suyo).
- Cobrar por cancelar tarde o por no llegar.
- Un plazo distinto por servicio o por profesional.
- Los avisos de cancelación al negocio (siguen en `docs/claude/pendientes.md`).

## Cómo funciona

- Opciones en Ajustes, "Los clientes pueden cancelar con su enlace":
  - "Hasta que empieza la hora" (0);
  - "Hasta 2 horas antes" (120, por defecto);
  - "Hasta 12 horas antes" (720);
  - "Hasta 24 horas antes" (1440);
  - "Hasta 48 horas antes" (2880);
  - "No pueden: solo hablando con el negocio" (`null`).
- Una reserva por pagar (`PENDING` con un pago pendiente) se puede cancelar siempre: no hay dinero de por medio y así la hora se libera antes de que venza el plazo para pagar.
- Una reserva pagada sigue la misma regla que las demás. Si se cancela dentro del plazo, los dueños deciden la devolución, como hoy.
- Una reserva hecha cuando ya está dentro del plazo (a las 13:00 para las 14:00, con 2 horas) no se puede cancelar con el enlace. Lo dice el formulario antes de reservar.

## Datos

- `Business.cancelNoticeMinutes Int? @default(120)`: cuántos minutos antes del inicio el cliente todavía puede cancelar. 0 es hasta que empieza y `null` es que no puede con el enlace. Migración nueva; los negocios existentes quedan con 120.
- No es un dato personal: `/privacidad` no cambia. `/terminos` ya dice que cada negocio define su política de cancelación; se suma una frase sobre el plazo del enlace y se actualiza su fecha, porque cambia lo que puede hacer el cliente.

## La regla, en un solo lugar

- `canCustomerCancel(booking, cancelNoticeMinutes, now)` y `cancelNoticeText(minutes)` ("hasta 2 horas antes", "hasta que empieza la hora"…) en `backend/src/bookings/cancel-notice.ts`.
- Copiadas en `frontend/src/lib/cancel-notice.ts` y revisadas en `backend/src/shared-rules.spec.ts`, junto con la lista de opciones (`CANCEL_NOTICE_OPTIONS`).

## Partes

1. **1a (hecha), el plazo en el backend y en la página de la reserva**. El cliente nunca ve un botón que después falla:
   - el campo y su migración;
   - `ManageService.cancel` responde 409 fuera del plazo: "Ya no se puede cancelar por el enlace: comunícate con el negocio";
   - `GET /public/bookings/:token` trae `business.cancelNoticeMinutes`;
   - `/reserva/[token]`: dentro del plazo, "Puedes cancelarla hasta el jueves 17 de diciembre a las 12:30" sobre el botón; fuera, sin botón y con el texto y el teléfono del negocio (`PhoneLink`);
   - el correo de confirmación dice hasta cuándo se puede cancelar;
   - `/terminos` con la frase nueva y su fecha.

   Pruebas de integración en `manage.service.int-spec.ts`:
   - dentro y fuera del plazo;
   - con 0 y con `null`;
   - una por pagar fuera del plazo;
   - una pagada.

   e2e en `cancel-by-link.spec.ts` (hasta cuándo, con el negocio demo, y fuera del plazo, con `null` y una por pagar, con la API simulada por `bookingIn` de `e2e/payment-states.ts`), y la página fuera del plazo en `mobile-viewports.spec.ts` (también en WebKit).

   Como quedó: fuera del plazo la página dice "Ya no se puede cancelar por el enlace: si necesitas cancelarla, comunícate con {negocio}." (con `null`, "Las reservas no se cancelan por el enlace: …") y el teléfono debajo. Una por pagar no muestra "Puedes cancelarla hasta…": ya dice hasta cuándo pagar. El correo de confirmación dice "Puedes cancelarla con ese enlace hasta el {día} a las {hora}"; si se hizo ya dentro del plazo, o el negocio no deja cancelar con el enlace, enlaza a "ver mi reserva" y dice que se hable con el negocio. Sin `cancelNoticeMinutes` (un backend anterior mientras se despliega), la página deja cancelar hasta que empieza, como antes.
2. **1b (hecha), el ajuste del dueño y el aviso antes de reservar**:
   - `cancelNoticeMinutes` en `PATCH /business`, solo dueños, con los valores de `CANCEL_NOTICE_OPTIONS` (otro valor, 400);
   - el panel lo manda solo si cambió;
   - el selector en Ajustes;
   - `GET /public/:slug` lo trae, y el formulario de reserva dice "Puedes cancelar hasta 2 horas antes" o, si la hora elegida ya está dentro del plazo, que no se podrá cancelar con el enlace. Se revisa en los tres estilos y desde 280 px.

   Pruebas:
   - integración, incluido recepción y profesional con 403 en `reception-permissions.int-spec.ts` y `staff-permissions.int-spec.ts`;
   - e2e del ajuste y del aviso en el formulario.

   Como quedó: "Cancelaciones" es una tarjeta propia de Ajustes (`CancelNoticeSettings`, solo dueños) con un `<select>` que se guarda al elegir (como las notificaciones), así el plazo se manda solo cuando cambia; sin el campo en `GET /business` (un backend anterior) no aparece. Las etiquetas salen de `cancelNoticeLabel` (`lib/cancel-notice.ts`). El 403 del profesional quedó en `business.service.int-spec.ts`, donde están los demás de `PATCH /business` (`staff-permissions.int-spec.ts` no arma `BusinessService`). El formulario de reserva dice, antes del botón, "Puedes cancelar hasta 2 horas antes con el enlace que te enviaremos.", "Esta reserva no se puede cancelar con el enlace: …" con `null`, o "Como falta poco para esta hora, no podrás cancelarla con el enlace: …" si al elegir la hora ya estaba dentro del plazo (`CancelNotice` de `[slug]/page.tsx`, con la hora en que se eligió, porque la regla de pureza no deja usar `Date.now()` en el render). e2e en `cancel-notice.spec.ts`.

## Preguntas abiertas

- Si cada rubro debería traer su propio valor por defecto (`kindDefaults`; por ejemplo, 24 horas en canchas). Hoy, 2 horas para todos.
- Si conviene un margen para arrepentirse justo después de reservar (por ejemplo, 10 minutos), aunque ya esté dentro del plazo.

## Pedidos (hecho)

El cliente cancela un pedido con su enlace (`/pedido/[token]`) solo mientras está recibido (`CUSTOMER_CANCELLABLE_ORDER`). Cuando está listo para retirar, el negocio ya lo preparó o encargó lo que faltaba: la página dice que hable con el negocio y el backend responde 409. Es una regla fija, sin ajuste. Detalle en `docs/plan-productos.md` y `docs/claude/catalogo-y-horario.md`.
