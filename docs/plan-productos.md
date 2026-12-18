# Productos: sumados a una reserva y pedidos para retirar

Estado: PR 1 hecho (1a backend del catálogo, 1b panel y 1c ordenar) y PR 2 completo (backend de la reserva con productos, su cobro, mostrarlos en la Agenda, `/reserva/[token]` y los correos, un solo árbol de servicios y productos en `ServicePicker`, y elegirlos con su cantidad y reservar con ellos en la página pública de todo negocio) y del PR 3 las partes 3a-1 (las tablas de pedidos, `GET /orders` y `PATCH /orders/:id/status`, el permiso `orders` y borrar un cliente o un negocio con sus pedidos) 3a-2 (crear, ver y cancelar un pedido por la API pública, sin pantallas todavía), 3b (los correos y la push de los pedidos), 3c (el panel de pedidos, la franja de la Agenda y la planilla) 3d (la página `/pedido/[token]` del cliente) y 3e (pedir solo productos en la página pública; en canchas no, `productOrders`); el resto, sin implementar. Nace de un negocio real (un mecánico): vende productos (repuestos, neumáticos, filtros) que no necesitan tiempo de atención ni duración total, y el cliente los retira cuando quiere. A veces van junto a un servicio ("cambio de aceite" + "filtro") y a veces solos.

## Por qué no un servicio de 0 minutos

Se pensó primero en dejar `durationMin` (y `totalMin`) en 0. No sirve:

- Hoy la API no lo acepta (`durationMin` va de 5 a 480).
- Si se bajara el mínimo, `computeSlots` avanza de a `stepMin`, que es el servicio más corto (`blockFor`): con 0 el ciclo no avanza y el backend se cuelga al pedir disponibilidad. Pasa también si un producto de 0 va junto a un servicio normal.
- Una reserva de 0 minutos es un `tsrange` vacío: `booking_no_overlap` no la ve chocar con nada y la Agenda mostraría tarjetas sin alto.
- Igual obligaría al cliente a elegir profesional, día y hora, que es justo lo que el producto no necesita.

Mientras no exista esto, el arreglo sin código es un servicio de 5 minutos, sin duración total, con "Lo retiras cuando quieras dentro del horario" en la descripción.

## Qué entra y qué no

Entra:

1. Un catálogo de **productos** por negocio: nombre, descripción, precio, foto, categoría y subcategorías, orden y activo. Sin duración y sin profesionales.
2. **Productos sumados a una reserva**: el cliente agrega productos (con cantidad) a una reserva con uno o más servicios. No cambian el bloque de la agenda.
3. **Pedidos solo de productos**: sin profesional ni hora. El cliente elige productos, deja sus datos y el negocio le avisa cuando está listo para retirar.
4. Más adelante, **cobrar los pedidos** con Mercado Pago, como las reservas.

No entra: stock e inventario, despacho a domicilio, variantes (talla, medida) dentro de un producto (cada variante es un producto), precio "a consultar", cambiar el contenido de un pedido ya hecho desde el panel.

## Decisiones

- **Cantidad**: sí, por línea, de 1 a `MAX_PRODUCT_QUANTITY` (20). Como mucho `MAX_PRODUCT_LINES` (10) productos distintos por reserva o pedido. No cuentan para `MAX_SERVICES_PER_BOOKING`.
- **Sin stock**: el dueño desactiva el producto cuando se le acaba, igual que un servicio.
- **Precio obligatorio** en un producto (un producto sin precio no tiene sentido en un pedido). Se guarda el precio al momento de pedir (`unitPrice`), como `BookingItem.price`.
- **El pedido no lleva día ni hora**: "lo retiras en el local cuando quieras, dentro del horario". El negocio avisa con "Listo para retirar", que también cubre el caso de un repuesto que hay que encargar.
- **Los pedidos los ven y manejan los dueños y recepción**: no son de ningún profesional, y recepción atiende el mostrador y ya maneja la agenda de todos. Va como el permiso `orders` de `can` (`auth/membership.ts`), nunca comparando roles; el profesional recibe 403. El profesional sí ve los productos de sus propias reservas. Descargar los pedidos en CSV y cobrarlos (PR 4) siguen siendo solo de los dueños, como la descarga de datos y los pagos sin hora.
- **El cobro de pedidos queda al final** (PR 4). Hasta entonces se pagan en el local, aunque el negocio cobre las reservas en línea.
- **Productos y pedidos aparecen solo si el negocio tiene productos activos**: no hay ajuste para encenderlos.

