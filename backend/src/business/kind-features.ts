import type { BusinessKind } from '@prisma/client';

// Lo que cambia en el funcionamiento según el rubro (docs/tipos-de-negocio.md,
// "Funciones de cada rubro"). A diferencia de kindDefaults, no es un ajuste
// que el dueño cambie: vale mientras el negocio sea de ese rubro. El código
// pregunta por la función (kindFeatures(kind).completedEmail), nunca por el
// rubro suelto. La copia del panel está en frontend/src/lib/business-kind.ts
// (iguales: shared-rules.spec.ts)
export interface KindFeatures {
  // Correo al cliente al completar ("servicio listo"). En canchas no: al
  // terminar el arriendo el cliente ya se fue, no hay nada que avisarle
  completedEmail: boolean;
  // Si se puede invitar al panel a quien atiende. En canchas quien atiende es
  // una cancha, que no entra al panel (sí las personas con acceso)
  inviteBookable: boolean;
  // Duración total del servicio (totalMin/totalMaxMin, informativa: cuando el
  // cliente deja algo y vuelve). En canchas no: el arriendo dura lo que se
  // juega, así que tiene una sola duración, la que ocupa la cancha
  totalDuration: boolean;
  // Si quien atiende y se agrega parte con el horario de los que ya atienden
  // (el del primero activo que tenga horario; después se cambia en Horario).
  // En canchas sí: suelen abrir todas a la misma hora, y una cancha sin
  // horario no se puede arrendar
  copyHoursToNew: boolean;
  // Si al editar se puede pasar a alguien de quienes atienden a quienes no (y
  // al revés). En canchas no: una persona no se vuelve cancha ni una cancha
  // persona. Una anotada en el bloque equivocado se elimina (si nunca tuvo
  // cuenta ni reservas: MembersService.remove) y se agrega en el suyo
  changeBookable: boolean;
}

const DEFAULTS: KindFeatures = {
  completedEmail: true,
  inviteBookable: true,
  totalDuration: true,
  copyHoursToNew: false,
  changeBookable: true,
};

const BY_KIND: Partial<Record<BusinessKind, Partial<KindFeatures>>> = {
  COURTS: {
    completedEmail: false,
    inviteBookable: false,
    totalDuration: false,
    copyHoursToNew: true,
    changeBookable: false,
  },
};

export function kindFeatures(
  kind: BusinessKind | null | undefined,
): KindFeatures {
  return { ...DEFAULTS, ...(kind && BY_KIND[kind]) };
}
