# Tipos de negocio: citas y pedidos

Documento de diseño, todavía sin implementar. Describe cómo hacer que Reservahoy funcione distinto según el rubro (barbería, mecánico, canchas, comida) sin romper lo que ya existe.

## Resumen

- Cada negocio tiene una **forma de reservar** (`Business.mode`), fija desde el registro: `APPOINTMENTS` (citas, lo de hoy) u `ORDERS` (pedidos para retirar, la comida).
- Dentro de cada forma, el **rubro** (`Business.kind`) solo elige textos y valores por defecto de ajustes que el dueño puede cambiar después.
- Las **canchas** (futbolito, pádel, tenis) son citas: lo que se reserva es una cancha en vez de una persona. Siguen siendo `Member` (sin tabla nueva), pero las personas quedan no reservables y las canchas son miembros reservables sin cuenta (sección 2).
- Los pedidos usan **tablas propias** (`Product`, `Order`, `OrderItem`); no se fuerzan dentro de `Booking`.

## 1. Rubro: textos y ajustes por defecto

Los negocios de citas se parecen entre sí: barbería, peluquería, estética, dentista, mecánico, canchas. Lo que cambia es el vocabulario y qué ajustes conviene tener encendidos.

Se hace en dos pasos: primero la infraestructura para personalizar por rubro, que termina **sin ningún cambio visible** salvo la pregunta del rubro al registrarse (abajo, "Primer paso"); después se decide qué cambia en cada rubro, de a uno, agregando su fila.

### Regla

Un rubro cambia los textos y también puede cambiar el funcionamiento (decisión del dueño de Reservahoy, 12 de diciembre de 2026). Lo que nunca hace el código es preguntar `kind === 'COURTS'` en distintas pantallas: pregunta por una función o un ajuste concreto, como `isOwner` en vez de comparar con `'STAFF'`. Hay tres tablas por rubro, y agregar un rubro nuevo es agregar sus filas, no buscar condiciones repartidas por el código:

- **Textos** (`lib/vocabulary.ts` y `notifications/vocabulary.ts`, "Textos de cada rubro").
- **Ajustes por defecto** (`kindDefaults`, "Ajustes por defecto"): valores iniciales que el dueño cambia después, puestos solo al registrarse.
- **Funciones** (`kindFeatures`, "Funciones de cada rubro"): lo que cambia en el funcionamiento mientras el negocio sea de ese rubro, sin un ajuste que el dueño cambie. Si más adelante una función tiene que poder cambiarse negocio por negocio, pasa a ser un ajuste con su valor por defecto del rubro.

### Funciones de cada rubro

`kindFeatures(kind)` en `backend/src/business/kind-features.ts`, con su copia en `frontend/src/lib/business-kind.ts` (iguales: `shared-rules.spec.ts`). Hoy solo las tiene Canchas:

