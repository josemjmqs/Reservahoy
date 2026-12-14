# Reservas fijas semanales

Un grupo que juega todos los martes a las 21:00 en la Cancha 2, o una clienta que se tiñe cada jueves a las 10:00. Hoy el negocio anota cada semana una reserva desde el panel (`docs/plan-reservas-panel.md`) o, mientras no lo hace, tapa esa hora con un bloqueo. Lo primero obliga a acordarse; lo segundo deja la hora sin cliente en la Agenda y no avisa si el grupo no viene. Es la tercera de "Fuera del rubro" en `docs/tipos-de-negocio.md` y se apoya en lo que ya hace "Nueva reserva".

## Qué se hace

- En "Nueva reserva" (`NewBookingSheet`), bajo la hora: "Repetir cada semana" y, al marcarlo, "Hasta": "Sin fecha de término" o un día. Al guardar, el resumen dice qué fechas se anotaron y cuáles no ("Se anotaron 8 martes. El 23 de diciembre no: la cancha está bloqueada").
- Cada fecha es una reserva como cualquier otra: ocupa su hora en la página pública y en la grilla, se completa, se marca "No se presentó" o se cancela por separado. En su tarjeta dice "Fija: todos los martes a las 21:00" y suma "Terminar la reserva fija".
- "Terminar la reserva fija" cancela esa fecha y las que siguen, y deja de anotar nuevas. Las pasadas quedan como están.
- Una lista "Reservas fijas" en la Agenda (una hoja, sin ruta nueva) para ver las vigentes: cliente, agenda, día y hora, hasta cuándo, y terminarlas desde ahí.

## Decisiones

- **Se guardan las reservas de cada fecha, no solo la regla.** Una tabla `BookingSeries` guarda la regla y cada fecha es un `Booking` con `seriesId`. Así la disponibilidad, `booking_no_overlap`, la Agenda, la grilla, los avisos, la planilla y los cobros siguen igual: no hay que enseñarle a cada uno a calcular fechas que no existen. Calcularlas al vuelo obligaría a sumar la regla en cada búsqueda de horas y dejaría las fijas fuera de la garantía de la base contra dobles reservas.
- **Por adelantado, 8 semanas** (`SERIES_HORIZON_WEEKS`). La página pública ofrece 14 días y "Nueva reserva" también (`STRIP_DAYS`), así que cada fecha queda anotada mucho antes de que otro pueda tomar esa hora. Una serie sin término se va alargando sola (ver "Alargar").
- **La hora es la del reloj del negocio.** La regla guarda el primer día (`startDate`, fecha local) y la hora (`time`, `"21:00"`); cada fecha es el primer día más N semanas a esa hora en `America/Santiago`, con luxon. Con el cambio de horario las 21:00 siguen siendo las 21:00. Una hora pasada la medianoche (00:30, `docs/plan-medianoche.md`) funciona igual porque se suma desde el inicio, no desde el día de la jornada; la noche en que esa hora no existe (el adelanto de septiembre) la fecha queda fuera de las horas libres y se salta como cualquier otra.
- **Cada fecha pasa por la misma regla que la primera** (`isFree` de `BookingsService`: horario, almuerzo, madrugada, bloqueos, reservas y el paso del servicio). La primera debe estar libre o responde 409, como hoy. Una fecha siguiente que no está libre **se salta** sin echar abajo la serie, y la respuesta dice cuáles y por qué (cerrado ese día, bloqueado, ocupado, la agenda ya no hace el servicio o no atiende). El negocio la arregla a mano si quiere (otra hora, otra cancha) con "Nueva reserva".
- **Feriados**: no hay tabla de feriados; se cierran con un bloqueo de día completo, como hoy. Un bloqueo nuevo no cancela las reservas que ya hay (avisa cuántas, `time-blocks.service.ts`), y con las fijas es igual: el dueño cancela esa fecha. Las fechas que se anoten después de creado el bloqueo lo respetan y se saltan.
- **Sin cobro**, como toda reserva del panel: el negocio cobra como acordó (cada vez, por mes). Cada fecha guarda el precio del servicio al anotarla (`BookingItem.price`); con el precio por franja, el de su franja.
- **Quién**: el mismo de "Nueva reserva": el dueño y recepción para cualquiera que atiende; el profesional para sí. Terminar una serie, quien puede cancelar sus reservas (`scopeMemberId`; de otro profesional, 404). La demo la bloquea el guard.
- **Sin editar la serie** en esta versión. Cambiar la hora o la cancha es terminarla y crear otra; mover una sola fecha es cancelarla y anotar otra reserva.
- **Correos**:
  - Al cliente con correo, uno solo al crearla ("Tu reserva fija: todos los martes a las 21:00, desde el 16 de diciembre") con el enlace de la primera fecha, no uno por fecha. Las fechas que se agregan después no le escriben.
  - Con su enlace el cliente cancela solo esa fecha (la página dice que es parte de una reserva fija y que para dejarla hable con el negocio). Terminar la serie no queda en sus manos: es un acuerdo con el negocio.
  - Al terminarla desde el panel, un solo correo con la fecha desde la que se cancela, no uno por reserva (`notifyCancelled` se salta para las de la serie). Solo quien la termina avisa (`updateMany` condicional sobre `endedAt`).
  - Al equipo, un aviso de serie nueva (`notifyStaff`, menos a quien la anotó), no uno por fecha. Al alargarla, nada.
  - A los dueños, al alargar, un correo si alguna fecha se saltó ("La reserva fija de Grupo Martes no se anotó el 6 de enero: Cancha 2 está bloqueada"), para que no se enteren el mismo día.