## Relación con `docs/tipos-de-negocio.md`

Ese documento planea `Product`, `Order` y `OrderItem` para los negocios de comida (`Business.mode = ORDERS`). Este plan usa las mismas tablas, para que no haya dos catálogos de productos:

- `Product` nace sin `prepMin`. La comida lo suma después como columna opcional.
- `Order.pickupAt` nace opcional: el mecánico no lo usa; la comida lo exige (hora de retiro con capacidad por franja).
- `OrderStatus` parte con lo que necesita el mecánico. La comida agrega `PREPARING`.

Lo que aquí se decide para el pedido sin hora no cambia lo de la comida: allá la diferencia es la hora de retiro y la capacidad, que vienen encima.

## Modelo de datos

Tablas nuevas:

- **`Product`**: `id`, `businessId`, `name`, `description?`, `price` (Int, pesos, obligatorio), `imageKey?`, `category?`, `subcategories String[]`, `position`, `active`, `createdAt`. Mismas reglas de categoría y subcategorías que `Service` (`SERVICE_SUBCATEGORIES_MAX`; sin categoría no hay subcategorías).
- **`BookingProduct`**: `bookingId`, `productId`, `position`, `quantity`, `unitPrice`. `@@id([bookingId, position])`, `@@unique([bookingId, productId])`, borrado en cascada con la reserva.
- **`Order`**: `id`, `businessId`, `customerId` (el mismo `Customer` de las reservas, buscado por correo dentro del negocio), `status`, `notes?`, `manageToken @unique`, `pickupAt?` (para la comida; null en el mecánico), `createdAt`, `readyAt?`, `closedAt?` (retirado o cancelado), `cancelReason?`.
- **`OrderItem`**: `orderId`, `productId`, `position`, `quantity`, `unitPrice`. Mismas llaves que `BookingProduct`.
- **`OrderStatus`**: `NEW` (recibido) → `READY` (listo para retirar) → `PICKED_UP` (retirado); además `CANCELLED`. El PR 4 suma `PENDING` (por pagar), con el mismo sentido que en `Booking`.

Un producto no se borra: se desactiva (lo referencian reservas y pedidos), igual que un servicio.

`Booking` no cambia: `startsAt`, `endsAt`, `memberId` y `booking_no_overlap` siguen igual, porque los productos no suman tiempo.

## Reglas

### Productos en una reserva

- `POST /public/:slug/bookings` acepta además `products: [{ productId, quantity }]` (opcional). Sin servicios no hay reserva: si viene solo `products`, es un pedido (400 con un mensaje que lo dice, para que un frontend equivocado no cree una reserva vacía).
- Los productos deben ser activos y del negocio (si no, 404, igual que un servicio inválido); un producto repetido, 400. No dependen del profesional.
- El bloque y la disponibilidad se calculan solo con los servicios (`blockFor`, `computeSlots` sin cambios).
- Cobro: el total es la suma de los servicios con precio más `unitPrice × quantity` de cada producto. `depositFor` no cambia: recibe la lista de montos. `Payment.total` pasa a decir "servicios y productos". A Mercado Pago siguen yendo solo el monto y "Reserva en {negocio}".
- Correos (confirmación al cliente, reserva nueva al equipo), push (`newBookingPush` no lleva productos: basta el servicio), Agenda, `/reserva/[token]` y el comprobante muestran los productos con cantidad y precio.

