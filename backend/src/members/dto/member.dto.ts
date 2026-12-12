import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  MinLength,
  ValidateIf,
} from 'class-validator';

// bookable: si recibe reservas. Uno no reservable (el dueño de unas canchas,
// un encargado) no aparece en la página pública; se puede omitir, pero no null
export class CreateMemberDto {
  @IsString()
  @MinLength(2)
  displayName: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  serviceIds?: string[];

  @ValidateIf((_, v) => v !== undefined)
  @IsBoolean()
  bookable?: boolean;
}

export class UpdateMemberDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  displayName?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  serviceIds?: string[];

  @ValidateIf((_, v) => v !== undefined)
  @IsBoolean()
  bookable?: boolean;
}
