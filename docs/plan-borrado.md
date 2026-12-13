# Plan: borrar un negocio o un cliente

Los términos y la privacidad prometen que al cerrar un negocio se borra todo en 30 días (y de los respaldos en 30 más), que antes de cerrar se entrega una copia si la piden y que la cuenta se cierra escribiendo a contacto@. Los pedidos de un cliente (acceso, corrección, borrado) se reenvían al negocio, que es el responsable de esos datos. Hoy no hay cómo cumplirlo sin escribir SQL a mano: está en "Pendientes conocidos" de CLAUDE.md.

## Lo que hay hoy

- Con el negocio se borran solas (cascada) `Product`, `Payment`, `PaymentAccount` y `SupportRequest`; con un miembro, sus invitaciones, servicios asignados, avisos push, mensajes de ayuda e intentos de conectar Mercado Pago; con una cuenta, sus tokens de contraseña y de correo; con una reserva, sus servicios, productos y pago.
- No se borran solas con el negocio: `Booking`, `Customer`, `TimeBlock`, `Service`, `Member` y `WorkingHours`.
- Fotos en R2, todas por negocio: `logos/{businessId}/`, `services/{businessId}/` y `products/{businessId}/`. Las fotos de "servicio listo" no se guardan (van solo en el correo).
- Dos copias del borrado que ya existen y se pueden desactualizar: `deleteBusinessBySlug` (`frontend/e2e/db.ts`) y `removeBusiness` (`prisma/demo-business.mts`).
- Una persona pertenece a un solo negocio, así que sus cuentas se borran con él.
- No hay pantalla de clientes en el panel: aparecen solo en las tarjetas de la Agenda.
- Respaldos: un `pg_dump` cifrado por día en R2 (`backup.yml`); la privacidad dice que se borran solos a los 30 días.

## Decisiones (recomendadas)

- **El negocio se cierra por correo y lo borra el operador** con un script y un workflow manual, no el dueño desde el panel. Es lo que dicen los términos, y protege de un dueño que borra por error. Cerrar desde el panel queda para más adelante.
- **Sin cascadas nuevas desde `Business` en el schema**: una cascada hace fácil un borrado masivo por error. El borrado es una función explícita, y una prueba revisa que no quede nada (así una tabla nueva que se olvide hace fallar la prueba).
- **Un cliente se anonimiza, no se borra**: sus reservas y pagos se conservan sin datos personales (el negocio puede necesitar sus registros: cuántas atenciones, qué se cobró). Lo hace solo un dueño.
- **La copia de los datos la descarga el dueño** desde Ajustes, así no hay que armarla a mano.
- **La corrida del workflow es la constancia** de que se borró y cuándo (fecha y slug, nada personal).

## PR 1a: la función que borra un negocio (backend, hecho)

- `deleteBusiness(prisma, businessId)`: una función sin Nest, en una transacción, que borra en este orden:
  1. las reservas (se llevan sus servicios, productos y pago), los clientes y los bloqueos;
  2. los horarios de sus miembros, los servicios (se llevan los asignados) y los productos;
  3. los miembros (se llevan invitaciones, avisos push, mensajes de ayuda e intentos de conectar), la cuenta de Mercado Pago y el negocio;
  4. las cuentas de sus usuarios (se llevan sus tokens). Sin la cuenta, una sesión abierta responde 401.
- Responde lo que borró (cuántos de cada cosa) y las claves de las fotos (`logoKey`, `logoFullKey`, `imageKey`), para borrarlas de R2 después.
- La demo (`removeBusiness`) pasa a usarla; `e2e/db.ts` se deja igual (es del frontend), pero la prueba de integración cubre lo mismo.
- Pruebas (`business-deletion.int-spec.ts`): un negocio con todo (miembros con cuenta e invitación, servicios, productos, horario, bloqueos, clientes, reservas con productos y pago, avisos push, mensajes de ayuda, cuenta de Mercado Pago) queda sin nada en ninguna tabla; otro negocio queda intacto. La prueba recorre los modelos de Prisma: todo modelo con `businessId`, `memberId` o `userId` se revisa, así uno nuevo no se olvida.

## PR 1b: el script `npm run delete-business` (hecho)