- `completedEmail: false`: al terminar el arriendo el cliente ya se fue, así que no se le escribe. "Jugada" marca la reserva directo (`PATCH /agenda/:id/status`), sin el diálogo de las fotos (`CompleteBookingDialog`), y el backend tampoco manda el correo (`AgendaService.markCompleted`; `POST /agenda/:id/complete` responde `notified: false`).
- `inviteBookable: false`: una cancha no entra al panel. En Equipo ("Canchas") no tiene "Invitar" ni "Sin cuenta", y el backend responde 400 si se la invita (`InvitationsService.create`). Las personas con acceso (las que no atienden) sí se invitan.
- `totalDuration: false`: el arriendo dura lo que se juega, así que tiene una sola duración, "Duración (min)", que bloquea la cancha. En Arriendos no aparecen la duración total ni su rango, y al editar uno se quita la que haya quedado de otro rubro; el backend responde 400 si se pone (`ServicesService`, quitarla con `null` sí se puede), y `GET /public/:slug` la manda en `null` (`AvailabilityService.getBusiness`), así la página pública muestra solo la duración.
- `copyHoursToNew: true` (de los que parten en `false` y en canchas van en `true`): una cancha nueva (`POST /members`, que atiende) parte con el horario del primero que atiende, activo y con horario, en el orden de Equipo (`MembersService.defaultHours`), así queda lista para arrendarse sin pasar por Horario; después se cambia ahí. En los demás rubros alguien nuevo parte sin horario (cerrado), y quien no atiende nunca lo trae.
- `memberPhotos: true`: cada cancha puede tener una foto (`Member.imageKey`, `POST/DELETE /members/:id/image`), que se sube al editarla en Canchas y en la página pública convierte la elección de cancha en tarjetas con foto (`MemberPicker`). En los demás rubros no, porque sería la foto de una persona; tampoco a una persona con acceso de un negocio de canchas (400).
- `cardSelects: true` (solo del frontend; el backend la tiene para que las dos tablas sean iguales): en la página pública, tocar cualquier parte de la tarjeta del arriendo lo elige o lo quita, no solo el "+" (`ServicePicker`). El arriendo se elige de un toque: no hay detalle que abrir, así que la descripción se lee entera en la tarjeta (el arriendo no lleva foto: `servicePhotos`). Con el máximo por reserva elegido, tocar la tarjeta muestra el aviso, como el "+".
- `servicePhotos: false`: el arriendo no lleva foto; la foto es la de la cancha (`memberPhotos`), que es la que ayuda a elegir. En Arriendos el formulario (nuevo y editar) no ofrece "Foto" y la lista va sin la columna de la miniatura; `POST /services/:id/image` responde 400 (`ServicesService.setImage`, después del 404 de otro negocio) y `GET /public/:slug` manda `imageUrl: null` en cada arriendo, aunque haya quedado una de otro rubro (`AvailabilityService.getBusiness`). Quitarla (`DELETE`) se puede siempre.
- `switchBookable: false`: nadie pasa de cancha a persona con acceso ni al revés. Equipo no ofrece la casilla al editar y `PATCH /members` con un `bookable` distinto del que tiene responde 400 (`MembersService.update`); mandar el mismo se acepta. Quien se pasa a canchas desde otro rubro conserva quién atiende como estaba.

### Primer paso: personalizar por rubro, sin cambiar nada

**Rubros iniciales.** Se pregunta desde ya, aunque todavía no cambie nada: así se sabe a qué se dedica cada negocio que se registra y no hay que preguntarles después.

| `BusinessKind` | Se muestra |
|---|---|
| `HAIR` | Barbería y peluquería |
| `BEAUTY` | Estética |
| `DENTAL` | Dentista |
| `MECHANIC` | Mecánico |
| `COURTS` | Canchas |
| `OTHER` | Otro |

`FOOD` se suma con los pedidos (sección 3), no antes. Los negocios que ya existen quedan en `OTHER` con la migración y el dueño de Reservahoy les pone el suyo a mano en la base; no se les avisa. Un negocio que elija Canchas antes del paso de canchas (sección 2) funciona como hoy; cuando ese paso llegue, se revisan a mano.

**Textos como frases enteras.** En español no sirve cambiar una palabra por otra: cambian el género y el número ("Ningún profesional" → "Ninguna cancha", "el profesional" → "la cancha"). Por eso:

- `frontend/src/lib/vocabulary.ts`: un tipo `Vocabulary` con una clave por frase que depende del rubro (por ejemplo `memberSection: "Profesional"`, `noMemberForServices: "Ningún profesional hace todos estos servicios…"`). `DEFAULT_VOCABULARY` son los textos de hoy; cada rubro guarda solo lo que cambia (`Partial<Vocabulary>`) y `vocabularyFor(kind)` lo mezcla sobre el por defecto. En el primer paso todos los rubros quedan vacíos.
- El panel lo lee con `useVocabulary()` (a partir de `useMe()`); la página pública, del `kind` que trae `GET /public/:slug`.
- Solo pasan al vocabulario los textos que dependen del rubro: "Guardar", "Cancelar" y las páginas legales (`/privacidad`, `/terminos`) quedan como están.
- Los correos y los avisos push tienen su propia copia en el backend (`notifications/vocabulary.ts`), con sus propias frases: no se comparan con las del frontend. Lo que sí compara `shared-rules.spec.ts` es que la lista de rubros sea la misma en el frontend, en el backend y en el enum de Prisma.

**Ajustes por defecto.** `kindDefaults(kind)` en el backend da los valores iniciales de los ajustes de un rubro. Se aplican al registrarse; al cambiar de rubro nunca se pisa lo que el dueño ya eligió. Llegó con el primero, que el dueño atienda (`ownerBookable`, en `business/kind-defaults.ts`): en canchas no.

