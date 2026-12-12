import type { BusinessKind } from '@prisma/client';

// Valores iniciales de los ajustes según el rubro (docs/tipos-de-negocio.md,
// "Ajustes por defecto"). Se aplican solo al registrarse: cambiar de rubro
// después nunca pisa lo que el dueño ya eligió. El código pregunta por el
// ajuste (Member.bookable), nunca por el rubro
export interface KindDefaults {
  // Si el dueño atiende (recibe reservas). En canchas lo que se reserva son
  // las canchas: el dueño queda como persona con acceso, sin atender
  ownerBookable: boolean;
}

const DEFAULTS: KindDefaults = { ownerBookable: true };

const BY_KIND: Partial<Record<BusinessKind, Partial<KindDefaults>>> = {
  COURTS: { ownerBookable: false },
};

export function kindDefaults(kind: BusinessKind | undefined): KindDefaults {
  return { ...DEFAULTS, ...(kind && BY_KIND[kind]) };
}
