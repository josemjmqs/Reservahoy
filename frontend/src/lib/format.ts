// Mayúscula solo al inicio ("Lunes, 16 de noviembre"): la clase `capitalize`
// de CSS la pone en cada palabra ("Lunes, 16 De Noviembre")
export const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Duración legible: días si es exacta en días, si no horas y minutos
// (90 -> "1 h 30 min", 120 -> "2 h", 45 -> "45 min")
export function formatTotal(min: number): string {
  if (min % 1440 === 0) {
    const d = min / 1440;
    return d === 1 ? '1 día' : `${d} días`;
  }
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

// Hora en formato de 24 horas ("13:45"), en la zona del negocio. Sin
// `hourCycle`, es-CL da "01:45 p. m."
export function formatTime(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleTimeString('es-CL', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone,
  });
}

// Duración total como rango: con la misma unidad, una sola vez ("2 a 3 días",
// "30 a 45 min", "1 a 2 h"); si no, cada extremo con la suya ("12 h a 2 días")
export function formatTotalRange(min: number, max?: number | null): string {
  if (!max || max === min) return formatTotal(min);
  if (min % 1440 === 0 && max % 1440 === 0) {
    return `${min / 1440} a ${max / 1440} días`;
  }
  if (max < 60) return `${min} a ${max} min`;
  if (min >= 60 && min % 60 === 0 && max % 60 === 0 && max % 1440 !== 0) {
    return `${min / 60} a ${max / 60} h`;
  }
  return `${formatTotal(min)} a ${formatTotal(max)}`;
}

type ServiceDuration = {
  durationMin: number;
  totalMin: number | null;
  totalMaxMin?: number | null;
};

// Si el servicio dura más que la atención (el cliente deja algo y vuelve)
export function hasLongerTotal(s: ServiceDuration): boolean {
  return Boolean(s.totalMaxMin || (s.totalMin && s.totalMin !== s.durationMin));
}

// Duración que se muestra al cliente en la página pública
export function publicDuration(s: ServiceDuration): string {
  return hasLongerTotal(s) && s.totalMin
    ? formatTotalRange(s.totalMin, s.totalMaxMin)
    : formatTotal(s.durationMin);
}
