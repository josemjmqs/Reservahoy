import { Transform } from 'class-transformer';
import { IsEmail, MaxLength } from 'class-validator';

export class LookupCustomerDto {
  // Normalizado como al reservar (trim + minúsculas)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email: string;
}
