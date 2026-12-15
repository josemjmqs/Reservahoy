// Precio de Reservahoy (portada `#precio` y `/terminos#precio`). Es un
// compromiso: FUTURE_MONTHLY_PRICE al mes con hasta INCLUDED_AGENDAS agendas y
// EXTRA_AGENDA_PRICE por cada agenda más. Un negocio nuevo tiene TRIAL_WEEKS
// semanas de prueba sin cobro desde que se crea; a los creados hasta el 15 de
// diciembre de 2026 se les avisa por correo con 30 días de anticipación antes
// de cobrarles. El sitio no habla de los negocios creados antes del 9 de
// diciembre de 2026: su precio lo conversa el dueño con cada uno. Una agenda
// es un miembro activo que atiende (`Member.bookable`): un profesional o una
// cancha; quien solo administra o atiende la recepción no cuenta.
export const FUTURE_MONTHLY_PRICE = 3000;
export const INCLUDED_AGENDAS = 3;
export const EXTRA_AGENDA_PRICE = 1000;

export const TRIAL_WEEKS = 2;
