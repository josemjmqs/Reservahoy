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

## PR 1a: la función que borra un negocio (backend)

- `deleteBusiness(prisma, businessId)`: una función sin Nest, en una transacción, que borra en este orden:
  1. las reservas (se llevan sus servicios, productos y pago), los clientes y los bloqueos;
  2. los horarios de sus miembros, los servicios (se llevan los asignados) y los productos;
  3. los miembros (se llevan invitaciones, avisos push, mensajes de ayuda e intentos de conectar), la cuenta de Mercado Pago y el negocio;
  4. las cuentas de sus usuarios (se llevan sus tokens). Sin la cuenta, una sesión abierta responde 401.
- Responde lo que borró (cuántos de cada cosa) y las claves de las fotos (`logoKey`, `logoFullKey`, `imageKey`), para borrarlas de R2 después.
- La demo (`removeBusiness`) pasa a usarla; `e2e/db.ts` se deja igual (es del frontend), pero la prueba de integración cubre lo mismo.
- Pruebas (`business-deletion.int-spec.ts`): un negocio con todo (miembros con cuenta e invitación, servicios, productos, horario, bloqueos, clientes, reservas con productos y pago, avisos push, mensajes de ayuda, cuenta de Mercado Pago) queda sin nada en ninguna tabla; otro negocio queda intacto. La prueba recorre los modelos de Prisma: todo modelo con `businessId`, `memberId` o `userId` se revisa, así uno nuevo no se olvida.

## PR 1b: el script `npm run delete-business`

- `npm run delete-business -- --slug x` en `backend/` (como `npm run demo`, contra `DATABASE_URL`).
- Por defecto solo muestra qué borraría: el negocio, cuántos miembros, clientes, reservas y fotos, y las reservas futuras activas. Para borrar pide además `--confirm x` (el mismo slug).
- Se niega con la demo (`Business.demo`) y con un slug reservado.
- Antes de borrar:
  - Reservas futuras pagadas (pago `APPROVED`): se detiene y las lista, salvo `--force`. El negocio debería avisarles o devolverles antes de cerrar.
  - Orders por pagar: las anula con lo mismo que desconectar Mercado Pago (`releaseOpenCharges`), así un pago que llegara después no queda sin poder consultarse. Si Mercado Pago no responde, se detiene sin borrar.
- Después de borrar, las fotos de R2 por carpeta (`StorageService.removePrefix`, nuevo, que lista y borra; nunca lanza: lo que no se pudo borrar lo muestra para repetirlo). La clave de R2 necesita permiso para listar el bucket de fotos.
- Sin correos a nadie: el aviso de cierre lo responde el operador al correo de quien lo pidió.
- Pruebas: el modo de solo mostrar no cambia nada; sin `--confirm` igual no borra; la demo se rechaza; con reservas pagadas futuras se detiene; `removePrefix` con R2 simulado.

## PR 1c: el workflow "Borrar negocio" y la documentación

- `.github/workflows/delete-business.yml`, solo a mano (`workflow_dispatch`), con dos entradas: el slug y la confirmación (el slug otra vez), más una casilla "solo mostrar" marcada por defecto. Corre el script contra `NEON_DATABASE_URL`, con las claves de R2 del bucket de fotos (las de la demo) y las de Mercado Pago que necesite `releaseOpenCharges`.
- El registro de la corrida es la constancia: fecha, slug y cuánto se borró, sin nombres ni correos.
- CLAUDE.md: cómo se cierra un negocio (el pedido por correo, la corrida en modo mostrar, revisar, la corrida que borra, responder el correo) y se saca de "Pendientes conocidos".
- Revisar a mano en Cloudflare que el bucket de respaldos tenga la regla que borra a los 30 días (no está en el repo).

## PR 2: borrar los datos de un cliente (Agenda)

- En la tarjeta de una reserva, "Borrar datos de este cliente" (solo dueños), con un diálogo que dice qué se borra y qué se conserva.
- `POST /customers/:id/erase` (solo un dueño, `assertOwner`; un cliente de otro negocio, 404):
  - el nombre queda "Cliente borrado", el correo un valor que no se puede usar (`borrado-{id}@invalid`, para no chocar con `@@unique([businessId, email])`) y el teléfono vacío;
  - se borran las notas de todas sus reservas;
  - con reservas futuras activas responde 409 (que las cancele antes, así se le avisa);
  - si vuelve a reservar con su correo, queda como un cliente nuevo.
- La Agenda muestra "Cliente borrado" sin enlaces de contacto.
- Pruebas: int-spec de la regla, `api-isolation.spec.ts` (`PANEL_ROUTES`: otro negocio 404, profesional y recepción 403) y una e2e.
- Privacidad: decir que el negocio puede borrar los datos de un cliente desde su panel.

## PR 3: descargar los datos del negocio

- `GET /business/export` (solo un dueño): un CSV con los clientes y otro con las reservas (fecha, servicios, profesional, estado, pago), en un `.zip`, o un solo CSV por cada uno si se prefiere sin dependencias.
- En Ajustes, "Descargar mis datos", junto a los datos del negocio.
- Términos: la copia antes de cerrar se descarga desde Ajustes.

## Para más adelante

- Cerrar el negocio desde el panel: "Cerrar negocio" en Ajustes con la contraseña; la página deja de recibir reservas al instante y una tarea diaria lo borra a los 7 días (dentro de los 30 prometidos), con la posibilidad de arrepentirse en ese plazo. Usaría la misma `deleteBusiness`. Cambia los términos ("Terminación").
- Borrar una cuenta del panel sin borrar el negocio (un profesional que se va): hoy se desactiva y la cuenta se conserva.

## Fuera del código

- Resend guarda los registros de los correos (con el destinatario) según su plazo; la privacidad ya lo dice.
- Sentry no recibe datos personales: no hay nada que borrar ahí.
- Un cambio en el proceso o en los plazos actualiza `/privacidad`, `/terminos` y su fecha.

## Orden

PR 1a, 1b y 1c (con eso se cumple la promesa de los términos), después PR 2 y PR 3.
