# Pago al reservar con Mercado Pago

Estado: PR 1 (conectar la cuenta) , PR 2a-1 (cobrar al reservar, el núcleo en el backend) , PR 2a-2 (el aviso de Mercado Pago) , PR 2b-1 (los datos para la página pública y la Agenda, y el Mercado Pago simulado de las e2e) , PR 2b-2 (el formulario y `/pago`) y PR 2b-3 (la página de la reserva) hechos; el resto, sin implementar. Parte de la decisión de `CLAUDE.md` (Pendientes, "Pagos"): cobro directo, el negocio conecta su propia cuenta y Reservahoy nunca tiene el dinero. El proveedor elegido es Mercado Pago, con OAuth y Checkout Pro.

## Qué entra y qué no

Entra: el dueño conecta su cuenta, elige qué porcentaje se paga al reservar, el cliente paga en Mercado Pago y la reserva se confirma sola.

Cómo se paga lo elige solo el dueño, para todo el negocio (decidido): el cliente no elige entre pagar ahora o en el local.

No entra en la primera versión: pagar en línea al terminar el servicio, comisión de Reservahoy, devoluciones desde el panel, otro proveedor, guardar tarjetas, cobrar el saldo restante.

## Cómo funciona

1. El dueño conecta su cuenta en Ajustes y define el porcentaje (10 a 100) y su política de devolución.
2. El cliente elige hora. Si hay algo que cobrar, la reserva se crea `PENDING` con un `Payment` y se abre la página de Mercado Pago.
3. Al aprobarse, la reserva pasa a `CONFIRMED` y recién ahí salen el correo al cliente y los avisos al equipo (correo y push).
4. Si no se paga a tiempo, la reserva pasa a `CANCELLED` y la hora se libera.

`PENDING` ya existe; hoy la API no lo crea (solo el seed y la demo, sin pago). Ya ocupa la hora en `booking_no_overlap`, `findMemberSlots`, los bloqueos y la Agenda, así que la restricción no cambia. Una `PENDING` sin `Payment` nunca se vence sola.

## Paso 0: comprobar con cuentas de prueba (antes de programar)

Lo de aquí sale de resúmenes de búsqueda de la documentación de Mercado Pago, que no se pudo leer directo, o no se encontró. Se comprueba con una aplicación y cuentas de prueba, y puede cambiar el plan:

- Que OAuth funcione en Chile con `offline_access`, y si hace falta que Mercado Pago apruebe la aplicación.
- API: la de **Orders** (`POST /v1/orders`, responde `checkout_url`). Mercado Pago la recomienda para integraciones nuevas y deja Preferencias como heredada. Comprobar que funcione con el token OAuth de otro vendedor en Chile.
- Que se pueda cobrar sin `marketplace_fee`.
- Los campos de una order para validar el pago (referencia, cuenta que cobra, monto, moneda y estado) y los del aviso (qué cuenta y qué order).
- Reintentos del aviso: cuántos y cada cuánto.
- Cómo se pone vencimiento a una order y si impide pagar después, si se pueden evitar los pagos pendientes (en Preferencias es `binary_mode`, que puede bajar la aprobación) y si se pueden excluir los medios en efectivo.
- Monto mínimo, tarifas vigentes y si el dueño puede revocar el acceso desde su cuenta, y cómo nos enteramos.
- Si probar OAuth exige una URL https pública (en local no llegan los avisos).

### Resultados (2 de diciembre de 2026, cuentas de prueba)

