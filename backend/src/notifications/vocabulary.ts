import type { BusinessKind } from '@prisma/client';

// Textos de los correos que dependen del rubro del negocio
// (docs/tipos-de-negocio.md). Es otra copia, con otras frases, que la del
// panel (frontend/src/lib/vocabulary.ts). Van como plantillas: {business} y
// {service} los pone quien arma el correo, ya escapados (y en <strong> en el
// cuerpo); la plantilla es texto propio, no del usuario
export interface EmailVocabulary {
  // Aviso de servicio listo (al marcar una reserva Completada)
  completedSubject: string;
  completedBody: string;
  // Antes de las fotos: [una, varias]
  completedPhotos: [string, string];
}

export const DEFAULT_EMAIL_VOCABULARY: EmailVocabulary = {
  completedSubject: 'Tu servicio en {business} está listo',
  completedBody: '{business} terminó tu {service}. Ya puedes pasar a buscarlo.',
  completedPhotos: [
    'Te dejamos una foto de cómo quedó:',
    'Te dejamos fotos de cómo quedó:',
  ],
};

// Lo que cambia cada rubro; los vacíos usan los de siempre. Qué cambia en cada
// uno se decide de a uno. En canchas no hay nada que pasar a buscar: al marcar
// la reserva "Jugada", el correo agradece
const BY_KIND: Record<BusinessKind, Partial<EmailVocabulary>> = {
  HAIR: {},
  BEAUTY: {},
  DENTAL: {},
  MECHANIC: {},
  COURTS: {
    completedSubject: 'Gracias por jugar en {business}',
    completedBody:
      '{business} te agradece por tu {service}. ¡Te esperamos de vuelta!',
    completedPhotos: [
      'Te dejamos una foto del partido:',
      'Te dejamos fotos del partido:',
    ],
  },
  OTHER: {},
};

// Sin rubro o con uno desconocido, los textos de siempre
export function emailVocabularyFor(
  kind: BusinessKind | null | undefined,
  byKind: Partial<Record<string, Partial<EmailVocabulary>>> = BY_KIND,
): EmailVocabulary {
  return { ...DEFAULT_EMAIL_VOCABULARY, ...(kind && byKind[kind]) };
}

// Reemplaza {nombre} por su valor; un nombre sin valor queda tal cual
export function fill(template: string, values: Record<string, string>) {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.hasOwn(values, key) ? values[key] : match,
  );
}
