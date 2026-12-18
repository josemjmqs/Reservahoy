# Cobro de pedidos con Mercado Pago (PR 4 de `docs/plan-productos.md`)

Estado: hechas la 4a-1 (la base), la 4a-2 (`ChargesService` cobra un pedido), la 4a-3 (los avisos de un pedido pagado), la 4b (el panel), la 4c-1 (la página del pedido), la 4c-2 (`/pago` y los correos), la 4d (el formulario) y la 4e (encender el cobro), que el dueño revisa y mergea. Plan escrito el 18 de diciembre de 2026; el dueño aprobó las decisiones de "Por confirmar" el mismo día.

Hoy un pedido de solo productos (`/[slug]`, "Hacer pedido") se paga en el local aunque el negocio cobre las reservas en línea. Este PR hace que un negocio que cobra (`depositPercent`, cuenta conectada) cobre también los pedidos, con el mismo abono y las mismas reglas que una reserva (`docs/claude/pagos.md`, `ChargesService`). Es el cambio con más riesgo de los productos: `ChargesService` hoy supone en todas partes que un pago es de una reserva.

## Qué entra y qué no

Entra:

- Un pedido de un negocio que cobra nace por pagar, con su `Payment` y la order de Mercado Pago. El cliente paga el abono (o el total) y el resto al retirar.
- El aviso de Mercado Pago, la vuelta a `/pago`, el vencimiento, cancelar uno por pagar, desconectar y reconectar la cuenta, las devoluciones, los contracargos y los pagos que llegan sin pedido, igual que con las reservas.
- La página del pedido (`/pedido/[token]`) con el pago: "Pagar $X" y "Ya pagué, revisar", o lo pagado y lo que queda en el local.
- En el panel, el pago de cada pedido, el diálogo de cancelar uno pagado y los pagos sin pedido junto a los pagos sin hora.

No entra:

- Un porcentaje distinto para los pedidos (decidido en `docs/plan-productos.md`: vale el mismo `depositPercent`).
- Devolver desde Reservahoy: como en las reservas, la devolución la hace un dueño desde su cuenta de Mercado Pago.
- Cobrar en el panel un pedido que ya está hecho (por ejemplo, mandar un enlace de pago al cliente).

## Cómo funciona

- **Cuánto se cobra.** `depositFor` sobre los productos del pedido (`bookingAmounts([], products)`): todos tienen precio, así que el total siempre se sabe. Vale el mínimo de Mercado Pago: un pedido de menos de $1.000 no se cobra en línea y se paga al retirar (`MIN_CHARGE`). Un abono menor sube a $1.000.
- **Por pagar.** El pedido nace `PENDING` (estado nuevo de `OrderStatus`, con el mismo sentido que en `Booking`). Su `Payment` vence como el de una reserva: la order a los 15 minutos (`ORDER_TTL_MIN`) y el pago a los 20 (`HOLD_MS`). No retiene nada, pero se cierra igual: así un pedido no queda por pagar para siempre.
- **Al pagar.** El pedido pasa a `NEW` (recibido) y recién ahí salen el correo al cliente y el aviso de pedido nuevo (correo y push) a quienes manejan los pedidos (`OrderNoticesService.received`, registrado en `ChargesService` con `setOrderAnnouncer` desde `PublicOrdersService`, como `setAnnouncer` lo hace para las reservas).
- **Sin pago a tiempo.** El pago queda `EXPIRED` y el pedido `CANCELLED`, sin avisos (el negocio nunca lo vio).
- **Pago tardío.** Si el pago llega después de vencer, el pedido vuelve a `NEW` y se avisa como si recién se hubiera pagado. A diferencia de una reserva, no hay una hora que otro pudo tomar. Queda sin pedido (`UNMATCHED`) solo si alguien lo canceló antes del pago: el cliente con su enlace mientras estaba por pagar, o el negocio después de confirmarlo sin pago (ver "Por confirmar").
- **Uno por pagar por cliente.** Uno por pagar por correo y negocio, como las reservas (`releaseCustomerPending`): si vuelve a pedir, el anterior se suelta.
- **Cancelar.**
  - El cliente cancela un pedido por pagar o recibido con su enlace (`CUSTOMER_CANCELLABLE_ORDER` suma `PENDING`). Uno por pagar cancela primero la order; si justo se pagó, queda pagado y se cancela igual.
  - Si cancela uno pagado (con su enlace, o lo cancela recepción desde el panel), se avisa por correo a todos los dueños con lo pagado y la política, una vez (`notifyPaidCancellation` para pedidos).
  - Desde el panel, el diálogo de cancelar uno pagado dice lo pagado. A un dueño le dice que lo devuelva desde Mercado Pago y a recepción, que se avisará a los dueños.
