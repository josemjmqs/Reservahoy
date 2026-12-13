# Plan: horario pasada la medianoche

Hoy la apertura y el cierre de un día van en el mismo día (`opensAt < closesAt`), así que no se puede cerrar a las 00:00 ni a la 01:00, y en las canchas la franja de 21:00 a 00:00 es la más pedida. Es el punto 1 de "Fuera del rubro" en `docs/tipos-de-negocio.md`.

No es de canchas: sirve igual a un bar o a un turno de noche. Por eso no pregunta por el rubro, sino por el horario.

## Decisiones (13 de diciembre de 2026)

- **La noche es del día en que abre (la "jornada").** Si una cancha atiende el lunes de 20:00 a 01:00, la hora de las 00:00 se ofrece y se reserva en el lunes, y la Agenda y la grilla del lunes llegan hasta la 01:00. El cliente reserva "el lunes en la noche" donde lo busca. Fuera de eso (el correo, la página de la reserva, la tarjeta de la Agenda) se dice la fecha real: martes, 00:00.
- **El cierre del día siguiente llega hasta las 06:00** (`NEXT_DAY_CLOSE_MAX`): cubre canchas, bares y turnos de noche, y un cierre más tarde se rechaza en vez de leerse como una jornada de 20 horas por un error al elegir la hora.
- **Sin campo nuevo en la base:** un cierre que no es posterior a la apertura es del día siguiente ("20:00 a 01:00"; con las dos iguales, 24 horas). En el panel lo dirá el `TimePicker` del cierre (PR 2), sin una casilla más en cada día.

## Reglas

- `dayHoursError` (API) y `dayError` (panel), iguales (`shared-rules.spec.ts`): el cierre es posterior a la apertura o, si es del día siguiente, hasta las 06:00. El almuerzo se mide en minutos desde la apertura, así que puede ser después de la medianoche o cruzarla, siempre dentro del horario.
- `weekHoursError` (API) y `weekError` (panel), iguales: una jornada que pasa la medianoche termina antes de que abra la del día siguiente (si no, las dos ofrecerían las mismas horas). "El lunes cierra a las 05:00 del día siguiente, después de que abre el martes".
- Las horas reales de una jornada salen de `workingIntervals` (`availability/compute-slots.ts`): una hora anterior a la apertura es del día siguiente. Cada hora se arma en la zona del negocio, así una jornada que pasa la medianoche del cambio de horario (en Chile, a medianoche) sigue cerrando a las 02:00 del reloj, con una hora más o una menos esa noche.
- Un día de la Agenda (lista y grilla) va del último cierre de madrugada del día anterior al del día mismo (`agendaRange` de `agenda/agenda-day.ts`, con los horarios de todo el negocio); sin horarios así, de 00:00 a 00:00, como siempre.

## PR

Cada uno se despliega solo y deja todo funcionando.

1. **Backend y reglas (hecho).** Las reglas de arriba en la API y en el panel (que ya avisa con ellas antes de guardar); `computeSlots` y `findMemberSlots` con la jornada (las reservas y bloqueos se buscan en lo que dura, no en el día calendario); reservar una hora de madrugada (`BookingsService.create` prueba la jornada de ese día y, antes de las 06:00, la del día anterior); "Hoy atiende de 20:00 a 01:00" y los días cerrados (`dailyHours`, con el último cierre por hora real y un bloqueo que cubre toda la jornada); y la Agenda (`GET /agenda` y `GET /agenda/grid`) con el día de la jornada. Pruebas: `set-working-hours.dto.spec.ts`, `compute-slots.spec.ts` (también la noche del cambio de horario), `agenda-day.spec.ts`, `agenda-grid.spec.ts`, `shared-rules.spec.ts` y `overnight.int-spec.ts` (contra la base: horas, reserva, Agenda, grilla y guardar el horario), y la e2e `overnight-hours.spec.ts`. Desde aquí el dueño ya puede guardar "20:00 a 01:00" con el `TimePicker` de siempre, aunque todavía sin la marca del día siguiente.
2. **Panel: el cierre del día siguiente en el Horario y "Hoy" en la Agenda (hecho).** El `TimePicker` del cierre (con `opensAt`) muestra las 24 horas y, debajo, "Del día siguiente" con 00 a 06; elegido, el panel y el campo dicen "01:00 del día siguiente" (también para el profesional, que lo ve en solo lectura). Una hora de las 24 que no es posterior a la apertura también se lee así, y el campo lo dice: no se desactivan horas, porque quien cambia primero el cierre y después la apertura quedaría trabado sin saber por qué; lo que no vale lo sigue avisando `dayError` al guardar. En la Agenda, entre la medianoche y el último cierre de madrugada "Hoy" sigue siendo el día anterior, y la línea de la hora actual de la grilla con él: el panel pide `GET /agenda/day-starts` (la hora en que empieza cada día de la semana, `dayStartTime`, con los horarios de todo el negocio, para cualquier miembro) y calcula el día con `agendaToday` (`lib/agenda-day.ts`, en la zona del negocio y no la del navegador), antes de cargar la agenda. Pruebas: `shared-rules.spec.ts` (`agendaToday` cae siempre dentro de `agendaRange`, cada 10 minutos de una semana común y de las dos del cambio de horario), `overnight.int-spec.ts`, `api-isolation.spec.ts` y las e2e `overnight-hours.spec.ts` (la fila del día siguiente, el campo, y la Agenda a las 00:30 y a la 01:00) y `mobile-viewports.spec.ts` (el panel del cierre en cada ancho y de lado).
3. **Página pública: la madrugada en la lista de horas.** Antes de las horas después de la medianoche, un separador "Madrugada del martes" (son del lunes, pero la fecha real es otra), en los dos estilos. Por decidir: entre la medianoche y el cierre, "Hoy" en la página pública ya es el martes y las horas que quedan de la jornada del lunes no se ven.
   Arreglo aparte: los enlaces a la Agenda de los correos a los miembros y del aviso push (`?date=`) llevaban la fecha real, y una reserva de las 00:30 del martes, en la jornada del lunes, abría el martes, donde no aparece. Ahora llevan el día de la Agenda (`agendaDate` de `agenda-day.ts`, con `businessHours`), que calculan quienes los mandan (`BookingsService.notifyStaff` y `ChargesService`); el texto sigue con la fecha real. Pruebas: `agenda-day.spec.ts` (siempre dentro de `agendaRange`), `notify-staff.int-spec.ts`, `push.spec.ts` y `notifications.service.spec.ts`.
4. **Bloqueos de día completo.** Un bloqueo de "todo el lunes" va de 00:00 a 00:00 y no tapa la madrugada de su jornada (de 00:00 a 01:00 del martes sigue abierto). Por decidir: que el día completo cubra la jornada, o avisarlo en Bloqueos.

## Riesgos


- Dónde empieza un día de la Agenda depende de los horarios de todo el negocio: si una cancha cierra el lunes a las 04:00 y otra abre el martes a las 03:00, una reserva de esa otra a las 03:30 del martes se vería en el lunes. Es un caso raro (el horario de una misma agenda no lo permite: `weekHoursError`), y no se pierde: está en uno de los dos días.
- Un horario guardado antes de este cambio nunca tiene el cierre antes de la apertura, así que nada cambia para los negocios que ya existen.