- Se puede crear una order sin el correo del cliente (`payer` omitido).
- La order trae con qué validar el cobro: `user_id` (cuenta que cobra), `total_amount`, `currency` (CLP), `external_reference` y `status`.
- Una order con `expiration_time` de 15 minutos, consultada después de que la página de pago avisara que se agotó el tiempo, sigue en `created`: el vencimiento no se puede leer del estado y lo decide nuestro temporizador.
- Una order en `created` se puede cancelar (`POST /v1/orders/{id}/cancel`, con `X-Idempotency-Key`) y queda en `canceled`. Su enlace ya no deja pagar: "No se puede continuar con este pago" y un botón "Volver a la tienda" hacia una de las direcciones de vuelta (en la prueba las tres eran la misma). No quedó comprobado cuánto faltaba para que venciera la order al abrirlo. `/pago` tiene que servir también para quien vuelve sin haber pagado.
- Las orders de prueba tienen un id que empieza con `ORDTST`.
- Las credenciales de prueba no muestran Client ID ni Client Secret (solo Public Key, Access Token y la cuenta de prueba), y activar producción pide sector, sitio web y aceptar términos.
- OAuth funciona en Chile con una aplicación creada dentro de una cuenta de prueba "Marketplace", sin pedir aprobación: otra cuenta de prueba (Vendedor) autorizó, y el código se cambió por un token de 180 días con `offline_access` y `refresh_token`. Sin PKCE ni `test_token`. La URL de vuelta fue `https://reservahoy.cl` (no se probó una local). Falta verlo con la aplicación real.
- Con ese token se creó una order que cobra la cuenta conectada (`user_id` de la order igual al de OAuth), sin `marketplace_fee`, y se pagó (`processed` / `accredited`). El token dice `live_mode: true` aunque la cuenta sea de prueba: `live_mode` no sirve para distinguirlas (`/users/me` trae la etiqueta `test_user`).
- El aviso de un cobro hecho con el token de OAuth llega a la aplicación de la plataforma, sin que el vendedor configure nada, un par de segundos después del pago: `POST` con `?data.id=<order>&data.external_reference=<referencia>&type=order`. El cuerpo trae `action` (`order.processed`), `application_id`, `user_id` (la cuenta que cobra), `live_mode: false` y en `data` el estado, los montos, la moneda, `external_reference` y los pagos con su id (`PAY...`) y medio (`account_money`). Sin datos del comprador. Cabeceras: `x-signature` (`ts` en segundos y `v1`), `x-request-id`, `x-socket-timeout: 25000`.
- La firma se comprobó con un aviso real: HMAC-SHA256 en hexadecimal de `id:<data.id en minúsculas>;request-id:<x-request-id>;ts:<ts>;` con la clave secreta de la aplicación como texto, comparado con `v1`. El `data.id` es el de la dirección y llega en mayúsculas: tal como llega no coincide. El panel muestra una sola clave.
- Renovar cambia los dos tokens, el de acceso y el de renovación.
- Reintentos del aviso: con webhook.site respondiendo `500`, el mismo aviso llegó 5 veces: al instante, 1 segundo después, a los ~16 minutos, a los ~52 y a las ~7 horas, desde IP distintas (de Amazon y de Google). Si el primero falla, el siguiente llega cuando la hora retenida casi vence: por eso la vuelta del cliente y el vencimiento también consultan el pago. No se filtra por IP: la firma basta.

### Con el código del PR 1 (3 de diciembre de 2026, aplicación de prueba)

Backend y panel en local, con la aplicación de prueba ("Reservahoy prueba", de la cuenta Marketplace) y el vendedor de prueba:

- La conexión completa funciona con PKCE activado en la aplicación (`code_challenge` S256 y `code_verifier` al cambiar el código): el token queda cifrado y vence a los 180 días.
- Si el vendedor ya autorizó la aplicación, Mercado Pago vuelve enseguida sin volver a preguntar.
- La URL de vuelta no puede ser local: `http://localhost:3001/...` da "Revisa la URL que ingresaste". Para probar en local se registra una dirección https de reservahoy.cl que no existe (`https://reservahoy.cl/mp-prueba/dashboard/settings/mercadopago`), se levanta el backend con `FRONTEND_URL=https://reservahoy.cl/mp-prueba` y, al volver a esa página "no encontrada", se cambia el comienzo de la dirección por la del panel local (con `?code=…&state=…`, dentro de los 10 minutos del código).
- Renovar funciona y cambia el token de renovación, pero el anterior sigue sirviendo (se probó minutos después): si dos renovaciones chocan, no se pierde la cuenta.
- Un token de renovación que no existe responde `400` con `error: "invalid_grant"`.
- El vendedor puede quitarle el acceso a la aplicación desde su cuenta (perfil → Seguridad → Aplicaciones conectadas). Mercado Pago no avisa: nos enteramos al renovar, que responde `invalid_grant`; la cuenta quedó por reconectar y sin tokens, como se esperaba. No se probó qué pasa con el token de acceso antes de renovar: si al crear la order Mercado Pago rechaza el token, el PR 2 debe dejar la cuenta por reconectar igual que al renovar.
- El token trae muchos más permisos de los que se usan (devoluciones, contracargos, tarjetas de clientes, suscripciones, `urn:global:admin:oauth`), sin haberlos pedido. El panel ofrece solo tres permisos para la aplicación (lectura, acceso offline y escritura), sin elegir cuáles por función; no se probó quitar lectura. Filtrar un token es grave: cifrado y nunca en logs ni Sentry.
- Un pago aprobado deja la order en `processed` / `accredited`, con `total_paid_amount` y el pago en `transactions.payments` (también `processed` / `accredited`).

