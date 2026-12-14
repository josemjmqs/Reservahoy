# Crear reservas desde el panel

Hoy una reserva solo se crea desde la página pública (`POST /public/:slug/bookings`). Un negocio que recibe reservas por WhatsApp, por teléfono o en el mostrador tiene que llevarlas aparte, o reservar él mismo en su página con los datos del cliente (y un correo que muchas veces no tiene), y arriesga dobles reservas: la página pública no sabe de las que tomó por fuera. Es lo primero que necesita un negocio de canchas para dejar su cuaderno o su planilla ("Fuera del rubro" en `docs/tipos-de-negocio.md`), y es la base de las reservas fijas semanales.

## Qué se hace

- En la Agenda, "Nueva reserva": en la lista, un botón; en la grilla, tocar un espacio libre de una cancha o profesional la abre con esa agenda y esa hora.
- El formulario: los servicios (uno o más, como en la página pública), a quién (solo quien ve la agenda de todos; el profesional reserva para sí), el día, la hora (las horas libres, las mismas que ve el cliente en la página pública), el cliente (nombre; teléfono y correo opcionales) y las notas.
- La reserva queda confirmada. Con correo, el cliente recibe la confirmación con su enlace para cancelar, como si hubiera reservado él; sin correo, no se le escribe.

## Decisiones

- **El correo del cliente pasa a ser opcional** (`Customer.email` puede ser `null`). Quien reserva por teléfono muchas veces no lo da, y pedírselo o inventar uno no sirve. El índice `@@unique([businessId, email])` se mantiene (PostgreSQL acepta varios `null`). Un cliente con correo se busca por él, como hoy (y se actualizan su nombre y teléfono, como en la página pública); uno sin correo es un cliente nuevo cada vez. Todo lo que le escribe al cliente se salta si no hay correo, como con un cliente borrado (`@invalid`).
- **Las mismas horas que la página pública**: la hora debe ser una de las libres de esa agenda (horario, almuerzo, madrugada, bloqueos y reservas, con el mismo paso: `blockFor`). Nada de reservar fuera del horario o encima de un bloqueo por ahora: si hace falta, se cambia el horario o se quita el bloqueo. `booking_no_overlap` sigue siendo la garantía final (409).
- **Quién**: el dueño y recepción (`wholeAgenda`) para cualquiera que atiende; el profesional solo para sí (`scopeMemberId`; otra agenda, 404). La demo la bloquea el guard como todo lo que no es GET.
- **Sin cobro**: aunque el negocio cobre al reservar, una reserva del panel queda confirmada y sin pago: el negocio cobra como acordó con el cliente. Los precios se guardan igual (`BookingItem.price`).
- **Sin los límites de la página pública**: ni el máximo de 3 por hora por correo ni el límite por IP de reservar; tampoco pide que el negocio reciba reservas online (`acceptsBookings`), que es para su página.
- **Avisos al equipo**: los de siempre (`notifyStaff`, correo y push según `newBookingsScope`), menos a quien la creó, que ya lo sabe.

## PR

Cada uno se despliega solo y deja todo funcionando.

