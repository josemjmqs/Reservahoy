import { IsOptional, IsString } from 'class-validator';

// GET /working-hours?memberId=...: sin DTO, un memberId repetido en la URL
// llegaba como lista, la ValidationPipe la juntaba en "a,b" y respondía 404
// (profesional no encontrado) en vez de decir que la consulta está mal
export class WorkingHoursQueryDto {
  @IsOptional()
  @IsString()
  memberId?: string;
}