Tarifas publicadas (resumen de búsqueda de mercadopago.cl, sin fecha en la página; no se vieron en el panel): Checkout 3,19 % + IVA con el dinero al instante y 2,89 % + IVA a 10 días; nuevos usuarios, 2,99 % y 2,69 % + IVA. Confirmadas el 4 de diciembre de 2026 en la página de Checkout ("Ver tarifas generales", sin promoción; el IVA va solo sobre la comisión) para el texto de Ajustes (3d).

### Pendientes del paso 0

- Repetir la conexión con la aplicación real, que exige activar producción (lo decide el dueño). Desde el 14 de diciembre de 2026 los permisos que informa Mercado Pago (`scope`) se guardan y se ven en Ajustes → Cobros → "Permisos de la conexión": la cuenta ya conectada los trae al renovarse una vez tras el deploy. Falta comparar eso con la lista vista en la prueba (devoluciones, contracargos, tarjetas, suscripciones, `urn:global:admin:oauth`) y mirar qué pantalla de autorización ve el dueño.
- Excluir medios en efectivo y evitar pagos pendientes.
- Monto mínimo (resuelto el 5 de diciembre de 2026): Mercado Pago no acepta pagos de menos de $1.000 en Chile, con ningún medio. `depositFor` (backend y panel, `MIN_CHARGE`) sube un abono menor a $1.000 y no cobra en línea una reserva que cuesta menos (se paga en el local); el formulario dice "Es el pago mínimo de Mercado Pago." y Cobros en Ajustes lo explica.

## PR 1: conectar la cuenta (hecho)

Con `MP_CLIENT_ID`, `MP_CLIENT_SECRET` y `PAYMENTS_ENC_KEY` en Render. Sin ellas, Ajustes no muestra el bloque (como los avisos push sin VAPID), así el código se despliega antes de activarlo. `MP_WEBHOOK_SECRET` y `MP_ENABLED` (en `false` corta los cobros nuevos, pero sigue procesando avisos de pagos ya iniciados) llegan con el PR 2, que es donde se usan.

PKCE y el rechazo (`invalid_grant`) quedaron comprobados con la aplicación de prueba (resultados del 3 de diciembre, arriba). En iPhone, la app instalada abre Mercado Pago en una hoja de Safari, que puede no tener la sesión del panel: se conecta desde el navegador.

### Datos
- `PaymentAccount`: `businessId` único, `mpUserId` único, `accessToken` y `refreshToken` cifrados, `expiresAt`, `connectedAt`. Cifrado AES-256-GCM con `crypto` de Node (no hay cifrado en el proyecto todavía). Los respaldos llevan solo el texto cifrado; si se pierde la clave, los dueños reconectan.
- `PaymentConnectAttempt`: hash del `state` (`newToken`/`hashToken`), `memberId`, verificador PKCE cifrado, vence a los 10 minutos, un solo uso.
- `Business.depositPercent Int?` (`null` = no se cobra) y `Business.paymentPolicy String?` (hasta 500 caracteres, obligatoria para activar).

### Rutas (solo `OWNER`, en `PANEL_ROUTES`)
- `POST /payments/connect/start` responde la URL de autorización; `POST /payments/connect` recibe `code` y `state`; `GET /payments/account`; `DELETE /payments/account`. Nunca responden los tokens.
- El `redirect_uri` es una página del panel (`/dashboard/settings/mercadopago`) que hace el `POST`, **no un GET del backend**: la demo es de solo lectura porque `blockedForDemo` rechaza lo que no sea GET, y un GET que guarda el token se lo saltaría.
- `PATCH /business` valida el porcentaje (409 si no hay cuenta conectada) y el panel manda los campos nuevos solo si cambiaron.

### Token
- Vence a los 180 días y al renovarlo cambia también el de renovación. Se renueva al usarlo o al abrir Ajustes si le quedan menos de 30 días, con bloqueo de fila (`FOR UPDATE`) para que dos peticiones no usen el mismo. Un negocio sin movimiento por 180 días tiene que reconectar.
- Si Mercado Pago rechaza el token: marca la cuenta como desconectada, avisa por correo a los dueños y a Sentry (sin datos).
- Desconectar borra los tokens. 409 si hay pagos en curso (duran 20 minutos).
  - Hecho distinto (5 de diciembre de 2026, tras el primer pago real): no se bloquea. Primero apaga el cobro y anula en Mercado Pago las orders de las reservas por pagar, con los tokens todavía guardados (`ChargesService.releaseOpenCharges`); si alguna se pagó justo, se confirma. Antes no se anulaban: un cliente podía pagar después, el aviso no se podía consultar sin token y la reserva vencía sin que nadie se enterara. Si Mercado Pago no responde, 503 y la cuenta sigue conectada. Si rechaza el token, desconecta igual.
