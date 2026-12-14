import { IsString, MaxLength } from 'class-validator';

// Cuántos dígitos pide lo revisa el servicio (phoneKey, MIN_PHONE_DIGITS)
export class LookupCustomerByPhoneDto {
  @IsString()
  @MaxLength(40)
  phone: string;
}