### Pedidos

- Se crean con `POST /public/:slug/orders`: `products`, `name`, `email`, `phone?`, `notes?`. Mismo límite por IP que reservar (20 por minuto), mismo `acceptsBookings` (dueño activo y verificado) y mismo 403 en la demo (no se guarda, para no mostrar datos de quien pidió).
- Aviso de pedido nuevo: por correo y push a quienes manejan los pedidos (`rolesWith('orders')`: dueños y recepción), activos y con `newBookingsScope = ALL`. Con `OWN` o `NONE` no llega (un pedido no es de nadie). Nunca a un profesional.
- Correo al cliente al pedir: qué pidió, total, "te avisaremos cuando esté listo", dirección y horario del local, y el enlace a `/pedido/[token]`.
- `PATCH /orders/:id/status` (permiso `orders`: dueños y recepción):
  - `NEW` → `READY`: le avisa al cliente por correo que puede retirarlo, **una sola vez** (`updateMany` condicional, como el servicio listo). Guarda `readyAt`.
  - `NEW` o `READY` → `PICKED_UP`: guarda `closedAt`.
  - `NEW` o `READY` → `CANCELLED`, con `reason` opcional: le avisa al cliente, una vez.
  - `READY` → `NEW`: por si se marcó por error (sin correo).
  - Cualquier otro cambio responde 409.
- El cliente ve su pedido en `/pedido/[token]` (`GET /public/orders/:token`) y lo cancela mientras esté `NEW` (`POST /public/orders/:token/cancel`, `CUSTOMER_CANCELLABLE_ORDER`). Listo para retirar ya no: el negocio ya lo preparó o encargó lo que faltaba, así que el cliente habla con el negocio, que lo cancela desde el panel (se decidió al hacer la 3d; antes eran `NEW` y `READY`). Al cancelar se avisa por correo a quienes manejan los pedidos (como el pedido nuevo), una vez: a diferencia de una reserva, el negocio puede haber encargado el repuesto y no tiene una agenda donde verlo.
- Un pedido `READY` que nadie retira no vence solo: queda en la lista con los días que lleva esperando.

### Permisos

- `GET /products`: los dos roles (el profesional, en solo lectura, como los servicios). Crear, editar, ordenar y fotos: solo dueños.
- `/orders/*`: permiso `orders`, dueños y recepción (403 al profesional, 404 con otro negocio). `GET /business/export/orders.csv`: solo dueños.
- Todas las rutas nuevas van en `PANEL_ROUTES` o `PUBLIC_ROUTES` de `api-isolation.spec.ts`.

## API

Panel:

- `GET /products`, `POST /products`, `PATCH /products/:id`.
- `POST /products/:id/image`, `DELETE /products/:id/image` (R2, igual que la foto de un servicio).
- `PUT /products/order` (`ids`: todos los productos del negocio, como `PUT /services/order`).
- `GET /orders?status=` (por defecto `NEW` y `READY`, los más antiguos primero), `PATCH /orders/:id/status`.

Públicas:

- `GET /public/:slug` suma `products` (solo los activos, en su orden, con `imageUrl`), desde el PR 2.
- `POST /public/:slug/bookings` suma `products`.
- `POST /public/:slug/orders`, `GET /public/orders/:token`, `POST /public/orders/:token/cancel`.

## Página pública

- Las categorías de productos van como principales después de las de servicios, con sus botones armados igual (`publicTree`, `CategoryButton`; un solo árbol desde el 2d-2). Cada tarjeta lleva foto, nombre, precio y un selector de cantidad (− 1 +, botones de 40 px en el celular).
- El resumen de lo elegido junta servicios y productos.
  - **Con al menos un servicio**: el flujo de siempre (profesional, día y hora); los productos se ven en el resumen, el formulario y el comprobante.
  - **Solo productos**: se salta profesional y hora y va directo a los datos. El botón dice "Hacer pedido" (o "Pagar $X y pedir" en el PR 4). La confirmación es un comprobante sin hora: "Pedido recibido", los productos y "Te avisaremos cuando esté listo para retirar".