- **Retirado.** Marcar "Retirado" en uno pagado no cambia el pago. La tarjeta dice "Abono pagado $X, quedan $Y" o "Pagado".
- **Devoluciones y contracargos.** `settle` no cambia: depende del pago, no de lo que se pagó.

## Datos

- `Payment.bookingId` pasa a opcional y se suma **`Payment.productOrderId String? @unique`** (con su relación a `Order`), más el `CHECK` `payment_one_owner` en la migración: exactamente uno de los dos. **No `orderId`, como decía `docs/plan-productos.md`: `Payment.orderId` ya existe y es el id de la order de Mercado Pago.**
- `OrderStatus` suma `PENDING`. Los cambios de estado del panel (`ORDER_FROM`) no lo incluyen: el negocio no mueve un pedido por pagar.
- `GET /orders`, la franja de la Agenda, el aviso de pedidos y la planilla CSV de pedidos no muestran los pedidos por pagar ni los que vencieron sin pagarse: el negocio solo ve un pedido desde que se pagó. Un pedido pagado y cancelado sí aparece, con su pago. En el código es `SEEN_ORDER` (`orders/order-status.ts`: sin pago, o con `paidAt`), y el panel no puede pedir ni poner `PENDING` (`PANEL_ORDER_STATUSES`, 400).
- Borrar a un cliente (`POST /customers/:id/erase`) con un pedido `PENDING` responde 409, como con uno `NEW` o `READY`. Vence en 20 minutos.
- Borrar el negocio: los pagos ya se borran en cascada desde el negocio. Se revisa en `business-deletion.int-spec.ts` que un pago de un pedido también se vaya.

## Código

- `ChargesService` (`bookings/charges.service.ts`) atiende los dos casos. Cada pago tiene un "dueño", la reserva o el pedido, y lo que depende de él va en un solo lugar:
  - confirmar al pagar: reserva `PENDING → CONFIRMED` o pedido `PENDING → NEW`;
  - cerrar sin pago (`close`): reserva o pedido `PENDING → CANCELLED`;
  - el pago tardío (`EXPIRED`): con una reserva puede chocar con `booking_no_overlap`, con un pedido no;
  - los correos (`announce` y `announceOrder`), el pago sin pedido y la cancelación pagada.

  El resto (el aviso de Mercado Pago, `sync`, `expire`, `cancelOrPaid`, `settle`, `matches`, `releaseOpenCharges`, `recheckSince` y `resume`) ya trabaja sobre el `Payment` y casi no cambia.
- `release` recibe a quién pertenece el pago (`PaymentOwner`: `{ bookingId }` o `{ productOrderId }`). `confirmUnpaid` sigue siendo solo de reservas (decisión 1). Lo que depende del dueño del pago está en dos funciones de `charges.service.ts`: `confirm` (pagado: reserva confirmada o pedido recibido, desde por pagar o, si llegó tarde, desde cancelado) y `cancelUnpaid`.
- A Mercado Pago van solo el monto y "Pedido en {negocio}", nunca los productos ni los datos del cliente.
- `PublicOrdersService.create` pide el cobro (`ChargesService.quote` con los montos de los productos) y responde `payment: { amount, total, checkoutUrl }` como crear una reserva. `POST /public/orders/:token/payment` revisa el pago, como `POST /public/bookings/:token/payment`.
- `GET /agenda/unmatched` suma los pagos sin pedido (con los productos en vez del servicio y la hora). El aviso de la Agenda pasa a decir "pagos sin hora o sin pedido".

## Decisiones (aprobadas por el dueño el 18 de diciembre de 2026)