- **Alargar**: dentro del backend, al arrancar y cada hora, `BookingSeriesService.extendAll()` anota en las series vigentes las fechas que faltan hasta 8 semanas. Toma un `pg_try_advisory_lock` (en un deploy de Render conviven dos instancias un rato) y cada fecha se anota una sola vez por `@@unique([seriesId, startsAt])` y por `generatedUntil`, que avanza aunque la fecha se salte (no se reintenta cada hora). Así no hace falta otro servicio ni darle a GitHub Actions la clave de Resend; UptimeRobot ya mantiene despierto al backend y, si se durmiera, quedan semanas de margen. Desactivado en las pruebas (se llama directo).
- **Si la agenda deja de atender o se desactiva**, las fechas ya anotadas quedan (como cualquier reserva) y las nuevas se saltan y se avisan. Si vuelve a atender, la serie sigue sola.
- **Borrar los datos de un cliente** con una serie vigente responde 409 ("Tiene una reserva fija: termínala antes"), como con sus reservas por venir. Si no, la serie seguiría anotando a nombre de "Cliente borrado".

## Modelo

```prisma
model BookingSeries {
  id             String    @id @default(cuid())
  startDate      String    // primera fecha, local (YYYY-MM-DD)
  time           String    // hora local de inicio, "21:00"
  endDate        String?   // última fecha posible, local; null: sin término
  generatedUntil String    // última fecha (local) ya revisada al anotar
  endedAt        DateTime? // terminada desde el panel
  notes          String?
  createdAt      DateTime  @default(now())
  businessId     String
  memberId       String
  customerId     String
  business       Business  @relation(...)
  member         Member    @relation(...)
  customer       Customer  @relation(...)
  items          BookingSeriesItem[]  // servicios en orden, como BookingItem sin precio
  bookings       Booking[]

  @@index([businessId])
}
```

`Booking.seriesId String?` con `@@unique([seriesId, startsAt])`. La duración no se guarda: sale de los servicios al anotar cada fecha (`blockFor`), igual que en una reserva.

## PR

Cada uno se despliega solo y deja todo funcionando.

1. **Tabla y creación** (backend): migración (`BookingSeries`, `BookingSeriesItem`, `Booking.seriesId`), `POST /agenda/series` (`BookingSeriesService.create`, en `bookings/`): mismo DTO que `POST /agenda/bookings` más `until` opcional (fecha local, a lo más un año), crea el cliente como `createFromPanel` (sacar esa parte a una función común) y anota las fechas hasta 8 semanas en una transacción, cada una con su `isFree`; responde la serie, las fechas anotadas y las saltadas con su motivo. Correo al cliente y aviso al equipo de serie nueva. El borrado del negocio se la lleva y el de un cliente responde 409 con una serie vigente. Pruebas: `booking-series.int-spec.ts` (fechas saltadas por bloqueo, día cerrado y ocupado; la primera ocupada, 409; el cambio de horario de abril y el de septiembre con una hora pasada la medianoche; `until`), `staff-permissions.int-spec.ts`, `reception-permissions.int-spec.ts`, `api-isolation.spec.ts` (`PANEL_ROUTES`), `business-deletion.int-spec.ts` y `customers.service.int-spec.ts`.
2. **Alargar y terminar** (backend): `extendAll` cada hora con el candado, el correo a los dueños con las fechas saltadas, `POST /agenda/series/:id/end` con `from` (cancela las activas desde esa fecha, sin correo por cada una y con uno solo al cliente) y `GET /agenda/series` (las vigentes, según el alcance de quien pregunta). `/agenda` (lista y grilla) trae `series: { weekday, time } | null` en cada reserva. La página de la reserva (`/reserva/[token]`) dice que es fija. Pruebas: `booking-series.int-spec.ts` (alargar dos veces no duplica, dos al mismo tiempo, una fecha saltada se avisa una vez, terminar dos veces avisa una vez, terminada no se alarga), `manage.service.int-spec.ts` y las rutas en `api-isolation.spec.ts`.
3. **Panel**: "Repetir cada semana" y "Hasta" en `NewBookingSheet` (también desde la grilla), el resumen de lo saltado, "Fija: …" y "Terminar la reserva fija" en la tarjeta (pregunta antes, con cuántas fechas cancela), y la hoja "Reservas fijas". Los textos en `lib/vocabulary.ts` ("Reserva fija" / "Arriendo fijo"). E2e: `booking-series.spec.ts` (crear con una fecha bloqueada, la tarjeta, terminar desde una fecha, el profesional para sí, recepción para otro), `courts-vocabulary.spec.ts` y `mobile-viewports.spec.ts` (la hoja a 280 px).
4. **Seed y demos**: una o dos series en `demo-peluqueria` y en `ejemplo-canchas` (el seed llama a `extendAll`), y en la demo de producción si su script lo permite.

## Para después

- Cada dos semanas o un día del mes (la regla quedaría con `intervalWeeks`).
- Editar la serie (otra hora, otra cancha, otro servicio) desde una fecha en adelante.
- Recordatorio al cliente el día antes, cuando existan los recordatorios (`docs/claude/pendientes.md`).
- Cobrar la serie por adelantado o por mes con Mercado Pago.
- Que el cliente pida una reserva fija desde la página pública.

## Por decidir

- Si 8 semanas es el plazo justo o conviene más (un mes de canchas se arrienda de una vez) o menos (menos reservas que cancelar si el grupo se disuelve sin avisar).
- Si "Sin fecha de término" es el valor por defecto o conviene pedir siempre un "Hasta" (por ejemplo, fin de mes o fin de temporada).
- Si `/privacidad` y `/terminos` deben mencionar las reservas fijas (no se guarda ningún dato nuevo del cliente; es la misma pregunta que quedó abierta en `docs/plan-reservas-panel.md`).