**Estado**: hecho el primer paso completo (PR 1 a 5) y los textos de Canchas ("Textos de cada rubro"). En curso el paso de canchas (sección 2, "PR del paso de canchas"); los textos de los demás rubros se deciden después.

**PR**, en orden. Los PR 1 a 4 no cambian nada visible: las e2e que ya existen siguen en verde con los mismos textos, y eso prueba que no se rompió nada. La mezcla del vocabulario se prueba con una unitaria; la e2e de "otro rubro muestra otros textos" llega con el primer rubro que tenga diferencias.

1. **Backend** (hecho): la migración (`BusinessKind`, `Business.kind` con `OTHER` por defecto), `kind` en `/auth/me` (`membership.business.kind`), en `GET /public/:slug`, en `GET /business` y en `PATCH /business` (solo el dueño), y `kind` opcional en el registro (sin él, `OTHER`: un frontend anterior sigue funcionando mientras se despliega). La lista de rubros con sus nombres en `frontend/src/lib/business-kind.ts` (`BUSINESS_KINDS`), que `shared-rules.spec.ts` compara con el enum. Pruebas unitarias de los DTO, de integración y el caso en `api-isolation.spec.ts`.
2. **Inventario y vocabulario del panel** (hecho): `lib/vocabulary.ts` (`Vocabulary`, `DEFAULT_VOCABULARY`, `vocabularyFor`, `countLabel`) y `useVocabulary()` en `lib/me.tsx`. Entraron las frases que nombran a quien atiende, al equipo, los servicios o "Completada": la navegación (Servicios y Equipo, `DashboardShell.tsx`, que lo arma con `vocabularyFor` porque está fuera de `MeProvider`), Equipo, Horario (título e introducción del dueño), la Agenda (el estado y el botón "Completada", el filtro de profesionales), Servicios (título, botones, ejemplos y ayudas del formulario, la foto, `CatalogSwitch`) y Ajustes (las opciones del correo de reservas nuevas y los avisos push). Quedaron fuera: Bloqueos y la invitación (no nombran esos conceptos), la franja de la demo (su rubro es fijo), los textos del aviso de servicio listo (pasaron en el PR 4), los de Mercado Pago y las páginas legales, y lo que ve el profesional sobre sí mismo ("Mi horario"). `serviceNoun` va en masculino por ahora, porque `CatalogOrder` escribe "los servicios". La mezcla se prueba en `backend/src/vocabulary.spec.ts` (el frontend no tiene pruebas unitarias).
3. **Página pública** (hecho): `vocabularyFor(kind)` con el rubro que trae la API: `GET /public/:slug` para `/[slug]` y `GET /public/bookings/:token` (y `POST .../payment`), que ahora trae `business.kind`, para `/reserva/[token]` y `/pago`. Entraron "Hoy atiende de … a …" y "Hoy no atiende" (en los dos encabezados, clásico y Vitrina), "N servicios seguidos", la nota de "un mismo profesional", el aviso de que ningún profesional hace todos los servicios elegidos, el título "Profesional", la fila "Servicio(s)" del comprobante (en la confirmación y en `/pago`), "Sin servicios disponibles." (`ServicePicker`, con `emptyText`), la nota de los servicios sin precio y el estado "Completada" de `/reserva/[token]`. Quedaron fuera la descripción para buscadores ("Reserva tu hora en …", sirve para todos) y "Elige la hora en que llegarás al local".
4. **Correos: servicio listo** (hecho). Al revisar los correos y avisos push, casi todos usan el nombre del servicio y no palabras del rubro; la invitación dice "unirte al equipo", pero va a personas en cualquier rubro. El único texto que depende del rubro es el aviso de servicio listo, así que el PR 4 quedó solo con él: el correo (asunto y "… terminó tu … Ya puedes pasar a buscarlo.") en `backend/src/notifications/vocabulary.ts` (`EmailVocabulary`, `emailVocabularyFor`, `fill`; `CompletedEmailData.businessKind`, que pone `AgendaService`) y en el panel el título y el texto del diálogo (`CompleteBookingDialog`) y el aviso de la Agenda (plantillas con `{customer}` y `{email}`: `fill` y `templateParts` de `lib/vocabulary.ts`). No decide si el aviso vuelve a ser un ajuste (`notifyCompleted`).
5. **Elegir el rubro** (hecho): obligatorio en el formulario de registro ("¿A qué se dedica tu negocio?", un `Select` de `ui.tsx` con `BUSINESS_KINDS`; la API lo sigue aceptando sin él) y cambiable en Ajustes, "Rubro" en los datos del negocio (el panel lo manda solo si cambió, como `publicStyle`; al guardar, el panel recarga `/auth/me` y con él los textos). El seed y la demo con su rubro: `demo-peluqueria` y la demo de producción `HAIR` (`demo-business.mts`), `demo-catalogo` `BEAUTY`. E2e en `registration.spec.ts` y `business-info.spec.ts`.

