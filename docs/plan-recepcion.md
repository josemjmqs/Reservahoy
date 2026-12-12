# Plan: rol de recepción

Una persona que maneja la agenda de todo el negocio sin atender clientes: la recepcionista de una peluquería, el encargado de unas canchas. Hoy la única forma de darle acceso es invitarla, y entra como segunda dueña, con permiso para todo (Mercado Pago, datos del negocio, desactivar al dueño).

## Qué puede hacer

| | Dueño | Recepción | Profesional |
|---|---|---|---|
| Agenda | Toda, con filtro | Toda, con filtro | Solo la suya |
| Confirmar, cancelar, completar, no se presentó | Todas | Todas | Las suyas |
| Bloqueos | Todos | Ve todos, crea y borra de cualquiera y de todo el negocio | Ve los suyos y los del negocio, crea y borra solo los suyos |
| Horario | Ve y cambia el de todos | Ve el de todos, sin cambiarlo | Ve el suyo |
| Servicios, productos, Equipo | Todo | Solo lectura en la API; el panel no los muestra | Igual que recepción |
| Datos del negocio, Cobros, invitar | Sí | No | No |
| Aviso de pagos sin hora (devoluciones) | Sí | No: solo los dueños | No |
| Correo y push de reservas nuevas | Todas / las suyas / ninguna | Recibir (todas) / No recibir | Las suyas / ninguna |

- Recepción no atiende: es alguien del bloque "No atienden" (en canchas, "Personas con acceso").
- Si cancela una reserva pagada, se avisa a los dueños, como cuando la cancela un profesional.
- Se llama "Recepción" en todos los rubros, por ahora.
- Bloqueos: crea y borra los de cualquiera porque bloquear una cancha por mantención, o el día de un profesional enfermo, es trabajo de recepción.
- Horario solo de lectura: el horario de cada uno lo define un dueño.
- Pagos sin hora solo para dueños: la devolución se hace desde la cuenta de Mercado Pago de un dueño.

## Cómo se arma

- Rol nuevo `RECEPTION` en el enum `MemberRole`.
- Una tabla de permisos por rol (`can(m, permiso)` en `auth/membership.ts`) en vez de preguntar "¿es dueño?" en cada lugar donde recepción cambia algo. Un rol que no está en la tabla parte sin nada (la regla de siempre: un rol nuevo parte limitado). El dueño tiene todos. Es la base de los "permisos configurables" que están en pendientes.
  - `wholeAgenda`: ver y cambiar las reservas de todo el negocio, y el horario de todos (en Horario, solo verlo).
  - `allBlocks`: ver, crear y borrar los bloqueos de cualquiera y de todo el negocio.
  - `allBookingNotices`: recibir los avisos de todas las reservas nuevas (`newBookingsScope` `ALL`).
- Lo que sigue siendo solo de los dueños queda con `assertOwner`: servicios, productos, equipo, datos del negocio, cobros, invitaciones, cambiar horarios y los pagos sin hora.
- La copia del panel es `lib/permissions.ts` (`roleCan`, y `can(me, permiso)` en `lib/me.tsx`), y `shared-rules.spec.ts` revisa que diga lo mismo que el backend.

## PRs

1. **Backend del rol (hecho).** El enum (migración), la tabla `can` y su uso en la Agenda (`scopeMemberId`, cambiar el estado de una reserva), Horario (ver el de cualquiera), Bloqueos, Ajustes (`ALL`) y los avisos de reserva nueva (correo y push). El seed suma una recepcionista a `demo-peluqueria` (`recepcion@reservahoy.local` / `demo1234`). Pruebas: `reception-permissions.int-spec.ts` y el caso `reception` en cada ruta del panel en `api-isolation.spec.ts`. No cambia nada visible: recepción solo existe en el seed, como hoy el profesional (en Equipo del negocio demo aparece en el bloque de quienes no atienden, sin etiqueta).
2. **Invitar con rol (hecho).** Al invitar a alguien que no atiende, el dueño elige "Dueño" (acceso a todo) o "Recepción" (agenda y bloqueos). La invitación guarda el rol (`MemberInvitation.role`, por defecto dueño para que un panel anterior siga funcionando) y al aceptarla queda con ese rol. Invitar como recepción a alguien que atiende responde 400. Equipo muestra la etiqueta "Recepción". Al elegir no viene ninguno marcado: es una decisión de permisos, no un valor por defecto.
3. **Panel de recepción (hecho).** Pestañas Agenda (con el filtro), Horario (elige de quién, en solo lectura), Bloqueos (con "Aplica a") y Ajustes (Recibir / No recibir, instalar la app, sin datos del negocio). Servicios y Equipo llevan a la Agenda. E2e `reception-panel.spec.ts` y recepción en `mobile-viewports.spec.ts`.
4. **Más adelante: cambiar el rol desde Equipo** (recepción a dueño y al revés). Uno no se cambia a sí mismo y nunca queda el negocio sin un dueño activo.

## Riesgos

- Las e2e inician sesión una vez por cuenta (`auth.setup.ts`) y el login tiene un límite de 5 por minuto: la recepcionista entra con otra IP para no sumar a ese límite.
- Un panel anterior al PR 3 no conoce el rol: lo trata como a un profesional (todo lo que no es dueño parte limitado), así que mientras se despliega no se rompe nada.
