import { BusinessKind, PublicStyle } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { CANCEL_NOTICE_OPTIONS } from '../../bookings/cancel-notice';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// Vacío o solo espacios = null (borra el dato)
const emptyToNull = ({ value }: { value: unknown }) => {
  const v = trim({ value });
  return v === '' ? null : v;
};

// Instagram: se guarda solo el usuario, sin @ y en minúsculas (Instagram no
// distingue mayúsculas). Acepta "@usuario", "usuario" o el enlace del perfil
// tal como lo copia la app ("https://www.instagram.com/usuario/?igsh=...")
const PROFILE_URL =
  /^(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/([^/?#]+)\/?(?:[?#].*)?$/i;
const instagramHandle = ({ value }: { value: unknown }) => {
  const v = emptyToNull({ value });
  if (typeof v !== 'string') return v;
  const profile = PROFILE_URL.exec(v);
  return (profile ? profile[1] : v.replace(/^@/, '')).toLowerCase();
};

export class UpdateBusinessDto {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  name?: string;

  // Teléfono que ven los clientes. Vacío o null lo borra
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Matches(/^\+?[0-9 ()-]{8,20}$/, {
    message:
      'El teléfono solo puede tener números, espacios, +, - y paréntesis',
  })
  phone?: string | null;

  // Color de marca de la página pública ("#rrggbb", se guarda en minúsculas).
  // Vacío o null vuelve al color de Reservahoy
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    const v = emptyToNull({ value });
    return typeof v === 'string' ? v.toLowerCase() : v;
  })
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Matches(/^#[0-9a-f]{6}$/, {
    message: 'El color debe tener el formato #RRGGBB',
  })
  brandColor?: string | null;

  // Dirección que ven los clientes, con un enlace a Google Maps armado con
  // este texto. Una sola línea. Vacía o null la borra
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MinLength(5)
  @MaxLength(150)
  @Matches(/^[^\r\n<>]*$/, {
    message: 'La dirección debe ser una sola línea, sin < ni >',
  })
  address?: string | null;

  // Usuario de Instagram que ven los clientes en la página pública, con un
  // enlace a su perfil. Las reglas de Instagram: hasta 30 letras, números,
  // puntos y guiones bajos, sin empezar ni terminar con punto ni dos seguidos.
  // Vacío o null lo borra
  @IsOptional()
  @Transform(instagramHandle)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @Matches(/^(?!\.)(?!.*\.\.)[a-z0-9._]{1,30}(?<!\.)$/, {
    message:
      'Escribe tu usuario de Instagram (letras, números, puntos y guiones bajos) o el enlace de tu perfil',
  })
  instagram?: string | null;

  // Estilo de la página pública: CLASSIC, SHOWCASE ("Vitrina") o COVER
  // ("Portada"). Se puede
  // omitir, pero no mandar null (IsOptional lo dejaría pasar y no se puede borrar)
  @ValidateIf((_, v) => v !== undefined)
  @IsEnum(PublicStyle, { message: 'Estilo de página desconocido' })
  publicStyle?: PublicStyle;

  // Rubro del negocio: los textos y las funciones de su rubro (kindFeatures).
  // Se puede omitir, pero no mandar null
  @ValidateIf((_, v) => v !== undefined)
  @IsEnum(BusinessKind, { message: 'Rubro desconocido' })
  kind?: BusinessKind;

  // Porcentaje que el cliente paga al reservar. null = se paga en el local
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsInt({ message: 'El porcentaje debe ser un número entero' })
  @Min(10, { message: 'El abono mínimo es 10 %' })
  @Max(100, { message: 'El porcentaje no puede pasar de 100 %' })
  depositPercent?: number | null;

  // Política de devolución que ve el cliente antes de pagar. Vacía la borra
  @IsOptional()
  @Transform(emptyToNull)
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @MaxLength(500)
  paymentPolicy?: string | null;

  // Hasta cuántos minutos antes el cliente puede cancelar con su enlace: una
  // de las opciones de Ajustes (CANCEL_NOTICE_OPTIONS); null, solo hablando
  // con el negocio (docs/plan-cancelacion.md)
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsIn(CANCEL_NOTICE_OPTIONS.filter((m) => m !== null), {
    message: 'Plazo para cancelar no válido',
  })
  cancelNoticeMinutes?: number | null;
}