### Textos de cada rubro

Se deciden de a un rubro. Ejemplos de lo que podría cambiar:

| Concepto | Barbería y peluquería | Dentista | Mecánico | Canchas | Otro |
|---|---|---|---|---|---|
| Profesional | Barbero | Dentista | Mecánico | Cancha | Profesional |
| Equipo (pestaña) | Equipo | Equipo | Equipo | Canchas | Equipo |
| Servicio | Servicio | Atención | Trabajo | Arriendo | Servicio |
| Completada | Completada | Atendida | Listo para retirar | Jugada | Completada |

**Canchas** (hecho): `COURTS` en `BY_KIND` de `lib/vocabulary.ts` y de `notifications/vocabulary.ts`.

- Lo que se reserva es una cancha (femenino): "Cancha", "Todas las canchas", la pestaña y la pantalla Equipo pasan a "Canchas" ("Agrega tus canchas, define qué arriendos ofrece cada una y su horario."), "Horario de la cancha".
- Los servicios son arriendos (masculino, así `CatalogOrder` sigue escribiendo "los arriendos"): la pestaña "Arriendos", "Nuevo arriendo", "Ordenar arriendos", los ejemplos del formulario ("Futbolito 1 hora", "Futbolito", "Techada"), "Duración (min)" en vez de "Tiempo de atención (min)" (una sola duración: canchas no tiene la duración total, `totalDuration` en "Funciones de cada rubro") y en la lista "60 min" en vez de "60 min de atención". Los productos son lo que se lleva con la cancha, arrendado o vendido (una pelota, petos, bebidas): el aviso de Productos y los ejemplos de su formulario ("Arriendo de pelota", "Implementos", "Pelotas"); la demo trae la pelota y los petos.
- La página pública: "Hoy abre de … a …" / "Hoy cerrado", el título "Cancha", la fila "Arriendo(s)" del comprobante, "Se juegan seguidos, en este orden y en la misma cancha.", "Ninguna cancha tiene todos estos arriendos seguidos…" y "Los arriendos sin precio se pagan en el recinto.".
- "Completada" es "Jugada", y no le escribe al cliente (`completedEmail`, "Funciones de cada rubro"): por eso canchas no tiene textos propios del correo ni del diálogo.
- Quedan igual las frases de quien tiene la cuenta ("Solo las que atiendo yo") y lo que no nombra esos conceptos. Mientras no llegue el paso de canchas, el dueño sigue siendo un miembro reservable y aparece en la lista de "Canchas" con su nombre (sin arriendos no recibe reservas).
- `vocabulary.spec.ts` revisa que ningún texto propio de canchas diga "servicio" ni "profesional" y que cada plantilla use los mismos nombres que la de siempre; la e2e (`courts-vocabulary.spec.ts`) crea un negocio de canchas y recorre el panel, la página pública y "Jugada".

### Ajustes por defecto

Al registrarse se ponen los ajustes por defecto del rubro (`kindDefaults`); el dueño los puede cambiar después uno por uno, y cambiar de rubro en Ajustes no pisa lo que ya eligió.

- Mecánico: pedir patente y modelo del vehículo al reservar (primer caso de los "campos personalizados" que están en pendientes, con campos que vienen armados según el rubro).
- Canchas: el dueño no reservable (sección 2). El aviso de servicio listo no es un ajuste: canchas no lo tiene ("Funciones de cada rubro").
- Barbería y peluquería, estética, dentista y otros: lo de hoy.

### Datos