1. **El panel no ve los pedidos por pagar.** Una reserva por pagar aparece en la Agenda porque retiene una hora. Un pedido no retiene nada: mostrarlo antes del pago llenaría la lista de pedidos que nunca se pagan. La consecuencia es que **no hay "Confirmar sin pago" para los pedidos**: si el cliente quiere pagar en el local, lo dice al negocio, y no hay cómo anotar ese pedido desde el panel (tampoco hoy). La alternativa es mostrarlos con "Por pagar" y ofrecer "Confirmar sin pago", como en la Agenda, con más casos en el backend (`WAIVED`, y un pago tardío de uno confirmado sin pago).
2. **El cliente puede cancelar un pedido pagado mientras está recibido** (como una reserva pagada dentro del plazo): se avisa a los dueños y ellos deciden la devolución según su política. La alternativa es que uno pagado solo lo cancele el negocio.
3. **Recepción ve lo pagado y puede cancelar un pedido pagado:** maneja los pedidos y el mostrador. Como el profesional con una reserva pagada, al cancelarlo se avisa a los dueños, que son quienes devuelven. Los pagos sin pedido (`GET /agenda/unmatched`) siguen siendo solo de los dueños.
4. **El mismo abono que las reservas** (ya decidido en `docs/plan-productos.md`). Un negocio que cobra el 100% de las reservas cobra el 100% de los pedidos.

## Partes

Como en el PR 2 de los pagos: primero todo lo que un pedido cobrado necesita para atenderse, y al final lo que hace que un cliente pague. Hasta la 4e, ningún pedido se cobraba. Son partes chicas a propósito: `ChargesService` atiende pagos reales y cada una se puede revisar y revertir sola.

1. **4a-1 (hecha), la base.** La migración: `Payment.productOrderId` (con su `CHECK` `payment_one_owner`: exactamente uno de `bookingId` y `productOrderId`), `bookingId` opcional y `PENDING` en `OrderStatus` (`ORDER_FROM` no entra ni sale de él, y `GET /orders` no lo manda). No cambia nada para nadie: el código que espera una reserva se salta los pagos sin ella (los pagos sin hora de la Agenda, el correo de la cuenta rechazada), y `ChargesService.apply` lanza con uno de pedido, que todavía no se crea. La vista previa de "Borrar negocio" ya cuenta los pagos de pedidos (uno por pagar bloquea; uno pagado sin retirar o sin pedido se debe). Pruebas: `payments/payment-owner.int-spec.ts` (el `CHECK` y el borrado en cascada con el pedido), `deletion-preview.int-spec.ts`, `business-deletion.int-spec.ts`, `order-status.spec.ts` y la Agenda en `charges.service.int-spec.ts`.
2. **4a-2 (hecha), cobrar un pedido en `ChargesService`.** Lo que hace andar un pago de pedido de punta a punta, sin avisos todavía:
   - `quote` y `start` para un pedido ("Pedido en {negocio}");
   - confirmar al pagar (`PENDING → NEW`) y avisar el pedido nuevo (`setOrderAnnouncer`, con `OrderNoticesService.received`);
   - cerrar sin pago (`close`: `PENDING → CANCELLED`, sin avisos) y el pago tardío (`EXPIRED`: vuelve a `NEW` y avisa);
   - cancelar uno por pagar con el enlace (`CUSTOMER_CANCELLABLE_ORDER` suma `PENDING`, y la order se cancela antes, sin avisos) y uno por pagar por cliente (`releaseCustomerPending(…, 'order')`, aparte de las reservas);
   - desconectar, reconectar, `resume`, devoluciones y contracargos, que ya trabajan sobre el `Payment` y solo se prueban con un pedido;
   - fuera del panel lo que el negocio no vio: la lista de cerrados de `GET /orders`, la planilla, la pestaña Pedidos de `/auth/me` y el borrado de un cliente (uno `PENDING` responde 409, con su propio mensaje).

   `PublicOrdersService.create` todavía no cobra: las pruebas crean el pedido por pagar con Prisma y le crean la order con `start`. Integración en `orders/order-charges.int-spec.ts` (`charges.service.int-spec.ts` ya pasa las 1.500 líneas), con el Mercado Pago simulado que ahora comparten (`payments/testing.ts`); `charges.service.int-spec.ts` sigue pasando entero.
