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
}

export const DEFAULT_EMAIL_VOCABULARY: EmailVocabulary = {
  completedSubject: 'Tu servicio en {business} está listo',
  completedBody: '{business} terminó tu {service}. Ya puedes pasar a buscarlo.',
};

// Lo que cambia cada rubro. Vacíos por ahora: qué cambia en cada uno se decide
// de a uno
const BY_KIND: Record<BusinessKind, Partial<EmailVocabulary>> = {
  HAIR: {},
  BEAUTY: {},
  DENTAL: {},
  MECHANIC: {},
  COURTS: {},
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