- `Business.kind`: enum `BusinessKind` (los rubros del primer paso; `FOOD` se suma con los pedidos), por defecto `OTHER` en la migración para los negocios existentes.
- Se elige en el registro y se cambia en Ajustes (solo el dueño, `PATCH /business`). Se cambia libremente, también desde o hacia `COURTS`: quién atiende es un ajuste de cada miembro (`Member.bookable`, sección 2) que el rubro solo pone al registrarse, así que cambiar de rubro cambia solo los textos.
- Viaja en `/auth/me` (`membership.business.kind`) para que el panel elija los textos, y en `GET /public/:slug` para la página pública.

## 2. Canchas: lo que se reserva no es una persona

Un negocio que arrienda canchas por hora funciona casi entero con lo que hay: cada cancha es un miembro (horario, bloqueos, servicios asignados), `booking_no_overlap` impide que una cancha tenga dos reservas a la vez, los arriendos de 1 hora o 1,5 horas son servicios (las horas se ofrecen cada la duración más corta, así que parten en punto), el tipo de cancha (F5, F7, techada) se modela asignando cada arriendo solo a sus canchas, el abono con Mercado Pago cubre al grupo que no llega y los productos sirven para arriendo de balones, petos o bebidas. Lo mismo vale para pádel, tenis y, con otros textos, salas de ensayo o de reuniones (otro rubro con los mismos valores por defecto).

Lo que no calza es que hoy `Member` es a la vez la persona con cuenta y lo que se reserva.

### Personas no reservables, canchas sin cuenta

No se crea una tabla de recursos aparte (sería rehacer disponibilidad, reservas, horarios, bloqueos y la Agenda). En un negocio `COURTS`:

- **Las personas** (el dueño, un encargado) son miembros con `bookable: false`: no aparecen para reservar, no tienen horario propio ni servicios. El registro de un negocio de canchas deja al dueño así (`kindDefaults`), y el dueño lo cambia en cada miembro (`bookable` en `POST`/`PATCH /members`). Es un ajuste del miembro, no del rubro: también sirve a un dueño de peluquería que no atiende.
- **Las canchas** son miembros con `bookable: true` y sin cuenta (`userId` nulo). No se invitan: una cancha nunca tiene cuenta.
- **Equipo** (en canchas, "Canchas") se divide en dos bloques: las canchas (nombre, arriendos, activar o desactivar) y las personas con acceso (invitar, quitar acceso), que es lo de hoy sin el bloque de servicios.

La disponibilidad ya filtra por `bookable: true` (`AvailabilityService`), así que la página pública y `todayHours` no cambian.

### Lo que cambia con un dueño no reservable

Hoy varias reglas suponen que el dueño atiende:

- **Un servicio nuevo queda asignado solo al dueño que lo crea** (`ServicesService.create`). Si quien lo crea no atiende, queda en todos los miembros activos que atienden (las canchas), y se quita en Equipo.
- **Horario** muestra el del miembro: en canchas, el de cada cancha, con un selector de cancha (y "Copiar a todas las canchas", porque suelen tener el mismo).
- **La Agenda** filtra por profesional: en canchas, por cancha (más adelante, la grilla de "Fuera del rubro").
- **Avisos de reservas nuevas**: con `OWN` un dueño no reservable no recibiría ninguna. En canchas las opciones son solo "Recibir" (`ALL`) y "No recibir", aunque haya varias canchas activas: hoy esa pantalla cuenta a los otros miembros activos para decidir (`settings/page.tsx`), y debe contar solo a las personas.
- **Un encargado como `STAFF`** vería una agenda vacía, porque `scopeMemberId` lo limita a lo suyo y no atiende nada. Es el mismo problema que el "rol de recepción" de los pendientes: en canchas hace falta ese rol (ver toda la agenda, confirmar y cancelar, sin tocar arriendos ni canchas). Mientras no exista, un encargado entra como dueño (que es lo que hoy deja la invitación).

### PR del paso de canchas

El código pregunta si el miembro atiende (`bookable`), nunca si el negocio es de canchas.