- `/pedido/[token]`: estado (Recibido, Listo para retirar, Retirado, Cancelado), productos, total, dirección (`mapsUrl`), teléfono (`PhoneLink`) y "Cancelar pedido".
- Se revisa en los tres estilos (Clásico, Vitrina y Portada) y desde 280 px, como toda la página pública. Es una pantalla para clientes: va con el skill `frontend-design:frontend-design`.

## Panel

La barra de abajo del celular ya tiene seis pestañas: no se suman dos más.

- **Productos dentro de Servicios**: arriba, un selector "Servicios | Productos". El formulario de producto es el de servicio sin duraciones ni profesionales, con el precio obligatorio (`PriceInput`) y la foto (`PhotoPicker`). "Ordenar" funciona igual (`CatalogOrder`, la misma pantalla para los dos).
- **Pedidos desde la Agenda**: a quien maneja los pedidos (dueños y recepción), si hay pedidos `NEW` o `READY`, la Agenda muestra arriba una franja "3 pedidos por retirar" que lleva a `/dashboard/orders`. Esa pantalla es una lista con tarjetas como las de la Agenda: cliente, contacto, productos, total, notas, cuánto lleva y los botones "Listo para retirar", "Retirado" y "Cancelar" (con diálogo, como cancelar una reserva). Si el profesional entra a esa dirección, lo lleva a la Agenda.
- **Agenda**: una reserva con productos los lista debajo de los servicios ("+ Filtro de aceite × 1").
- La push de pedido nuevo abre `/dashboard/orders`.

Rutas nuevas del frontend: `/pedido/[token]` (y `pedido` en `RESERVED_SLUGS`; también `pedidos` y `productos`, por si acaso). `/dashboard/orders` queda dentro del panel.

## Privacidad y términos

Se guarda un dato nuevo de los clientes: qué productos suman a una reserva (desde el PR 2e) y qué piden (PR 3). Por la regla de `CLAUDE.md`, se actualizan `/privacidad` y `/terminos` y su fecha en el PR 2e, y de nuevo en el PR 3 si los pedidos cambian lo que dicen: el negocio sigue siendo el responsable y Reservahoy el encargado. No hay proveedor nuevo. En el PR 4 (4e), el cobro de pedidos entra en "Pagos al reservar y al pedir" (`/terminos#pagos`).

## Cobro de pedidos (PR 4)

El plan detallado, con sus partes y lo que falta decidir, está en `docs/plan-cobro-pedidos.md`. En resumen:

- `Payment.bookingId` pasa a opcional y se suma `productOrderId` opcional (no `orderId`: `Payment.orderId` ya es la order de Mercado Pago), con un `CHECK` de que va exactamente uno.
- Un pedido de un negocio que cobra nace `PENDING` con su `Payment` y la order de Mercado Pago. No retiene una hora, pero vence igual (`ORDER_TTL_MIN`): sin pago, pasa a `CANCELLED`.
- El aviso de Mercado Pago, la vuelta (`/pago`), las devoluciones, los contracargos y los pagos sin pedido siguen las reglas de las reservas (`ChargesService`), ahora para los dos casos. Es el cambio con más riesgo del plan: se hace aparte y con sus pruebas de integración.
- El abono (`depositPercent`) vale igual para un pedido: el dueño no elige un porcentaje distinto.

## Pruebas