- Token rechazado con reservas por pagar (5 de diciembre de 2026): sin token no se puede anular la order ni saber si se pagó. El correo a los dueños lista las reservas cuya order todavía se podía pagar (creadas en los últimos 15 minutos), con los datos del cliente, y al conectar de nuevo la misma cuenta se consultan esas orders (`ChargesService.recheckSince`): un pago que llegó recupera la reserva o queda sin reserva (UNMATCHED) y avisa. Con otra cuenta no se pueden consultar; queda lo que dijo el correo.

## PR 2: cobrar al reservar

Se divide en tres, todos desplegados apagados (sin claves no hay cuenta conectada y nadie cobra):
- **2a-1 (hecho)**: el núcleo en el backend. `ChargesService` (`backend/src/bookings/charges.service.ts`): reservar con cobro, la vuelta del cliente (`POST /public/bookings/:token/payment`), el vencimiento y cancelar una reserva por pagar. Un pago que llega sin reserva queda `UNMATCHED` y avisa a Sentry, todavía sin correos.
- **2a-2 (hecho)**: el aviso de Mercado Pago (`POST /payments/webhook`, `MP_WEBHOOK_SECRET`), los correos del `UNMATCHED` y un `@Throttle` propio en la ruta de reservar (20 por minuto por IP; con `THROTTLE_LIMIT`, el de las pruebas e2e, sube igual que el general).
- **2b**: lo que ve el cliente, en tres partes (la etiqueta "Por pagar" de la Agenda pasa al PR 3a, que la trabaja completa):
  - **2b-1 (hecho)**: sin cambios en pantalla. `GET /public/:slug` trae `deposit` (`percent` y `policy`, o `null`) con la misma regla que el cobro (`PaymentsService.charges`, que usa también `ChargesService.quote`), y la Agenda trae el `payment` de cada reserva (estado, montos, `expiresAt`, `paidAt`). Para las e2e, `MP_API_URL` y `MP_AUTH_URL` apuntan a un Mercado Pago simulado (`frontend/e2e/fake-mercadopago.mjs`, que el CI levanta); el backend las acepta solo si son http locales (`localOverride`), así una variable mal puesta en producción no manda los tokens a otro lado. `payments-charge.spec.ts` recorre por la API conectar, cobrar, pagar y confirmar.
  - **2b-2 (hecho)**: el formulario (cuánto se paga ahora y en el local, la política, "Pagar $X y reservar", en los dos estilos) y `/pago` (pantalla nueva, con el skill `frontend-design`; `pago` en `RESERVED_SLUGS`). El monto se calcula en el panel con la misma regla que `depositFor` (a `shared-rules.spec.ts`). La e2e hace la reserva completa en el navegador con el simulador, en un negocio propio (no el demo).
  - **2b-3 (hecho)**: `/reserva/[token]`: "Por pagar" con el botón para pagar y "Ya pagué, revisar" (al abrirla se revisa el pago en Mercado Pago), o lo pagado, lo que queda en el local y la política aceptada; un pago vencido, sin hora o devuelto dice en qué quedó. Cancelar una pagada avisa que la devolución depende de la política del negocio (el aviso a los dueños es del PR 3).

Sin el aviso (2a-1 solo), un pago igual se confirma: cuando el cliente vuelve o, a más tardar, al vencer, porque antes de liberar la hora se consulta la order.

### Datos
- `Payment`: `bookingId` único, `businessId`, `status` (`PENDING`, `APPROVED`, `EXPIRED` si venció, `CANCELLED` si una persona canceló la reserva antes de pagar, `WAIVED` si el negocio la confirmó sin el pago, `UNMATCHED`, `REFUNDED`, `CHARGED_BACK`), `amount` y `total` en pesos enteros, `policyText` (la que aceptó el cliente), `orderId` único, `providerPaymentId` único, `expiresAt`, `paidAt`.
- `BookingItem.price Int?`: precio al reservar (hoy se lee el del servicio, que puede cambiar).

