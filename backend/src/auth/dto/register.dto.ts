import { BusinessKind } from '@prisma/client';
import {
  IsEmail,
  IsEnum,
  IsNotIn,
  IsString,
  Matches,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { DEMO_SLUGS } from '../../business/demos';

const RESERVED_SLUGS = [
  'login',
  'register',
  'dashboard',
  'reserva',
  'api',
  'admin',
  'forgot-password',
  'reset-password',
  'verify-email',
  'privacidad',
  'terminos',
  'invitacion',
  'pago',
  // el enlace de un pedido (/pedido/[token]) y, por si se usan después, la
  // lista de pedidos y de productos (docs/plan-productos.md, 3d)
  'pedido',
  'pedidos',
  'productos',
  // las demos de cada rubro (prisma/demos.mts) se crean directo en la base
  ...Object.values(DEMO_SLUGS),
];

export class RegisterDto {
  @IsString()
  @MinLength(2)
  name: string;

  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(8)
  password: string;

  @IsString()
  @MinLength(2)
  businessName: string;

  @IsString()
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'El slug solo puede tener minúsculas, números y guiones',
  })
  @IsNotIn(RESERVED_SLUGS, { message: 'Ese slug no está disponible' })
  slug: string;

  // Rubro del negocio. Opcional para que un frontend anterior siga registrando
  // mientras se despliega (queda en OTHER), pero no null
  @ValidateIf((_, v) => v !== undefined)
  @IsEnum(BusinessKind, { message: 'Rubro desconocido' })
  kind?: BusinessKind;
}