- `npm run delete-business -- --slug x` en `backend/` (`prisma/delete-business.mts`, como `npm run demo`, contra `DATABASE_URL`).
- Por defecto solo muestra qué borraría (`deletionPreview` de `business/deletion-preview.ts`): el negocio, cuántos miembros y cuentas, servicios, productos, fotos, clientes y reservas (y cuántas vienen), si tiene Mercado Pago conectado y los pagos que el negocio debe. Para borrar pide además `--confirm x` (el mismo slug).
- Lo que escribe queda en el registro del workflow (PR 1c): nunca datos de clientes ni de personas, solo cuántos, fechas y montos.
- No borra (`deletionBlockers`):
  - la demo (`Business.demo`): se vuelve a crear a diario con `npm run demo`;
  - con reservas por pagar (pago `PENDING`): su order sigue abierta en Mercado Pago y un pago que llegara después del borrado no se podría consultar. Vencen en 20 minutos (o se pagan): se vuelve a correr después. Así el script no necesita las claves de Mercado Pago ni la de cifrado de los tokens (se descartó anularlas con `releaseOpenCharges`, que pide levantar Nest con esas claves);
  - con pagos que el negocio debe atender o devolver (reservas pagadas que vienen y pagos sin hora sin resolver), salvo `--force`: el operador lo habla antes con el negocio.
- Después de borrar, las fotos de R2 (`removeBusinessImages` de `storage/business-images.ts`): las claves guardadas en la base y, si la clave de R2 puede listar el bucket, todo lo que haya en las carpetas del negocio (`logos/{id}/`, `services/{id}/`, `products/{id}/`; lo huérfano de antes). Nunca toca lo que esté fuera de esas carpetas: las fotos de la demo y del seed (`seed/...`) son de todos. Nunca lanza: lo que no se pudo borrar lo muestra para borrarlo a mano y el script termina con error.
- Usa las mismas variables de R2 que el backend; sin ellas no borra, salvo `--no-images` (en local, sin bucket).
- Sin correos a nadie: el aviso de cierre lo responde el operador al correo de quien lo pidió.
- Pruebas: `deletion-preview.int-spec.ts` (lo que cuenta, los pagos que se deben y el script de punta a punta: solo mostrar no cambia nada, otro slug en `--confirm`, sin R2, con pagos que se deben y la demo no borran, y con `--confirm` borra) y `business-images.spec.ts` (con un bucket simulado: borra lo suyo y nada más, sin permiso para listar y cuando falla).

## PR 1c: el workflow "Borrar negocio" y la documentación (hecho)

- `.github/workflows/delete-business.yml`, solo a mano (`workflow_dispatch`), con dos entradas: el slug y la confirmación (el slug otra vez, vacía para solo mostrar), y una casilla `force`. Corre el script contra `NEON_DATABASE_URL`, con las claves de R2 del bucket de fotos (las de la demo, `R2_IMAGES_*`). No necesita las de Mercado Pago.
- El registro de la corrida es la constancia: fecha, slug y cuánto se borró, sin nombres ni correos.
- CLAUDE.md: cómo se cierra un negocio (el pedido por correo, la corrida que solo muestra, revisar, la corrida que borra, responder el correo) y se saca de "Pendientes conocidos".
- Revisar a mano en Cloudflare que el bucket de respaldos tenga la regla que borra a los 30 días (no está en el repo) y si la clave de R2 del bucket de fotos puede listarlo.

## PR 2: borrar los datos de un cliente

Un pedido de un cliente llega al negocio (o a contacto@, que se lo reenvía) con su nombre o su correo, casi nunca con la fecha de una reserva: por eso la entrada principal es buscarlo por correo, y la tarjeta de la Agenda es un atajo. En cuatro partes, para que el backend (con su prueba de aislamiento) se revise solo y lo legal vaya cuando el panel ya lo hace:

### PR 2a: backend (hecho)

- `GET /customers/lookup?email=` (solo un dueño, `assertOwner`): el cliente del negocio con ese correo (normalizado: trim + minúsculas), con cuántas reservas tiene y cuántas por venir; 404 si no hay. Nunca busca en otros negocios.
- `POST /customers/:id/erase` (solo un dueño; un cliente de otro negocio, 404), en una transacción:
  - el nombre queda "Cliente borrado", el correo un valor que no se puede usar (`borrado-{id}@invalid`, para no chocar con `@@unique([businessId, email])`) y el teléfono vacío;
  - se borran las notas de todas sus reservas;
  - con reservas futuras activas (o por pagar) responde 409: que las cancele antes, así se le avisa;
  - las reservas, sus servicios y productos y los pagos se conservan (sin datos personales: el pago nunca los tuvo);
  - si vuelve a reservar con su correo, queda como un cliente nuevo;
  - borrar uno ya borrado responde lo mismo, sin cambiar nada.
- Una reserva pasada que quedó activa (sin marcar) se puede seguir completando o cancelando: los correos al cliente se saltan a un cliente borrado (el correo inventado termina en `@invalid`, un dominio reservado que nunca recibe), así no se le escribe a nadie ni rebota en Resend.
- Está en `backend/src/customers` (`CustomersService`; `erased.ts` con `ERASED_NAME`, `erasedEmail` e `isErasedEmail`, que usa `NotificationsService.send` para saltar a los borrados).
- Pruebas: `customers.service.int-spec.ts` (la regla, el 409, otro negocio, repetir) y `api-isolation.spec.ts` (`PANEL_ROUTES`: otro negocio 404; profesional y recepción 403).

