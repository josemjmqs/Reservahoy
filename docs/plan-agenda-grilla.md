# Plan: Agenda en grilla

Una columna por agenda (cancha o profesional) y una fila por hora, para ver de un vistazo qué está ocupado y qué queda libre en un día. Hoy la Agenda es una lista de tarjetas con un filtro: con 10 canchas y la noche casi llena son decenas de tarjetas, y para saber si la cancha 4 está libre a las 21:00 hay que leerlas todas. Es el punto 4 de "Fuera del rubro" en `docs/tipos-de-negocio.md`.

No es de canchas: sirve igual a una peluquería con 4 profesionales. Por eso no pregunta por el rubro (nunca `kind === 'COURTS'`), sino si quien mira ve la agenda de todos (`can(me, 'wholeAgenda')`, el dueño y recepción) y si hay más de una agenda.

## Decisiones (13 de diciembre de 2026)

- **Vista por defecto:** la grilla cuando quien mira tiene `wholeAgenda` y hay 3 agendas o más (miembros activos que atienden); con menos, la lista. Cada uno la cambia con "Lista | Grilla" y la elección queda en ese equipo (`localStorage`). Quien trabaja solo no ve ningún cambio.
- **Filas de 30 minutos:** una línea cada media hora y cada reserva puesta exacta al minuto, así una peluquería que corta cada 15 minutos también se lee bien.
- **Las canceladas no aparecen en la grilla:** no ocupan la hora. Siguen en la lista.
- **El profesional no ve la grilla:** tiene una sola columna, que es la lista.

## Cómo se ve

- "Lista | Grilla" junto a la fecha. En la grilla no está el filtro de profesionales o canchas: las columnas lo reemplazan. La navegación por días (flechas, fecha, "Hoy") es la misma.
- **Columnas:** las agendas activas que atienden, en el orden de Equipo, con el nombre arriba (fijo al desplazar). Un texto nuevo que nombre a quien atiende va en el vocabulario del rubro (`lib/vocabulary.ts`), como el resto del panel.
- **Filas:** de la primera apertura al último cierre del día entre todas las agendas (como `todayHours`). Una reserva fuera de ese rango (una hora cambiada después, un horario recortado) lo estira: nunca queda escondida. Un día en que nadie atiende y sin reservas dice que el negocio no atiende ese día.
- **Celdas:** libre en blanco; cerrado, almuerzo o bloqueo en gris rayado (el bloqueo con su motivo); la reserva como un bloque con la hora (`time`), el servicio o arriendo y el cliente. Por pagar con borde punteado (como la franja de `/pago`), completada o jugada atenuada, "No se presentó" marcada.
- **Tocar una reserva** abre su tarjeta, la misma de la lista, en un diálogo con sus acciones (Completada o Jugada, No se presentó, Cancelar, Confirmar sin pago). Tocar una celda libre no hace nada por ahora.
- **Hoy:** una línea en la hora actual y, al abrir, la grilla baja hasta ella. Se refresca como la lista (cada 30 segundos y con "Actualizar").
- **En el celular:** 10 columnas no caben en 280 px. La grilla va dentro de un contenedor que se desliza de lado (la página no se ensancha, como `ChipRow`), con la columna de horas y los nombres fijos y cada columna encajando al soltar (`scroll-snap`). Cada columna mide al menos unos 7 rem: en un teléfono se ven dos o tres.

## Datos

`GET /agenda` ya trae las reservas del día con su miembro, pero no el horario ni los bloqueos de cada agenda, que hacen falta para pintar lo cerrado. Ruta nueva:

```
GET /agenda/grid?date=YYYY-MM-DD

{
  range: { start, end },              // de la primera apertura al último cierre, estirado por las reservas
  members: [{
    id, displayName,
    spans:  [{ start, end }],         // horario del día sin el almuerzo (workingSpans)
    blocks: [{ start, end, reason }]  // suyos y de todo el negocio, recortados al día
  }],
  bookings: [...]                     // lo mismo que GET /agenda, sin las canceladas
}
```

- El rango se calcula en el backend, con la misma regla que `todayHours`, para que el panel solo dibuje.
- El horario y el almuerzo salen de `workingSpans` de `AvailabilityService`: la grilla muestra cerrado exactamente lo que la página pública no ofrece.
- Con `wholeAgenda`, todas las agendas activas que atienden; un profesional recibe solo la suya (`scopeMemberId`), aunque el panel no le muestre la grilla. `businessId` de la membresía, como siempre.
- Fechas en UTC en la respuesta; el panel las convierte con la zona del negocio.

## PR

Cada uno se despliega solo y deja todo funcionando.

