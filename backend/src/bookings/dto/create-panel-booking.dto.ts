import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsEmail,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { MAX_SERVICES_PER_BOOKING } from '../../availability/booking-limits';

// Sin espacios a los lados; vacío cuenta como no enviado
const optionalText = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || undefined : value;

// Una reserva anotada desde el panel (docs/plan-reservas-panel.md): la que
// llegó por WhatsApp, por teléfono o en el mostrador
export class CreatePanelBookingDto {
  // Uno o más servicios, en el orden en que se hacen
  @IsArray()
  @ArrayNotEmpty({ message: 'Elige al menos un servicio' })
  @ArrayMaxSize(MAX_SERVICES_PER_BOOKING, {
    message: `Puedes elegir hasta ${MAX_SERVICES_PER_BOOKING} servicios por reserva`,
  })
  @IsString({ each: true })
  serviceIds: string[];

  // A quién: el dueño y recepción lo eligen; el profesional reserva para sí
  // (puede omitirlo)
  @IsOptional()
  @IsString()
  memberId?: string;

  @IsISO8601()
  startsAt: string; // una de las horas libres de esa agenda

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(2, { message: 'Escribe el nombre del cliente' })
  @MaxLength(100)
  name: string;

  // Opcional: quien reserva por teléfono muchas veces no lo da. Con él, se le
  // manda la confirmación con su enlace
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() || undefined : value,
  )
  @IsOptional()
  @IsEmail({}, { message: 'El correo no es válido' })
  email?: string;

  @Transform(optionalText)
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @Transform(optionalText)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