- Integración: productos (CRUD, orden, permisos), reserva con productos (el bloque no cambia, precios guardados, total y abono con productos), pedidos (crear, estados permitidos y 409, correos una sola vez, cancelar con el enlace, demo 403, negocio sin dueño verificado), en `staff-permissions.int-spec.ts` lo que el profesional puede y no puede, y en `reception-permissions.int-spec.ts` lo que recepción puede con los pedidos.
- `shared-rules.spec.ts` si el total con cantidades queda en el panel y en el backend.
- `api-isolation.spec.ts` con todas las rutas nuevas.
- e2e: el catálogo en el panel (`products.spec.ts`), una reserva con productos y un pedido solo de productos en la página pública (`product-order.spec.ts`), la lista de pedidos y sus estados, `/pedido/[token]`, y `mobile-viewports.spec.ts` con las pantallas nuevas.
- El seed suma algunos productos a un negocio local para probarlo (no a la demo de producción hasta que esté terminado).

## Orden de los PR

1. **Catálogo**, en tres partes. La página pública todavía no muestra los productos y `GET /public/:slug` no trae `products`: un negocio que cargue productos antes del PR 2 tendría en su página cosas que el cliente ve pero no puede pedir. No guarda datos de clientes, así que privacidad y términos no cambian.
   - **1a, backend**: la tabla `Product` (migración), `GET/POST /products`, `PATCH /products/:id` y la foto (`POST/DELETE /products/:id/image`), con las reglas de categoría, precio y permisos, sus pruebas de integración (también en `staff-permissions.int-spec.ts`) y las rutas en `api-isolation.spec.ts`. Un producto nuevo queda al final (`position`). Nadie llama a estas rutas todavía, así que se despliega sin cambiar nada que se vea.
   - **1b, panel**: el selector "Servicios | Productos", la lista por categoría, el formulario (con `PriceInput`, `PhotoPicker` y `CategoryInput`), desactivar, el profesional sin la pantalla (como Servicios, lo lleva a la Agenda) y productos en el seed local. e2e en `products.spec.ts` (foto con R2 simulado, como el logo) y la pantalla en `mobile-viewports.spec.ts`.
   - **1c, ordenar**: `PUT /products/order` (como `PUT /services/order`) y "Ordenar" en Productos. `ServiceOrder` hoy está atado a `Service` y a `/services/order`: se generaliza para los dos, y como eso toca la pantalla de servicios que ya se usa, va aparte y corre también `service-order.spec.ts`.