3. **4a-3 (hecha), los avisos de un pedido pagado** (decisiones 2 y 3):
   - el pago sin pedido (`UNMATCHED`): correo al cliente y a los dueños, una vez (`ChargesService.notifyUnmatched`, `unmatchedOrderPaymentForCustomer` y `…ForOwner`), y en `GET /agenda/unmatched` con `kind: 'order'` y los productos en vez del servicio y la hora. Hasta la 4b, la Agenda filtra los de pedidos (`kind`);
   - la cancelación de uno pagado, por el cliente con su enlace o por recepción desde el panel: correo a los dueños con lo pagado y la política (`paidOrderCancelledForOwner`). Lo manda `OrderNoticesService`, no `ChargesService.notifyPaidCancellation`: ya sabe a quién avisar de un pedido. Si lo cancela el cliente, los dueños reciben este en vez del aviso de siempre. El correo de cancelación al cliente lleva lo pagado y la política;
   - el correo de la cuenta rechazada lista también los pedidos cuya order se podía pagar (`unpaidOrders`).

   Pruebas: `orders/order-charges.int-spec.ts`, `order-notices.service.int-spec.ts`, `reception-permissions.int-spec.ts` y `notifications.service.spec.ts`.
4. **4b (hecha), el panel.**
   - `GET /orders` trae el `payment` de cada pedido, y cada tarjeta de Pedidos lo dice (`orderPaymentLine` de `lib/orders.ts`, como `paymentLine` en la Agenda): "Abono pagado $X · quedan $Y al retirar", "Pagado $X", lo devuelto, o en qué quedó.
   - El diálogo de cancelar uno pagado (`paidAmount`) dice lo pagado: al dueño, que lo devuelva desde Mercado Pago; a recepción, que se avisará a los dueños.
   - El aviso de la Agenda suma los pagos sin pedido, con los productos; el título dice "sin hora", "sin pedido" o los dos.

   e2e en `order-payments.spec.ts` y `agenda-payments.spec.ts`, con la API simulada.
5. **4c-1 (hecha), `/pedido/[token]` con el pago.**
   - `GET /public/orders/:token` trae el `payment` (como el de una reserva: la dirección para pagar solo mientras está por pagar, sin su id) y `POST /public/orders/:token/payment` lo revisa en Mercado Pago antes de responder (`PublicOrdersService.syncPayment`, como `ManageBookingService.syncPayment`). La página lo revisa al abrirse si está por pagar.
   - Por pagar: arriba, donde está el estado, hasta cuándo se paga ("si no, el pedido se cancela"), "Pagar $X" y "Ya pagué, revisar"; sin los pasos ni dónde retirarlo, porque el pedido todavía no empieza. Pasado el plazo para pagar, solo revisar.
   - Bajo el total, en vez de "Se paga al retirar": "Por pagar ahora" o "Pagaste con Mercado Pago", lo devuelto, "Al retirar" y la política de devolución; o en qué quedó (venció, cancelado antes del pago, pagado sin pedido, devuelto, revertido). Cancelado pagado: que la devolución, si corresponde, la hace el negocio desde Mercado Pago.
   - Cancelar uno pagado avisa que la devolución depende de la política del negocio.

   e2e en `order-pay-link.spec.ts` y la página en cada estado del pago en `mobile-viewports.spec.ts`, con la API simulada (`ORDER_PAYMENT_STATES` de `payment-states.ts`).
6. **4c-2 (hecha), la vuelta de Mercado Pago y el correo.**
   - `lib/payment-return.ts` guarda `kind: "order"` para un pedido (sin `kind`, una reserva, como se guardaron hasta ahora; la 4d lo guarda al pedir). `/pago` revisa entonces `POST /public/orders/:token/payment` y muestra el comprobante de "Pedido recibido", sin hora (`OrderPayment`): "Falta pagar tu pedido" con "Pagar $X" y "Ya pagué, revisar", "Pedido recibido" con lo pagado y lo que queda al retirar y "Abrir mi pedido", o en qué quedó ("El pedido se canceló" con "Volver a pedir", pagado sin pedido, devuelto). Sin nada guardado dice "No encontramos tu pago en este navegador", para reserva o pedido.
   - Los correos con lo pagado (`orderLines` con `OrderPaid`, de `OrderNoticesService`): "Recibimos tu pedido" y "listo para retirar" dicen "Pagaste $X con Mercado Pago; quedan $Y para pagar al retirar" (o "Lo pagaste entero"); el pedido nuevo a quienes lo entregan, lo que queda por cobrar. El de pedido cancelado por el cliente ya no dice "Se paga al retirar": si estaba pagado, que la devolución la hace un dueño.
   - Al revisarlo a 280 px, el precio de un producto de nombre largo se salía del margen del comprobante (`BookingReceipt`, también en la confirmación de la página pública): la etiqueta toma lo que sobra, con un mínimo del 30%.

   e2e de `/pago` con un pedido en `payment-return.spec.ts` (también la fila a 280 px) y en cada estado en `mobile-viewports.spec.ts`.
