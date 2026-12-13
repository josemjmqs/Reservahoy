import { IsISO8601, Matches, IsOptional, IsString } from 'class-validator';

// La forma (YYYY-MM-DD) la revisa Matches; IsISO8601 estricto revisa que el
// día exista (2026-02-30 o 2026-13-01 tienen buena forma, pero luxon los
// convertía en una fecha inválida y Prisma respondía 500)
const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

export class ListAgendaDto {
  @Matches(DATE_SHAPE, { message: 'from debe tener formato YYYY-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'from no es una fecha válida' })
  from: string;

  @Matches(DATE_SHAPE, { message: 'to debe tener formato YYYY-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'to no es una fecha válida' })
  to: string;

  @IsOptional()
  @IsString()
  memberId?: string;
}

export class NextAgendaDto {
  @IsOptional()
  @IsString()
  memberId?: string;
}

export class GridAgendaDto {
  @Matches(DATE_SHAPE, { message: 'date debe tener formato YYYY-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'date no es una fecha válida' })
  date: string;
}
