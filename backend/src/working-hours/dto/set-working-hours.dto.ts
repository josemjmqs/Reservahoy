import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
  IsOptional,
  IsString,
} from 'class-validator';
import {
  closesNextDay,
  jornadaMinutes,
  minutesFromOpen,
  NEXT_DAY_CLOSE_MAX,
} from '../overnight';

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

// Hay descanso si viene cualquiera de los dos: entonces ambos son obligatorios
const hasBreak = (d: DayHoursDto) =>
  d.breakStartsAt != null || d.breakEndsAt != null;

export class DayHoursDto {
  @IsInt()
  @Min(0)
  @Max(6)
  weekday: number;

  @Matches(TIME, { message: 'opensAt debe tener formato HH:MM' })
  opensAt: string;

  @Matches(TIME, { message: 'closesAt debe tener formato HH:MM' })
  closesAt: string;

  // Descanso opcional (almuerzo): null o ausente los dos para no tener
  @ValidateIf(hasBreak)
  @Matches(TIME, { message: 'breakStartsAt debe tener formato HH:MM' })
  breakStartsAt?: string | null;

  @ValidateIf(hasBreak)
  @Matches(TIME, { message: 'breakEndsAt debe tener formato HH:MM' })
  breakEndsAt?: string | null;
}

// Reglas entre campos de un día (las horas HH:MM se comparan como texto). El
// cierre es posterior a la apertura o, si no, del día siguiente hasta las
// NEXT_DAY_CLOSE_MAX (overnight.ts). El almuerzo queda dentro del horario, que
// puede pasar la medianoche, y los dos tramos que deja, la mañana y la tarde,
// no se solapan ni quedan vacíos. Devuelve el error o null. El panel avisa con
// la misma regla (dayError, frontend/src/lib/hours.ts), lo revisa
// shared-rules.spec.ts
export function dayHoursError(d: DayHoursDto): string | null {
  if (closesNextDay(d.opensAt, d.closesAt) && d.closesAt > NEXT_DAY_CLOSE_MAX) {
    return `El cierre debe ser después de la apertura o, si es del día siguiente, hasta las ${NEXT_DAY_CLOSE_MAX}`;
  }
  if (!hasBreak(d)) return null;
  if (!d.breakStartsAt || !d.breakEndsAt) {
    return 'El almuerzo necesita hora de inicio y de término';
  }
  // Minutos desde la apertura: un almuerzo puede ser después de la medianoche
  const close = jornadaMinutes(d.opensAt, d.closesAt);
  const start = minutesFromOpen(d.opensAt, d.breakStartsAt);
  const end = minutesFromOpen(d.opensAt, d.breakEndsAt);
  if (start === 0 || start >= close || end === 0 || end >= close) {
    return 'El almuerzo debe quedar dentro del horario, después de abrir y antes de cerrar';
  }
  if (start >= end) {
    return 'El almuerzo debe empezar antes de terminar';
  }
  return null;
}

const WEEKDAY_NAMES = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];

// Reglas entre días: una jornada que pasa la medianoche termina antes de que
// abra la del día siguiente (si no, las dos ofrecerían las mismas horas). El
// panel usa la misma regla (weekError), lo revisa shared-rules.spec.ts
export function weekHoursError(
  days: Pick<DayHoursDto, 'weekday' | 'opensAt' | 'closesAt'>[],
): string | null {
  for (const d of days) {
    if (!closesNextDay(d.opensAt, d.closesAt)) continue;
    const next = days.find((n) => n.weekday === (d.weekday + 1) % 7);
    if (next && next.opensAt < d.closesAt) {
      return `El ${WEEKDAY_NAMES[d.weekday]} cierra a las ${d.closesAt} del día siguiente, después de que abre el ${WEEKDAY_NAMES[next.weekday]}`;
    }
  }
  return null;
}

export class SetWorkingHoursDto {
  @IsArray()
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => DayHoursDto)
  days: DayHoursDto[];

  @IsOptional()
  @IsString()
  memberId?: string;
}