1. **Miembros que no atienden** (hecho, backend): `bookable` en `POST /members` y `PATCH /members/:id` (solo el dueño; se puede omitir, no `null`), `kindDefaults` con `ownerBookable` (el registro de canchas deja al dueño sin atender) y el servicio nuevo de quien no atiende queda en los que atienden. Un miembro que pasa a no atender conserva sus servicios, su horario y sus reservas (como al desactivarlo), y deja de aparecer para reservar.
2. **Equipo en dos bloques** (hecho, panel): arriba quienes atienden (en canchas, "Canchas"), con lo de siempre; abajo quienes no atienden ("No atienden"; en canchas, "Personas con acceso"), sin servicios ni "Horario", con su propio "Agregar" (`bookable: false`). El bloque de abajo aparece solo si hay alguien que no atiende (en canchas, siempre: el dueño), así una peluquería donde todos atienden se ve como antes. Al editar, "Atiende clientes" pasa a alguien de un bloque al otro y esconde sus servicios; en canchas no hay casilla (`kindFeatures.switchBookable: false`): una cancha no se vuelve persona ni al revés, y la API responde 400. Los textos van en el vocabulario (`noMembers`, `bookableToggle`, `nonBookableTitle`, `nonBookableIntro`, `nonBookableNamePlaceholder`). El seed local crea `demo-canchas` (hoy `ejemplo-canchas`, `prisma/courts-business.mts`): dos dueños que no atienden y tres canchas con sus arriendos. E2e en `team-blocks.spec.ts`.
3. **Horario y Agenda de quien no atiende** (hecho): `/auth/me` trae `membership.bookable`. Un dueño que no atiende no tiene horario propio: en Horario (sin `?memberId=`) elige de cuál de los que atienden (`v.member`, "Cancha"), y "Copiar a todas las canchas" (`copyHoursToAll`, pregunta antes) pone la semana en pantalla a todos los que atienden. Sin ninguno, avisa y lleva a Equipo. Un profesional que no atiende ve que no tiene horario. El filtro de la Agenda ofrece solo a quienes atienden. E2e en `courts-hours.spec.ts` (también a 280 px).
4. **Avisos de reservas nuevas** (hecho): en Ajustes, un dueño que no atiende elige solo "Recibir" (`ALL`) o "No recibir", aunque haya varias canchas; las tres opciones aparecen si atiende y hay otros activos que atienden (antes contaba a cualquier otro miembro activo). Un dueño que deja de atender con `OWN` pasa a `ALL` (`MembersService.update`): si no, no le llegaría ningún aviso. Con esto un negocio de canchas ya es usable.

5. **Funciones de canchas** (hecho): `kindFeatures` ("Funciones de cada rubro"): "Jugada" sin correo ni diálogo y sin "Invitar" en las canchas. Además, una cancha nueva agregada por quien no atiende trae todos los arriendos activos (`MembersService.defaultServices`; se quitan en Canchas), como un arriendo nuevo queda en todas las canchas: si no, nacía sin arriendos y la página pública no la ofrecía hasta marcarlos uno por uno.

Queda por decidir (sección 9) el rol de recepción.

### Fuera del rubro

Las canchas necesitan además cosas que no son textos ni valores por defecto, y que pueden servir a otros negocios. Van después del rubro, en este orden:

1. **Horario pasada la medianoche** (hecho, plan en `docs/plan-medianoche.md`): un cierre del día siguiente hasta las 06:00 ("20:00 a 01:00"), con la noche en el día en que abre, en la página pública, la Agenda y los bloqueos de día completo.
2. **Precio según la franja**: más caro de noche y el fin de semana. Hoy el precio es uno por servicio; crear "Arriendo noche" como otro servicio no impide reservarlo a las 10:00. Reglas de precio por día de la semana y hora en cada arriendo, con el precio que corresponde guardado en `BookingItem.price` (como ya se guarda para el cobro).
3. **Reservas fijas semanales** ("todos los martes a las 21:00"), sobre crear reservas desde el panel (en curso, plan en `docs/plan-reservas-panel.md`). Por definir: feriados, cobro (cada semana o por adelantado), cancelar una fecha o toda la serie, y qué pasa si una fecha choca con un bloqueo.
4. **Agenda en grilla** (hecho): una columna por cancha y una fila por hora, para ver de un vistazo qué queda libre. Plan en `docs/plan-agenda-grilla.md`.
5. **Plazo para cancelar**: hoy el cliente cancela con su enlace hasta el último momento. Un plazo mínimo (por ejemplo, 24 horas antes) configurable por el dueño; dentro del plazo, el enlace dice que se comunique con el negocio.

### Preguntas para los primeros negocios de canchas

Para decidir el orden de la lista de arriba con lo que piden los negocios reales (en diciembre de 2026 se le ofrece Reservahoy a un complejo de 3 canchas y a uno de 10). Anotar las respuestas de cada uno aquí.