### Crear la reserva (`BookingsService.create`)
- Se cobra `depositPercent` sobre la suma de los servicios con precio. Si la suma es 0, la reserva se confirma como hoy.
- La reserva y el `Payment` se crean en la misma transacción; la order se crea **después** (nunca una llamada externa dentro de la transacción). Si Mercado Pago falla, la reserva pasa a `CANCELLED` y se responde 503.
- A Mercado Pago van el monto, "Reserva en {negocio}" y `external_reference` = id del `Payment`. Nunca nombre, correo, notas ni el nombre del servicio. Tampoco el `manageToken`, que permite cancelar: la vuelta es a `/pago`, que lo busca en `localStorage` (no `sessionStorage`: en el celular la app de Mercado Pago puede devolver al cliente en otra pestaña; dura una hora y se borra al saber cómo terminó el pago, por si el equipo es compartido); si se abrió en otro navegador, dice que revise su correo. `pago` va en `RESERVED_SLUGS`.
- La order vence a los 15 minutos y la hora se retiene 20, para alcanzar a recibir el aviso.
- Abuso: el límite de 3 reservas por hora por correo se mantiene (las que no se pagaron no cuentan, así el cliente puede reintentar), se suma un máximo de una `PENDING` por correo y negocio (reservar de nuevo suelta la anterior y cancela su order) y un `@Throttle` propio en la ruta (2a-2, 20 por minuto por IP). Por comprobar en producción: el navegador llega al backend a través de Vercel (el rewrite de `/api`) y con `trust proxy` en 1 el backend podría estar viendo la IP de Vercel y no la del cliente. Vale para todos los límites por IP (también el del login), por eso este quedó en 20 y no más bajo.
- Sin pagos en efectivo (`config.payment_method.not_allowed_types`: `ticket` y `atm`), que quedan pendientes por días. Por comprobar con Mercado Pago real que Chile los acepta así.
- Si Mercado Pago rechaza el token al cobrar (401), es como si lo rechazara al renovar: la cuenta queda por reconectar, el negocio vuelve al pago en el local (`depositPercent` en `null`, así sigue recibiendo reservas) y se avisa a los dueños. Lo mismo al renovar.
- `MP_ENABLED=false` corta los cobros nuevos: se reserva como sin cobro.

### Enterarse del pago
Tres caminos llaman al mismo `syncPayment`, que consulta el pago en Mercado Pago y nunca confía en lo que llega:
- **Aviso** `POST /payments/webhook` (en `PUBLIC_ROUTES`): verifica `x-signature` (con el `data.id` en minúsculas), usa `@SkipThrottle` (los avisos llegan desde pocas IP y el límite global es 60 por minuto) y no usa DTO (el `ValidationPipe` rechaza campos desconocidos). Responde 200 si no hay nada que hacer (otro tipo de aviso, una order que no es nuestra), 401 si la firma no coincide, y 503 sin `MP_WEBHOOK_SECRET` o si Mercado Pago no responde al consultar la order, para que lo repita. No se mira el `ts` de la firma: un aviso repetido solo vuelve a consultar. Va en `bookings/payment-webhook.controller.ts` y no en `PaymentsModule`, que no puede importar `BookingsModule` (ciclo).
- En la aplicación de Mercado Pago (PR 4): Webhooks hacia `https://<api>/payments/webhook` con el evento de orders y la clave secreta en `MP_WEBHOOK_SECRET` (Render). Falta comprobar con un aviso real que `?data.id` y `type=order` llegan como en la prueba.
- **Vuelta del cliente** (`/pago`).
- **Vencimiento**: un temporizador por pago en el proceso y una revisión al arrancar. No un sondeo periódico: mantendría despierta a Neon. Al vencer, primero cancela la order en Mercado Pago y recién después libera la hora; si no se pudo cancelar porque se pagó en ese momento, la reserva se confirma. Lo mismo al cancelar una reserva por pagar (el cliente o el negocio). Si Mercado Pago no responde, reintenta 3 veces en 5 minutos y después libera la hora.

`syncPayment` exige que la cuenta, el monto, la moneda y la referencia coincidan. La confirmación es un `updateMany` condicional y solo quien pasa la reserva a `CONFIRMED` envía los correos, como al cancelar. Durante un despliegue puede haber dos procesos, y así no se repite.

### Pagó pero no hay reserva
Cancelar la order antes de liberar la hora debería dejarlo en casos raros. Si el pago llega con la reserva vencida o cancelada, se intenta confirmarla de nuevo. Si choca con `booking_no_overlap`, o la canceló una persona, queda `UNMATCHED`: correo a los dueños (con los datos del cliente) y al cliente, una sola vez (2a-2), y un aviso fijo en la Agenda hasta resolverlo (PR 3c). Igual con un segundo pago aprobado de la misma reserva. El negocio devuelve desde su cuenta.