1. **Backend: `GET /agenda/grid` (hecho).** La ruta, el rango y lo cerrado (`gridDay` en `agenda/agenda-grid.ts`, pura, y `AgendaService.grid`). Las columnas son quienes atienden y están activos, más cualquiera con reservas ese día (uno desactivado con reservas pendientes), para que ninguna quede fuera. Pruebas en `agenda-grid.spec.ts` y `agenda-grid.int-spec.ts`: almuerzo, bloqueo propio y de todo el negocio, bloqueo que empieza el día anterior, día cerrado, reserva fuera del horario que estira el rango, canceladas fuera, el profesional solo con la suya, recepción con todas y un negocio ajeno. Se suma a `PANEL_ROUTES` en `api-isolation.spec.ts` (`other`, `staff`, `reception`). No cambia nada visible.
2. **Panel: la tarjeta de la reserva como componente (hecho).** `renderBooking` de `dashboard/agenda/page.tsx` pasó a `AgendaBookingCard` (`components/AgendaBookingCard.tsx`), sin cambiar lo que se ve; lo que hacen sus botones y los diálogos de Completada y Cancelar, a `useBookingActions` (`components/useBookingActions.tsx`: la pantalla pone `dialogs` una vez y le pasa `actions` a cada tarjeta), y `paymentLine`, `isUnpaid` y la zona horaria a `lib/agenda.ts`. Así la grilla reutiliza la misma tarjeta y la página de la Agenda bajó de 714 a 435 líneas. Lo cubren las e2e que ya pasan por la Agenda (`agenda-today`, `agenda-payments`, `completed-notice`, `photo-drafts`, `staff-panel`, `reception-panel`, `mobile-viewports`).
3. **Panel: la grilla en solo lectura (hecho).** "Lista | Grilla" junto a la fecha para quien tiene `wholeAgenda` y más de una agenda (por ahora la lista por defecto para todos), columnas, filas, reservas en su lugar y lo cerrado (`AgendaGrid` en `components/AgendaGrid.tsx`: posiciones absolutas, 48 px por media hora, sin un elemento por celda vacía; lo cerrado es lo que no cubre ningún tramo de `spans`). Ya dentro de su contenedor con desplazamiento lateral, para no romper los 280 px, aunque todavía sin columnas fijas ni encaje. E2e `agenda-grid.spec.ts` con un negocio de canchas propio (columnas, posición de una reserva, almuerzo y bloqueo en gris, canceladas fuera) y la grilla en `mobile-viewports.spec.ts` (sin desplazamiento de la página).
4. **Panel: acciones desde la grilla (hecho).** Cada reserva de la grilla es un botón que abre `AgendaBookingCard` en `BookingSheet` (`components/BookingSheet.tsx`: desde abajo en el celular, centrado desde `sm`, con "Cerrar", Esc o tocando fuera); los diálogos de Completada y Cancelar se abren encima. La página guarda qué reserva está abierta y la busca en cada carga: al cambiarla se ve cómo quedó y, si sale de la grilla (cancelada), el panel se cierra solo. En la grilla, las fotos guardadas se cuentan sobre sus reservas. E2e: cancelar y marcar "Jugada" desde la grilla.
5. **Panel: la grilla en el celular y a todo el ancho (hecho).** La grilla se desliza dentro de su caja también hacia abajo (como mucho el 75% del alto de la pantalla), con la columna de horas y la fila de nombres fijas (`sticky`); la caja interior mide lo que sus columnas (7rem como mínimo cada una), porque si midiera solo el ancho de la caja lo fijo se iría con el desplazamiento. En una pantalla táctil, al soltar, la primera columna encaja junto a las horas (`scroll-snap` con `scroll-pl` del ancho de esa columna). Desde `lg` se sale de la columna angosta del panel hasta lo que necesitan sus columnas (10rem por agenda), sin pasar del ancho de la pantalla (como `WIDE_SECTION` de `ServicePicker`): con 10 canchas se ven todas en un computador (decidido el 13 de diciembre de 2026). La tarjeta abierta desde la grilla, dentro de la pantalla. `mobile-viewports.spec.ts` en Chromium y WebKit, a 280, 320, 360 y 412 px y de lado.
6. **Panel: hoy y vista por defecto (hecho).** Hoy, una línea roja en la hora actual en cada columna, con la hora en la columna de las horas (`data-now`, bajo las reservas: no tapa una que está pasando), que avanza con la recarga de cada 30 segundos; al abrir el día la grilla baja hasta ella (una vez por día, así la recarga no mueve a quien se desplazó). Sin elección, la grilla parte con 3 agendas o más (`GRID_DEFAULT_FROM`) y con menos la lista; tocar "Lista" o "Grilla" queda en ese equipo (`localStorage`, `reservahoy.agendaView`). Quien ve la agenda de todos carga el día recién con la lista de quienes atienden, para no mostrar la lista y enseguida la grilla. E2e en `agenda-grid.spec.ts`: 3 canchas abren en la grilla, la elección sobrevive a recargar, la línea a su hora con el reloj del navegador fijo (`page.clock`) y la peluquería demo (2 profesionales) en la lista. La Agenda quedó descrita en `CLAUDE.md`.

Más adelante, fuera de este plan: crear una reserva tocando una celda libre (necesita crear reservas desde el panel, punto 3 de "Fuera del rubro"), la grilla de una sola agenda por semana y arrastrar una reserva a otra hora o cancha.

## Riesgos

- La grilla depende de la ruta del PR 1, que entra antes. Si la ruta falla, la grilla muestra el error y la lista sigue funcionando.
- Muchas reservas en un día (10 canchas, 14 horas): la respuesta sigue siendo un solo día, como `GET /agenda`, y la grilla se dibuja con posiciones absolutas, sin un elemento por celda vacía.
- Reservas que se tocan o se pisan en la misma columna no deberían existir (`booking_no_overlap`), pero una reserva que termina justo cuando empieza otra debe verse como dos bloques separados (un borde entre ellas).
