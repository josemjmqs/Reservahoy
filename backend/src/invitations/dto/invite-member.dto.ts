import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsOptional, MaxLength } from 'class-validator';

// Los roles con que se puede invitar: dueño (acceso a todo) o recepción (la
// agenda y los bloqueos de todos). Un profesional no se invita con su rol: hoy
// quien atiende y acepta queda como dueño
export const INVITE_ROLES = ['OWNER', 'RECEPTION'] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];

export class InviteMemberDto {
  // Los correos se normalizan como en el registro y el login
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail({}, { message: 'Escribe un correo válido' })
  @MaxLength(254)
  email: string;

  // Opcional para que un panel anterior siga funcionando: sin él, dueño
  @IsOptional()
  @IsIn(INVITE_ROLES, { message: 'Elige si entra como dueño o recepción' })
  role?: InviteRole;
}