2. **Productos en una reserva**, en cinco partes. Las tres primeras van solo por la API (las pruebas e2e crean las reservas con productos llamándola), así que nada cambia para los clientes hasta la última. El orden importa: el cobro (2b) y lo que muestra la reserva (2c) tienen que estar desplegados antes de que la página pública deje elegir productos (2e).
   - **2a, backend de la reserva**: la tabla `BookingProduct` (migración), `products` en `POST /public/:slug/bookings` (activos y del negocio, cantidad de 1 a `MAX_PRODUCT_QUANTITY`, hasta `MAX_PRODUCT_LINES`, repetidos 400, solo productos 400, `unitPrice` guardado) y `products` en `GET /public/:slug` (los activos, en su orden, con `imageUrl`; la página todavía no los usa). El bloque y la disponibilidad no cambian: lo prueba un caso que reserva con productos y compara con la misma reserva sin ellos. Pruebas de integración.
   - **2b, cobro**: en un negocio que cobra, el total y el abono suman `unitPrice × quantity` de cada producto (`ChargesService.quote`; `depositFor` recibe la lista de montos y no cambia, también el de `lib/payments.ts`). Pruebas de integración y un caso en `payments-charge.spec.ts` que reserva con productos por la API y revisa el monto de la order. Va aparte porque es dinero: así el cambio se lee solo.
   - **2c, mostrar los productos de una reserva**: en la Agenda ("+ Filtro de aceite × 1", también al profesional en las suyas), en `/reserva/[token]` (con el total), en los correos de confirmación, reserva nueva, cancelación y servicio listo, y en lo que responde crear la reserva (para el comprobante de 2e). La push no cambia. e2e con reservas creadas por la API.
   - **2d, `ServicePicker` para servicios o productos (sin cambio visible)**, en dos partes. Hoy `ServicePicker` arma los servicios y, solo en una demo, los productos para ver, pero los productos van por un camino paralelo: `productGroups` aparte de `publicTree`, el parámetro `showcase` de `level`, un `CategoryButton` con un nodo armado a mano (su contador solo cuenta servicios elegidos) y el encabezado del panel (título y conteo) repetido. Para que 2e los haga elegibles sin duplicar más, primero se mueve y después se une, así cada diff se lee solo. Ninguna de las dos cambia lo que se ve: las dos corren `booking-flow.spec.ts`, `subcategories.spec.ts`, `service-order.spec.ts`, `demo.spec.ts` (los productos de la demo) y `mobile-viewports.spec.ts` (también en WebKit), en los tres estilos (Clásico, Vitrina y Portada).
     - **2d-1, separar en archivos (solo mover)**: las funciones puras del árbol (`publicTree`, `productGroups`, `serviceColumns`) a `lib/public-catalog.ts`, y la fila de botones de categorías (`ChipRow`, `CategoryButton`, `ROW`, `TOP_ROW`, `PANEL_ROW`, `markFade`, `showInRow` y `panelId`) a `components/CategoryChips.tsx`. `ServicePicker` queda con el estado, los niveles y las tarjetas. No cambia ninguna línea de lógica: el diff es un traslado (`git diff --color-moved`).
     - **2d-2, un solo árbol para servicios y productos**: `publicTree` arma un árbol cuyas hojas son servicios o productos (`{ kind: 'service' }` o `{ kind: 'product' }`), con las categorías de productos como principales después de las de servicios, como hoy (sin subcategorías y con la marca en su camino para no juntarse con una de servicios del mismo nombre). Un solo `level` y un solo encabezado de panel (el conteo dice servicios o productos según lo que trae); la tarjeta sale del tipo (`ServiceRow`, o `ProductRow` con la tarjeta de hoy, sin "+"), y `CategoryButton` cuenta los elegidos de los dos (los productos, siempre 0 hasta 2e). `serviceColumns` mide la lista más larga de cualquiera de los dos. Que los productos muestren sus subcategorías en la página (el panel ya deja ponerlas) queda para 2e, porque se ve.
   - **2e, página pública**, en tres partes. Mientras un negocio real no pueda cobrar, confirmar y mostrar bien lo que el cliente suma, no puede dejar elegir productos: las dos primeras partes se ven solo en una demo (`Business.demo`, como hoy los productos para ver, y su reserva de prueba no se guarda), y la tercera los abre a todos. Es una pantalla para clientes: va con el skill `frontend-design:frontend-design`, y cada parte se revisa en los tres estilos (Clásico, Vitrina y Portada) y desde 280 px, con `mobile-viewports.spec.ts` (también en WebKit).
     - **2e-1, elegir productos (solo en una demo)**: la tarjeta de producto con cantidad (− 1 +, botones de 40 px en el celular; un "+" mientras no se ha elegido, como el de un servicio) y tope en `MAX_PRODUCT_QUANTITY` y `MAX_PRODUCT_LINES` (hoy solo en el backend, `availability/booking-limits.ts`: se copian a `lib/booking-limits.ts` y se suman a `shared-rules.spec.ts`); las subcategorías de los productos (el mismo `publicTree` de los servicios, con "Otros"); lo elegido en la página (`productIds` con su cantidad, junto a `serviceIds`); el contador de `CategoryButton` y el resumen fijo de abajo con servicios y productos. Elegir solo productos no deja seguir: el resumen dice "Elige al menos un servicio para reservar" y los productos quedan elegidos. El aviso de las demos pasa a decir que se suman a la reserva. e2e en `demo.spec.ts`.
     - **2e-2, la reserva con productos (solo en una demo)**: el formulario con el resumen de servicios y productos, el abono con productos (`bookingAmounts` y `depositFor` de `lib/payments.ts`, iguales al backend desde 2b), `products` en `POST /public/:slug/bookings`, el comprobante con los productos (la respuesta de crear la reserva los trae desde 2c) y `/pago` con una fila de productos. Un negocio real todavía no puede elegirlos, así que para él no cambia nada. e2e: una demo no guarda la reserva (el backend responde 403 `DEMO_READ_ONLY`), así que en `demo.spec.ts` se simulan con `page.route` el abono del negocio y la respuesta de crear la reserva, y se revisa que la petición lleve `products` y que el comprobante los muestre; `/pago`, con una reserva con productos creada por la API (`payment-return.spec.ts`).
     - **2e-3, abrir los productos a todos**: la página muestra los productos activos de cualquier negocio (ya no solo en una demo); en Productos del panel, el aviso pasa a decir que los clientes pueden sumarlos a una reserva (`productsIntro` de `lib/vocabulary.ts`); privacidad y términos con su fecha (se empieza a guardar qué productos suma un cliente) y productos en el seed de `demo-catalogo`. e2e en `product-order.spec.ts` (reservar con productos en un negocio real y que solo productos no sigue) y con cobro en `payments-charge.spec.ts`.