7. **4d (hecha), el formulario.**
   - `GET /public/:slug` suma `deposit.orders`: si el negocio cobra también los pedidos. Lo decide `ORDERS_CHARGED` (`orders/order-status.ts`), que valió `false` hasta la 4e. Así la página nunca ofrece pagar un pedido que el backend no va a cobrar, aunque el frontend se despliegue antes que el backend.
   - Con `deposit.orders`, el formulario de "Hacer pedido" muestra el total, "Ahora, con Mercado Pago" y "Al retirar" (`depositFor` sobre los productos; "Es el pago mínimo de Mercado Pago." si subió a $1.000), la política y "Pagar $X y pedir", con el plazo para pagar. Si la respuesta trae `payment.checkoutUrl`, guarda el pedido para `/pago` (`kind: "order"`) y sigue a Mercado Pago; si no, el comprobante de siempre ("Se paga: Al retirar").
   - Sin `deposit.orders` (todo negocio hasta la 4e, también los que cobraban las reservas), el formulario queda igual.

   e2e en `order-charge-form.spec.ts` con `deposit.orders` y la respuesta simulados (`chargeOrders` de `payment-states.ts`), y el formulario en los tres estilos en `mobile-viewports.spec.ts`.
8. **4e (hecha), encender el cobro.** Se abre sin merge automático: el dueño revisa los textos legales y la mergea.
   - `PublicOrdersService.create` cobra y `ORDERS_CHARGED` pasa a `true` (la página pública empieza a ofrecer el pago). En un negocio que cobra, `ChargesService.quote` sobre los productos (`bookingAmounts([], products)`): con cobro, suelta antes el pedido por pagar del mismo cliente (`releaseCustomerPending(…, 'order')`), crea el pedido `PENDING` con su `Payment` (vence a los `HOLD_MS`) en la misma transacción, y después la order (`start`); responde `payment` (`amount`, `total`, `checkoutUrl`) y no avisa a nadie hasta el pago. Si Mercado Pago no responde, el pedido se cancela y responde 503 (como una reserva). Menos de $1.000 o sin porcentaje: nace `NEW` y se paga al retirar, como antes. Si el negocio cobra pero falta `ChargesService` (no debería pasar), 503 en vez de un pedido sin cobrar.
   - `/terminos#pagos` pasa de "Pagos al reservar" a "Pagos al reservar y al pedir": el mismo porcentaje al pedir, cancelar un pedido pagado no lo devuelve, el acceso a Mercado Pago sirve para el cobro de cada reserva o pedido, sin respuesta de Mercado Pago el pedido no se crea, y si el cliente cancela un pedido antes de pagarlo y el pago llega igual, el negocio lo devuelve. "Reservas y pedidos" dice que un pedido se paga al retirar salvo que el negocio cobre al pedir, con un enlace a esa sección. `/privacidad` nombra los pedidos en los pagos, en para qué se usan, en Mercado Pago, en lo que guarda el navegador al pagar y en lo que se conserva al desconectar. La fecha de las dos ya era el 18 de diciembre de 2026.
   - El correo a los negocios que cobran queda como pregunta abierta (abajo): no se envía nada en este PR.

   Pruebas: `orders/order-charges.int-spec.ts` ("pedir en un negocio que cobra": nace por pagar y avisa solo al pagar, volver a pedir suelta el anterior, Mercado Pago caído, menos de $1.000 y sin porcentaje); e2e en `payments-charge.spec.ts`: un pedido pagado contra el Mercado Pago simulado, de la página pública (volver sin pagar, que el negocio no lo ve) a `/pago`, `/pedido/[token]` y Pedidos; `legal-links.spec.ts` (la sección y su enlace).

Cada parte se mergea sola y en este orden. Después de 4d y antes de 4e, el frontend ya sabe mostrar un pedido cobrado, así que encender el cobro no deja a ningún cliente con un pedido por pagar sin cómo pagarlo. Las decisiones de arriba están aprobadas.

## Preguntas abiertas

- Si hace falta avisar por correo a los negocios que ya cobran las reservas antes de cobrar también sus pedidos. Los términos ya dicen que el cobro se calcula sobre servicios y productos; este cambio es nuevo para los pedidos.
- Si conviene que el dueño pueda apagar el cobro solo para los pedidos (hoy, no: un solo ajuste).