### Página pública (los dos estilos)
Antes del botón: cuánto se paga ahora, cuánto queda por pagar en el local y la política del negocio. El botón dice "Pagar $X y reservar". `/reserva/[token]` muestra "Por pagar" con el botón para pagar, o lo pagado. `/pago` es una pantalla nueva que ven los clientes: usa el skill `frontend-design`.

## PR 3: panel y cancelaciones, en cuatro partes

Cada parte se mergea sola y en este orden: 3b y 3c usan lo que muestra la Agenda en 3a. 3d no depende de nada y puede ir en cualquier momento antes del PR 4.

- **3a (hecho): la Agenda con el pago.**
  - Cada reserva con cobro dice "Por pagar" (con la hora en que se libera), "Abono pagado $X" o "Pagada" (pago completo). Depende de tener un `Payment` sin pagar, no del estado: `COMPLETABLE` y `canComplete` no cambian (una `PENDING` sin pago, como las de la demo, se completa igual que hoy).
  - Una por pagar deja solo "Confirmar sin pago" y "Cancelar", y el backend responde 409 al completar o marcar "No se presentó" una por pagar.
  - "Confirmar sin pago" es para cuando el negocio acepta la reserva igual (por ejemplo, el cliente le pagó por otro lado). Primero cancela la order en Mercado Pago, como al vencer: si justo se pagó, queda pagada. Si no, el pago queda `WAIVED` (`ChargesService.confirmUnpaid`), la reserva `CONFIRMED` y salen los correos de una reserva nueva (`announce`), una sola vez. Si Mercado Pago no responde al cancelar, se confirma igual. `WAIVED` y no `CANCELLED` porque la order pudo no cancelarse: un pago que llegue después la deja `APPROVED` (sin correos de pago sin hora) y, si la reserva ya se canceló, `UNMATCHED`. Reactivar una reserva cancelada sin pagar también la deja `WAIVED`, sin correos. Sin ruta nueva: es `PATCH /agenda/:id/status` con `CONFIRMED`. `/pago` y `/reserva/[token]` dicen que el negocio la confirmó sin el pago en línea.
  - El profesional ve el pago de sus reservas y confirma sin pago las suyas, como cancela las suyas. Una ruta nueva va a `api-isolation.spec.ts`.
- **3b (hecho): cancelar una pagada y avisar a los dueños.**
  - En la Agenda, el diálogo de cancelar una pagada dice el monto y que la devolución se hace desde Mercado Pago. El correo al cliente dice lo mismo, con la política que aceptó.
  - Si el cliente cancela una pagada con su enlace, o la cancela un profesional, se avisa por correo a los dueños con el monto, para que devuelvan si corresponde. Solo las pagadas: el aviso de cualquier cancelación sigue en los pendientes de `CLAUDE.md` (configurable como el de reservas nuevas).
  - Hecho así: `ChargesService.notifyPaidCancellation` (correo `paidBookingCancelledForOwner`, a todos los dueños activos con cuenta, con quién la canceló, los datos del cliente, lo pagado y la política), desde `ManageBookingService.cancel` y desde `AgendaService.updateStatus` cuando cancela alguien que no es dueño. Cancelar con el enlace pasó a un `updateMany` condicional, como en la Agenda, así dos cancelaciones al mismo tiempo no avisan dos veces (la segunda responde 409). El correo al cliente cuando cancela el negocio lleva `paid` (lo pagado y la política). La Agenda muestra "Pagó $X · la devolución, si corresponde, se hace desde Mercado Pago" en una pagada cancelada, y `/reserva/[token]` deja de mostrar lo del local y dice que la devolución depende de la política del negocio.
