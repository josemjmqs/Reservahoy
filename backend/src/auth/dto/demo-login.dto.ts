import { IsIn, IsOptional } from 'class-validator';
import { DEMO_KINDS, type DemoKind } from '../../business/demos';

// Con qué cuenta de qué demo se entra: la del dueño o la otra (un profesional;
// en canchas, recepción), del rubro elegido
export class DemoLoginDto {
  @IsIn(['owner', 'staff'])
  role: 'owner' | 'staff';

  // Opcional para que un panel anterior siga entrando: sin él, la peluquería
  @IsOptional()
  @IsIn(DEMO_KINDS)
  kind?: DemoKind;
}
