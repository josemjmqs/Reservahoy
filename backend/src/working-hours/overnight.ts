// Horario pasada la medianoche (docs/plan-medianoche.md): un cierre que no es
// posterior a la apertura es del día siguiente ("18:00 a 01:00"), hasta las
// NEXT_DAY_CLOSE_MAX. No hay campo aparte en la base: el horario de un día es
// su "jornada", de la apertura al cierre, aunque termine el día siguiente. Las
// horas HH:MM se comparan como texto. Las mismas reglas están en el panel
// (frontend/src/lib/hours.ts), lo revisa shared-rules.spec.ts

export const NEXT_DAY_CLOSE_MAX = '06:00';

const DAY = 24 * 60;

// El cierre es del día siguiente (con apertura y cierre iguales, la jornada
// dura 24 horas)
export const closesNextDay = (opensAt: string, closesAt: string) =>
  closesAt <= opensAt;

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

// Minutos desde la apertura hasta `time`, contando que lo anterior a la
// apertura es del día siguiente (0 = la apertura)
export const minutesFromOpen = (opensAt: string, time: string) =>
  (toMin(time) - toMin(opensAt) + DAY) % DAY;

// Lo que dura la jornada en minutos (hasta 24 horas)
export const jornadaMinutes = (opensAt: string, closesAt: string) =>
  minutesFromOpen(opensAt, closesAt) || DAY;