1. ¿A qué hora cierran? (horario pasada la medianoche)
2. ¿Cobran distinto según la hora o el día? (precio según la franja)
3. ¿Cuántas reservas fijas semanales tienen? (reservas fijas; mientras no existan, se cubren con un bloqueo en esa cancha y horario)
4. ¿Cómo reciben las reservas hoy: WhatsApp, teléfono, otra app? (crear reservas desde el panel, y qué tan grande es el cambio para ellos)
5. ¿Les preocupan los que reservan y no llegan? (abono con Mercado Pago, que ya existe, y plazo para cancelar)

## 3. Forma de reservar: citas y pedidos

### La diferencia

| | Citas (barbería, mecánico) | Pedidos (comida) |
|---|---|---|
| Hora que elige el cliente | Inicio del servicio | Hora de retiro |
| Cuándo se trabaja | Desde esa hora, durante lo que dura | **Antes**: preparación = retiro − tiempo de preparación |
| Qué se ocupa | Un profesional, en exclusiva | La **capacidad** de la cocina, compartida |
| Dos a la misma hora | No (409 por `booking_no_overlap`) | Sí, hasta un máximo |
| Qué se pide | Servicios | Productos **con cantidad** |

Por eso aquí el rubro no puede ser solo un valor por defecto: decide qué modelo de datos y qué cálculo de disponibilidad se usa. `Business.mode` (`APPOINTMENTS` | `ORDERS`) se fija al registrarse y no se cambia desde el panel; el rubro `FOOD` implica `ORDERS`.

### Por qué no reutilizar `Booking`

Meter los pedidos en `Booking` obligaría a inventar un "profesional cocina" para cumplir con `memberId` y a desactivar `booking_no_overlap` solo para algunos negocios. La garantía contra dobles reservas, que hoy es simple y total, quedaría con excepciones.

## 4. Modelo de datos de pedidos

Tablas nuevas (las mismas que usa `docs/plan-productos.md` para los productos y pedidos sin hora de los negocios de citas: allá `Product` nace sin `prepMin` y `Order.pickupAt` es opcional):

- **`Product`**: `businessId`, `name`, `description`, `price`, `prepMin` (tiempo de preparación), `category`, `imageKey`, `active`. No se asigna a profesionales.
- **`Order`**: `businessId`, `customerId` (el mismo `Customer` de hoy), `pickupAt` (hora de retiro, UTC), `prepStartsAt` (calculado y guardado: ordena la cocina y permite cambiar después la forma de medir la capacidad sin migrar datos), `status`, `notes`, `manageToken` (enlace para que el cliente vea o cancele, como en `/reserva/[token]`), `createdAt`.
- **`OrderItem`**: `orderId`, `productId`, `quantity`, `unitPrice` (el precio al momento del pedido: el del menú puede cambiar), `position`.

Estados de `Order`: `PENDING` → `PREPARING` → `READY` (con aviso al cliente, como el de servicio listo al completar una reserva) → `PICKED_UP`; además `CANCELLED`. Pensar desde el principio en un estado de pago aparte (ver riesgos).

Se comparte con las citas: negocio, cuentas, roles, invitaciones, página pública (`/[slug]`), clientes, correos (`NotificationsService.send`), logo y color de marca, y bloqueos (`TimeBlock`, aquí para cerrar un día o una tarde).

## 5. Disponibilidad: cuándo cabe otro pedido

### Capacidad

De lo más simple a lo más preciso:

1. **Máximo de pedidos por franja de retiro** (por ejemplo, 6 cada 15 minutos). Es fácil de configurar y de explicar ("13:00 está lleno"). **Se parte por esta.**
2. **Carga de la cocina**: cada pedido ocupa su tramo de preparación (`prepStartsAt` a `pickupAt`), y en ningún momento puede haber más de N pedidos preparándose a la vez. Es más real (un pedido grande pesa más), pero más difícil de entender para el dueño.

Como `prepStartsAt` se guarda desde el principio, pasar de la 1 a la 2 no requiere migrar datos.

Ajustes del negocio (nuevos, solo el dueño): tamaño de la franja (15 min) y máximo de pedidos por franja.

### Tiempo de preparación