1. **Cliente sin correo** (hecho; backend y panel, sin cambio visible): `Customer.email` opcional (migración). Los correos al cliente se saltan sin correo (`NotificationsService.send`); el aviso de reserva nueva al equipo, el de pago sin reserva y la planilla de clientes y reservas lo muestran sin correo; la Agenda muestra la tarjeta solo con el teléfono y, como con un cliente borrado, cancelar no pide motivo y "Completada" la marca directo (no hay a quién escribirle). Nadie crea todavía clientes así: es para que el PR 3 no tenga que tocar todo esto. Pruebas: `notifications.service.spec.ts`, `shared-rules.spec.ts` (`isErasedEmail` con `null`), `agenda.service.int-spec.ts`, `customers.service.int-spec.ts` (se borra igual), `business-export.service.int-spec.ts` y la e2e `customer-without-email.spec.ts` (la tarjeta con el teléfono, cancelar sin motivo y "Completada" directo; quita el correo en la base con `removeCustomerEmail`).
2. **Backend de la reserva** (hecho): `POST /agenda/bookings` (`PanelBookingsController` en `bookings/`, con `BookingsService.createFromPanel`: la crea el mismo servicio que la de la página pública y comparten la búsqueda de la hora, `isFree`), con las decisiones de arriba. Recibe `serviceIds`, `memberId` (el dueño y recepción lo deben mandar, 400; el profesional puede omitirlo), `startsAt`, `name` y, opcionales, `email`, `phone` y `notes` (`CreatePanelBookingDto`; vacíos cuentan como no enviados). Un miembro de otro negocio responde 404, uno que no atiende o no hace todos los servicios 409 y una hora que no está libre 409. `notifyStaff` recibe a quién saltarse. Pruebas: `panel-bookings.int-spec.ts`, los casos de cada rol en `staff-permissions.int-spec.ts` y `reception-permissions.int-spec.ts` y la ruta en `api-isolation.spec.ts` (recepción llega hasta la hora, que ya pasó: 409, así no suma una reserva a la demo).
3. **Panel**, en tres partes (cada una se despliega sola):
   - **3a. Buscar un cliente por teléfono** (va primero: antes de que el panel cree clientes sin correo, Ajustes debe poder encontrarlos para borrarlos, como prometen `/privacidad` y `/terminos`). `GET /customers/lookup` acepta `email` o `phone` (uno de los dos, 400 si ninguno); por teléfono puede haber varios clientes (sin correo, cada reserva es un cliente nuevo), así que responde una lista y "Datos de un cliente" (`CustomerDataSettings`) los muestra para elegir cuál borrar. El teléfono se guarda como lo escribieron (`+56 9 1234 5678`, `912345678`), así que se compara por sus dígitos y con o sin el 56 de Chile (en SQL, con `regexp_replace`), y se pide un mínimo de dígitos para no listar a medio negocio. Pruebas: `customers.service.int-spec.ts` (por correo, por teléfono con varios y escrito de otra forma, otro negocio no aparece, borrado no aparece) y la e2e de Ajustes.
   - **3b. "Nueva reserva" desde la lista**: un botón en la Agenda abre el formulario en una hoja (`NewBookingSheet`; `BookingSheet` ya es la tarjeta de una reserva abierta desde la grilla): los servicios, a quién (solo quien ve la agenda de todos), el día, las horas libres (las de la página pública, `GET /public/:slug/availability`, que no pide `acceptsBookings`), el cliente y las notas; manda `POST /agenda/bookings` y recarga la Agenda. Un 409 (la hora se tomó entretanto) muestra el error y vuelve a pedir las horas. Los textos del rubro en `lib/vocabulary.ts` ("Nuevo arriendo" en canchas). e2e nueva `panel-booking.spec.ts` (crear con y sin correo, el profesional para sí, recepción para otro) y el formulario en `mobile-viewports.spec.ts`.
   - **3c. Desde la grilla**: tocar un espacio libre de una columna abre el mismo formulario con esa agenda, ese día y esa hora (si la hora no está entre las libres para los servicios elegidos, queda sin hora). Pruebas: `panel-booking.spec.ts` suma la grilla en un negocio de canchas propio, y `mobile-viewports.spec.ts` el toque en celular.

## Para después

- Sugerir un cliente que ya existe al escribir su nombre o teléfono (los grupos de las canchas reservan siempre igual).
- Reservas fijas semanales, sobre esta misma ruta.
- Reservar fuera del horario o encima de un bloqueo, con un aviso.

## Por decidir

- Si `/privacidad` y `/terminos` deben decir que el negocio puede anotar reservas a nombre de sus clientes (hoy hablan de los datos que el cliente deja al reservar). El negocio ya es el responsable de esos datos.
