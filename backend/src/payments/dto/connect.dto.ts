import { IsString, Length, Matches } from 'class-validator';

// Lo que Mercado Pago devuelve en la dirección de vuelta
export class ConnectDto {
  @IsString()
  @Length(1, 300)
  code!: string;

  // newToken(): 64 caracteres hexadecimales
  @IsString()
  @Matches(/^[0-9a-f]{64}$/, { message: 'La conexión no es válida' })
  state!: string;
}