- **3c (hecho): devoluciones, contracargos y pagos sin hora.**
  - Lo que dice la documentación de Mercado Pago (Orders): una devolución total deja la order `refunded` / `refunded`; una parcial, `processed` / `partially_refunded`; un contracargo, `charged_back` / `in_process` mientras se disputa, y después `settled` si el dinero volvió al comprador o `reimbursed` si el vendedor ganó y el dinero volvió a él (tabla "Estados de la transacción" de Checkout API vía Orders, revisada el 6 de diciembre de 2026). `GET /v1/orders/{id}` trae `transactions.refunds[]` (con `amount` en texto y `status` `processed`) y `transactions.chargebacks[]`. Los dos llegan con el aviso `order` (el contracargo con la acción `order.charged_back`), y como el aviso ya vuelve a leer la order, no hace falta atender otro tipo de aviso ni el nombre de la acción.
  - Una pagada (`APPROVED` o `UNMATCHED`) se sigue consultando (`ChargesService.settle`): devuelta entera queda `REFUNDED`, final (no se consulta más); con contracargo, `CHARGED_BACK`, que se sigue consultando: si el negocio gana la disputa (`reimbursed`) vuelve a `APPROVED` (también una que estaba `UNMATCHED`: no se guarda cuál era, y "pagada" es lo cierto). Una devolución parcial no cambia el estado (sigue pagada, porque el cliente igual viene) y guarda la suma en `Payment.refundedAmount`. El cambio es un `updateMany` con el estado leído, así dos avisos a la vez no se pisan. Sin correo por un contracargo: Mercado Pago le avisa al vendedor y él lo responde desde su cuenta.
  - La Agenda dice "Pagó $X · se le devolvieron $Y" y `/reserva/[token]` suma "Te devolvieron $Y".
  - Revisado contra la referencia de Orders (6 de diciembre de 2026): coinciden los estados de la order, `total_amount` en texto, las devoluciones (`status` `processed`) y los códigos de cancelar (409 `order_already_canceled` y `cannot_cancel_order`). Se ajustó el contracargo (arriba) y que un 403 `pa_unauthorized_result_from_policies` (cuenta bloqueada, claves revocadas) es un rechazo como el 401; otro 403 (`forbidden`, permisos) sigue siendo una falla. Una order `processing` (pago en revisión) no está pagada: al vencer se libera la hora y, si después se aprueba, se recupera o queda sin hora como cualquier pago tardío. No se probó a mano una devolución parcial ni un contracargo reales.
  - Aviso fijo arriba de la Agenda, solo para los dueños, con los pagos `UNMATCHED` sin `resolvedAt` (`GET /agenda/unmatched`): quién pagó, cuánto, la hora que quería y su contacto, con "Marcar como resuelto" (`POST /agenda/unmatched/:id/resolve`, que guarda `Payment.resolvedAt`). Uno devuelto entero sale solo del aviso (ya no es `UNMATCHED`).
  - El simulador tiene atajos para lo que en la API real hace el vendedor o el banco: `POST /checkout/:id/refund` (entera, o parcial con `?amount=`) y `POST /checkout/:id/chargeback`.
- **3d (hecho): Ajustes explica los costos.** Antes de conectar, la comisión de Mercado Pago (el valor vigente, revisado en su sitio) y que ante un contracargo su Programa de Protección al Vendedor no cubre servicios. Solo texto en `PaymentSettings`.
  - Hecho así: "Lo que cobra Mercado Pago" (`PaymentCosts`) bajo "Conectar Mercado Pago", solo antes de la primera conexión (con la cuenta por reconectar no tapa el aviso). Las tarifas generales van fijas en `MP_FEES` con la fecha en que se revisaron (4 de diciembre de 2026: 3,19 % + IVA al instante, 2,89 % + IVA a 10 días), con el enlace a la página de Mercado Pago y que si la cuenta tiene otras se aplican esas. La página de requisitos del programa dice que no cubre servicios, licencias ni productos digitales: el texto lo dice y enlaza ahí. Los dos enlaces se abren aparte. Al revisar las tarifas de nuevo, cambiar `MP_FEES` y su fecha.

## PR 4: legal y activación

1. (hecho) `/terminos`: cambiar "ni gestiona pagos entre ellos". El negocio es el vendedor; Reservahoy solo conecta y no es parte de la compraventa, reembolsos, contracargos ni boletas.
   - Hecho así: "Reservas" ya no dice que no gestiona pagos y hay una sección nueva, "Pagos al reservar" (`/terminos#pagos`): el negocio es el vendedor y el dinero llega directo a su cuenta (Reservahoy no lo recibe, retiene ni transfiere, no es parte de la compraventa y no cobra comisión); el negocio define la política y se encarga de devoluciones, contracargos y boletas desde Mercado Pago (cancelar una pagada no la devuelve); rigen también los términos de Mercado Pago y sus comisiones las paga el negocio; el acceso a la cuenta se guarda cifrado y solo sirve para crear, revisar y cancelar los cobros, y se puede desconectar desde Ajustes o desde Mercado Pago; sin respuesta de Mercado Pago no se reserva, y un pago sin hora lo resuelve el negocio. El encargo suma el cobro a su objeto y el pago de cada reserva a los datos.