3. **Pedidos**, en seis partes. Como en el PR 2, todo lo que un pedido necesita para atenderse (la lista del panel, los avisos y su página) se despliega antes de que un cliente pueda hacer uno: las cinco primeras partes no cambian nada para los clientes, y solo la última abre los pedidos en la página pública. Las e2e de 3c y 3d crean los pedidos llamando a la API pública de 3a-2.
   - **3a-1, el pedido en la base y en el panel**: las tablas `Order` y `OrderItem` y el enum `OrderStatus` (migración). `GET /orders?status=` y `PATCH /orders/:id/status`, con los cambios permitidos y 409 en los demás. Quién puede manejar los pedidos va como el permiso `orders` de `can` (`auth/membership.ts`), para dueños y recepción, con 403 al profesional y 404 con otro negocio.

     Borrar los datos de un cliente (`POST /customers/:id/erase`, `docs/claude/legal-y-datos.md`) tiene en cuenta sus pedidos: con uno `NEW` o `READY` responde 409, como con una reserva por venir; borra las notas de sus pedidos y los conserva. Pruebas:
     - `business-deletion.int-spec.ts`, con las tablas nuevas;
     - las rutas en `api-isolation.spec.ts` (casos `other`, `staff` y `reception`);
     - lo que el profesional no puede, en `staff-permissions.int-spec.ts`, y lo que recepción sí, en `reception-permissions.int-spec.ts`;
     - pruebas de integración, con los pedidos creados directo con Prisma.

     Todavía no hay cómo crear un pedido, así que en producción no existe ninguno: cuando 3a-2 abra la ruta, borrar un cliente o un negocio ya sabe qué hacer con sus pedidos.
   - **3a-2, crear, ver y cancelar un pedido**: `POST /public/:slug/orders`:
     - los productos con las mismas reglas que en una reserva: activos y del negocio (si no, 404), repetidos 400, de 1 a `MAX_PRODUCT_QUANTITY` cada uno, hasta `MAX_PRODUCT_LINES` y al menos uno, con `unitPrice` guardado. Esas reglas salen de la creación de reservas a una función que usan las dos;
     - el `Customer` por correo dentro del negocio, como al reservar;
     - el mismo límite por IP que reservar, `acceptsBookings`, y 403 `DEMO_READ_ONLY` en una demo.

     `GET /public/orders/:token` y `POST /public/orders/:token/cancel` (mientras esté `NEW`; en la 3a-2 era también `READY`, y la 3d lo dejó solo en `NEW`). Va aparte porque toca la creación de reservas, que ya se usa (como la 1c): corren también las pruebas de reservas con productos. Sin correos todavía (3b). La ruta ya se puede llamar, pero ninguna pantalla la usa hasta 3e.
   - **3b, avisos**:
     - el pedido nuevo, por correo y push a quienes manejan los pedidos (`rolesWith('orders')`: dueños y recepción) con `newBookingsScope = ALL` (nunca a un profesional), con la push abriendo `/dashboard/orders`;
     - el correo al cliente al pedir: qué pidió, el total, la dirección y el horario del local, y el enlace a `/pedido/[token]`;
     - "Listo para retirar" y la cancelación por el negocio, al cliente;
     - la cancelación por el cliente, a quienes manejan los pedidos.

     Cada aviso sale una sola vez: lo envía solo quien cambia el estado (`updateMany` condicional, como el servicio listo). Los correos van sin `await` y por `NotificationsService.send`, y a Sentry no le llegan datos personales. Va aparte porque es lo que le llega a la gente: así el cambio se lee solo. Pruebas de integración: cada aviso una vez, quién lo recibe y quién no.
   - **3c, panel de pedidos**:
     - `/dashboard/orders`, con tarjetas como las de la Agenda: cliente, contacto, productos, total, notas y cuánto lleva esperando, con "Listo para retirar", "Retirado" y "Cancelar" (con diálogo, como cancelar una reserva) y "Volver a recibido" en uno listo;
     - la franja "3 pedidos por retirar" arriba de la Agenda, solo para quien puede manejar los pedidos;
     - recepción ve "Pedidos" en su menú (`can(me, 'orders')`), y el profesional que entra a esa dirección vuelve a la Agenda;
     - `GET /business/export/orders.csv` (solo dueños, como el resto de la descarga) y su enlace en "Descargar mis datos", que ya promete los datos de los clientes.

     e2e en `orders.spec.ts` y la pantalla en `mobile-viewports.spec.ts`.
   - **3d, `/pedido/[token]`**: el estado (Recibido, Listo para retirar, Retirado o Cancelado), los productos, el total, la dirección (`mapsUrl`), el teléfono (`PhoneLink`) y "Cancelar pedido" (solo uno recibido: listo para retirar, dice que se hable con el negocio, y el backend responde 409). `pedido`, `pedidos` y `productos` se suman a `RESERVED_SLUGS`. Hasta 3e solo se llega con el enlace de un pedido creado por la API. Es una pantalla para clientes: va con el skill `frontend-design:frontend-design`. e2e en `orders.spec.ts` y la pantalla en `mobile-viewports.spec.ts` (también en WebKit).
   - **3e, pedir solo productos en la página pública**:
     - con solo productos, la barra de abajo deja de decir `productsNeedService` y sigue sin profesional ni hora;
     - el formulario (nombre, correo, teléfono y notas, opcionales los dos últimos) con "Hacer pedido". Se paga en el local aunque el negocio cobre las reservas: el cobro de pedidos es el PR 4;
     - el comprobante "Pedido recibido", sin hora, con los productos y "Te avisaremos cuando esté listo para retirar";
     - `productsPublicNote`, `productsInBooking` y el aviso de Productos del panel dicen que también se piden solos;
     - privacidad y términos con su fecha, porque se empiezan a guardar los pedidos.

     En una demo el pedido se prueba entero y no se guarda (403), como una reserva. Va con el skill, en los tres estilos y desde 280 px. e2e en `product-order.spec.ts` (un pedido de solo productos que después se ve en el panel) y las pantallas en `mobile-viewports.spec.ts`.
4. **Cobro de pedidos** con Mercado Pago, en ocho partes (4a-1 a 4e, todas hechas; la 4e la mergea el dueño): `docs/plan-cobro-pedidos.md`.

Cada PR se puede desplegar solo: el panel manda campos nuevos solo si hacen falta, para que un backend anterior no los rechace durante el despliegue.

## Preguntas abiertas

- Si al mecánico le sirve "Listo para retirar" también para avisar que el repuesto llegó, o necesita un estado intermedio ("Encargado").
- Si el dueño debe poder agregar productos a una reserva desde la Agenda (lo que el cliente compra al llegar). No entra ahora.
- Recordatorio al cliente de un pedido `READY` sin retirar después de unos días. Podría ir con los recordatorios de reservas que están en pendientes.