- El de un pedido es el del producto más lento (`max(prepMin)`), no la suma: la cocina trabaja en paralelo. Alternativa más simple: un tiempo fijo del negocio.
- `prepStartsAt = pickupAt − tiempo de preparación`.
- **Anticipación mínima**: no se puede pedir para retirar antes de ahora + tiempo de preparación.

### Horario

Para pedidos manda el horario del local, no el de cada persona. Opciones: usar el horario del dueño que creó el negocio (sin cambiar el modelo) o agregar un horario del negocio. La hora de retiro debe caer dentro del horario; la preparación puede empezar antes de abrir solo si el negocio lo permite (por defecto, no).

### Garantía contra excederse

Hoy la garantía final es una restricción de PostgreSQL (`booking_no_overlap`). Con capacidad (contar pedidos) no hay restricción equivalente: dos pedidos simultáneos podrían pasar el conteo y dejar 7 donde caben 6.

Solución: al crear un pedido, dentro de la transacción tomar un candado por negocio (`pg_advisory_xact_lock` con una clave derivada del `businessId`), contar los pedidos activos de la franja e insertar. Si no cabe, 409, igual que hoy. Para negocios chicos el candado por negocio no es un cuello de botella. Probarlo con un test de integración que cree pedidos en paralelo.

## 6. Panel y página pública

Panel de un negocio `ORDERS`:

- **Pedidos** en vez de Agenda: lista por hora de retiro con "empezar a las 12:40", cantidades y botones para pasar de estado. Pensada para mirarse en la cocina, en el celular.
- **Menú** en vez de Servicios: productos con precio, foto, categoría y tiempo de preparación.
- **Equipo** igual (cuentas y roles). **Horario** por persona deja de tener sentido: se reemplaza por el horario del local.
- **Ajustes**: capacidad por franja y lo que ya existe.

Página pública: menú por categoría con cantidades, elegir hora de retiro entre las franjas con espacio y datos del cliente (los mismos de hoy). La confirmación muestra la hora de retiro como el comprobante actual.

Las reglas de siempre siguen valiendo: `businessId` desde la membresía, rutas nuevas en `PANEL_ROUTES`/`PUBLIC_ROUTES` y en `RESERVED_SLUGS`, fechas en UTC con luxon.

## 7. Riesgos y pendientes

- **No llega a retirar**: en comida cuesta más que en una cita, porque el pedido ya se preparó. Suele resolverse con pago por adelantado (pagos está en pendientes). `Order` debería poder tener un estado de pago sin rediseñarse.
- **Pedidos para "lo antes posible"**: se pueden modelar como el retiro más cercano con espacio, sin un tipo aparte.
- **Dentistas y datos de salud**: con el rubro dentista es más probable que las notas de una reserva lleven datos de salud, que la Ley 21.719 trata como sensibles. Ya está en la revisión legal pendiente; conviene resolverlo antes de darle a ese rubro textos que inviten a escribirlos (por ejemplo, "Motivo de la consulta").
- **Avisos al negocio**: un pedido nuevo debería avisar a la cocina (correo hoy; más adelante, notificación del panel instalable).

## 8. Orden sugerido

1. **Personalizar por rubro, sin cambiar nada** (sección 1, "Primer paso"): `Business.kind`, el vocabulario en el panel, la página pública y los correos, `kindDefaults` y la pregunta del rubro al registrarse. Cinco PR.
2. **Textos de cada rubro**, de a uno, según se decida.
3. **Canchas**: miembros no reservables, el registro de un negocio de canchas, Equipo en dos bloques, servicios nuevos asignados a las canchas, Horario y Agenda por cancha, avisos de reservas nuevas y `notifyCompleted` (si se aprueba). Con esto un negocio de canchas ya es usable.
4. **Horario pasada la medianoche**, después **precio por franja** y **reservas fijas semanales** (sección 2, "Fuera del rubro").
5. **Campos según el rubro en la reserva** (patente y modelo para el mecánico).
6. **Pedidos**: `Business.mode`, tablas, disponibilidad con capacidad por franja, panel de Pedidos y Menú, página pública de pedidos. Varios PR, empezando por el backend con sus tests de integración (incluido el de concurrencia).

## 9. Decisiones pendientes

- **Rol de recepción**: ¿se hace junto con canchas o un encargado entra como dueño mientras tanto? (sección 2)
- **Piloto**: probar primero con un negocio de canchas real configurado con lo que hay (canchas como profesionales) para confirmar el orden de "Fuera del rubro".