### PR 2b: panel, buscar y borrar por correo (hecho)

- En Ajustes (solo dueños), "Datos de un cliente": un campo de correo, "Buscar", y con el resultado su nombre, cuántas reservas tiene y "Borrar sus datos", con un diálogo que dice qué se borra (nombre, correo, teléfono, notas) y qué se conserva (las reservas y los pagos, sin sus datos). Con reservas por venir, el diálogo dice que primero hay que cancelarlas.
- La Agenda muestra "Cliente borrado" sin enlaces de contacto.
- Está en `CustomerDataSettings` (`components/CustomerDataSettings.tsx`); el panel reconoce a un cliente borrado con `isErasedEmail` de `lib/customers.ts` (igual al del backend, `shared-rules.spec.ts`). Con uno borrado, cancelar no pide el motivo ni dice que se le escribirá, y "Completada" la marca directo, sin el diálogo del correo.
- E2E (`customer-erase.spec.ts`): buscar, borrar, ver la reserva como "Cliente borrado", el 409 con una por venir, y a 280 px (`mobile-viewports.spec.ts`).

### PR 2c: atajo desde la Agenda (fuera por ahora)

- En la tarjeta de una reserva (solo dueños), "Borrar datos del cliente" abre el mismo diálogo con ese cliente. Se puede dejar fuera si el 2b basta.

### PR 2d: privacidad y términos (hecho)

- `/privacidad` ("Tus derechos"): el negocio puede borrar los datos de un cliente desde su panel; `/terminos` (encargo): Reservahoy le da cómo hacerlo. Con la fecha de las dos páginas.

## PR 3: descargar los datos del negocio

En dos partes:

### PR 3a: backend (hecho)

- `GET /business/export/customers.csv` y `GET /business/export/bookings.csv` (solo un dueño): los clientes (nombre, correo, teléfono, desde cuándo) y las reservas (fecha y hora en la zona del negocio, servicios, productos, profesional, estado, notas, pago y monto). CSV con BOM para que Excel lea los acentos, sin dependencias nuevas. Sirve también para un pedido de acceso de un cliente (filtrando la planilla).
- Que una celda que empieza con `=`, `+`, `-` o `@` no se ejecute como fórmula al abrirla (inyección de fórmulas en CSV): se antepone `'`.
- Está en `backend/src/export`: `toCsv` y `csvCell` (`csv.ts`) y `BusinessExportService`. Un cliente borrado sale sin correo; los estados y el pago, en español; el nombre del archivo lleva el slug y el día (`clientes-{slug}-{fecha}.csv`).
- Pruebas: `csv.spec.ts` (comillas, saltos de línea, el escape), `business-export.service.int-spec.ts` (el contenido, la zona horaria, el pago, otro negocio, profesional y recepción 403) y `api-isolation.spec.ts` (otro negocio solo ve lo suyo; profesional y recepción 403).

### PR 3b: panel y términos (hecho)

- En Ajustes (solo dueños), "Descargar mis datos" con los dos archivos, junto a los datos del negocio.
- `/terminos` ("Duración"): la copia antes de cerrar se descarga desde Ajustes (además de pedirla).
- Está en `DataExportCard` (`components/DataExportCard.tsx`): dos enlaces con `download` a `/api/business/export/...`, así el navegador los guarda con su nombre.
- E2E (`data-export.spec.ts`): descargar los dos archivos y revisar sus columnas.

## Para más adelante

- Cerrar el negocio desde el panel: "Cerrar negocio" en Ajustes con la contraseña; la página deja de recibir reservas al instante y una tarea diaria lo borra a los 7 días (dentro de los 30 prometidos), con la posibilidad de arrepentirse en ese plazo. Usaría la misma `deleteBusiness`. Cambia los términos ("Terminación").
- Borrar una cuenta del panel sin borrar el negocio (un profesional que se va): hoy se desactiva y la cuenta se conserva.

## Fuera del código

- Resend guarda los registros de los correos (con el destinatario) según su plazo; la privacidad ya lo dice.
- Sentry no recibe datos personales: no hay nada que borrar ahí.
- Un cambio en el proceso o en los plazos actualiza `/privacidad`, `/terminos` y su fecha.

## Orden

PR 1a, 1b y 1c (con eso se cumple la promesa de los términos), después PR 2a, 2b, (2c) y 2d, y PR 3a y 3b. El PR 3 puede ir antes que el 2 si un negocio pide cerrar pronto: la copia es lo primero que se le ofrece.
