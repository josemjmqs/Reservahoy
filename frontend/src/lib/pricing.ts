// Precio de Reservahoy (portada `#precio` y `/terminos#precio`). Es un
// compromiso: los negocios creados hasta FOUNDERS_UNTIL (incluido, hora de
// Chile) son fundadores y nunca pagan por las funciones que existan el día en
// que empiece el cobro; los creados después pagarán FUTURE_MONTHLY_PRICE al mes
// con hasta INCLUDED_AGENDAS agendas y EXTRA_AGENDA_PRICE por cada agenda más,
// cuando se cobre, avisado por correo con 30 días de anticipación. Una agenda
// es un miembro activo que atiende (`Member.bookable`): un profesional o una
// cancha; quien solo administra o atiende la recepción no cuenta.
export const FUTURE_MONTHLY_PRICE = 3000;
export const INCLUDED_AGENDAS = 3;
export const EXTRA_AGENDA_PRICE = 1000;
export const FOUNDERS_UNTIL = "9 de diciembre de 2026";

