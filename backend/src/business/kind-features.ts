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
}

const DEFAULTS: KindFeatures = { completedEmail: true, inviteBookable: true };

const BY_KIND: Partial<Record<BusinessKind, Partial<KindFeatures>>> = {
  COURTS: { completedEmail: false, inviteBookable: false },
};

export function kindFeatures(
  kind: BusinessKind | null | undefined,
): KindFeatures {
  return { ...DEFAULTS, ...(kind && BY_KIND[kind]) };
}