2. (hecho) `/privacidad`: Mercado Pago, los datos de pago que guardamos y los de la cuenta conectada, con la fecha en las dos páginas.
   - Hecho así: los datos del pago de una reserva (montos, estado, política aceptada e identificadores de Mercado Pago; la tarjeta no pasa por Reservahoy) y de la cuenta conectada (número, acceso cifrado y su vencimiento, fecha, cobro y política); para qué (cobrar por cuenta del negocio); Mercado Pago en los proveedores (recibe de nosotros solo el monto y el nombre del negocio; lo que el cliente ingresa al pagar lo recibe directo, como proveedor del negocio, con su propia política); la reserva que se está pagando en el navegador por una hora; que al desconectar se borra el acceso y los pagos siguen con las reservas; el acceso cifrado en Seguridad. Las dos páginas quedan con la fecha del 5 de diciembre de 2026, el día en que salió el correo y se publicaron.
3. (hecho) Sumar todo a la revisión legal pendiente (`CLAUDE.md`, "Pendientes conocidos").
4. (hecho) **Antes de activar**, correo a los negocios por el proveedor nuevo (compromiso de los términos). Las páginas dicen que se avisa antes de aplicar el cambio, así que el PR 4 se mergeó después del correo. Salió el 5 de diciembre de 2026 con este texto:

   > **Asunto:** Reservahoy suma cobros con Mercado Pago
   >
   > Hola, te escribimos porque actualizamos los términos de uso y la política de privacidad de Reservahoy: pronto vas a poder cobrar un abono o el total al reservar, con tu propia cuenta de Mercado Pago.
   >
   > - Es opcional. Si no conectas tu cuenta, todo sigue igual y tus clientes pagan en el local.
   > - Si la conectas, tus clientes pagan en la página de Mercado Pago y el dinero llega directo a tu cuenta. Reservahoy no lo recibe ni cobra comisión; Mercado Pago cobra la suya.
   > - Tú defines tu política de devolución y haces las devoluciones desde tu cuenta de Mercado Pago.
   > - Mercado Pago es un proveedor nuevo que recibe datos de tus clientes: los que ingresan al pagar, directamente en su página. Reservahoy le envía solo el monto y el nombre de tu negocio.
   >
   > Los cambios están en https://reservahoy.cl/terminos#pagos y https://reservahoy.cl/privacidad. Si no estás de acuerdo, puedes cerrar tu cuenta escribiendo a contacto@reservahoy.cl.
5. (hecho, 5 de diciembre de 2026) Claves en Render y un pago real con su propio negocio: un abono de $1.000 volvió a la reserva confirmada con "Abono pagado" y llegaron $962 a la cuenta (menos la comisión). La aplicación real (la de la cuenta del dueño, no "Reservahoy prueba") necesita PKCE en "Sí" y la URL de vuelta `https://reservahoy.cl/dashboard/settings/mercadopago`; si quedó la de prueba (`/mp-prueba/...`), borrarla.
6. (hecho) Reglas en `CLAUDE.md`, sacar "Pagos" de pendientes.

Para los fundadores es una función nueva: la activan si quieren.

## Pruebas

- Unitarias: cálculo del abono, firma del aviso, cifrado, que nada personal llegue a la order.
- Integración (Mercado Pago simulado): aviso repetido, dos a la vez, perdido, con monto o cuenta que no coincide; pago tardío con la hora libre y ocupada; vencimiento; cancelar mientras se paga; `BookingsService.create` sin cobro igual que hoy.
- e2e: reserva con pago simulado, `/pago` sin la reserva guardada, Ajustes, la demo no puede conectar, `api-isolation.spec.ts`, `mobile-viewports.spec.ts` y la página pública en los dos estilos.
- `scrub.spec.ts`: nada de pagos ni tokens llega a Sentry.

## Decisiones (confirmadas por el dueño el 3 de diciembre de 2026)

1. Cobro: un solo porcentaje por negocio (`depositPercent`). En Ajustes se muestra como tres opciones: "Pago en el local" (`null`, como hoy), "Abono" (10 a 99) y "Pago completo" (100).
2. Servicios sin precio: no suman al abono.
3. Tiempo para pagar: 15 minutos, la hora retenida 20.
4. Si Mercado Pago falla: no se reserva (503). Dejar reservar sin abono anularía la exigencia.
5. El cliente puede cancelar una reserva pagada; la devolución sigue la política del negocio.
6. Sin comisión de Reservahoy y gratis para todos por ahora.
