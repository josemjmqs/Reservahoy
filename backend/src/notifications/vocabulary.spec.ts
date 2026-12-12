import { BusinessKind } from '@prisma/client';
import {
  DEFAULT_EMAIL_VOCABULARY,
  emailVocabularyFor,
  fill,
} from './vocabulary';

describe('textos de los correos por rubro', () => {
  it('sin rubro usa los textos de siempre', () => {
    expect(emailVocabularyFor(undefined)).toEqual(DEFAULT_EMAIL_VOCABULARY);
    expect(emailVocabularyFor(null)).toEqual(DEFAULT_EMAIL_VOCABULARY);
  });

  it('cada rubro de la base tiene todos los textos, ninguno vacío', () => {
    for (const kind of Object.values(BusinessKind)) {
      const v = emailVocabularyFor(kind);
      expect(Object.keys(v).sort()).toEqual(
        Object.keys(DEFAULT_EMAIL_VOCABULARY).sort(),
      );
      for (const [key, text] of Object.entries(v)) {
        expect([kind, key, text]).not.toContain('');
      }
    }
  });

  it('cada plantilla de un rubro usa los mismos nombres que la de siempre', () => {
    const names = (t: string | string[]) =>
      [t].flat().flatMap((s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]));
    for (const kind of Object.values(BusinessKind)) {
      const v = emailVocabularyFor(kind);
      for (const key of Object.keys(DEFAULT_EMAIL_VOCABULARY) as Array<
        keyof typeof v
      >) {
        expect([kind, key, names(v[key]).sort()]).toEqual([
          kind,
          key,
          names(DEFAULT_EMAIL_VOCABULARY[key]).sort(),
        ]);
      }
    }
  });

  it('un rubro cambia solo los textos que define', () => {
    const byKind = {
      COURTS: { completedSubject: 'Gracias por jugar en {business}' },
    };
    expect(emailVocabularyFor('COURTS', byKind)).toEqual({
      ...DEFAULT_EMAIL_VOCABULARY,
      completedSubject: 'Gracias por jugar en {business}',
    });
    expect(emailVocabularyFor('HAIR', byKind)).toEqual(
      DEFAULT_EMAIL_VOCABULARY,
    );
  });

  it('un rubro desconocido usa los textos de siempre', () => {
    expect(emailVocabularyFor('FOOD' as BusinessKind)).toEqual(
      DEFAULT_EMAIL_VOCABULARY,
    );
  });
});

describe('fill', () => {
  it('pone cada valor en su lugar, también repetido', () => {
    expect(fill('{a} y {b}, otra vez {a}', { a: 'uno', b: 'dos' })).toBe(
      'uno y dos, otra vez uno',
    );
  });

  it('deja tal cual lo que no tiene valor, sin buscar en el prototipo', () => {
    expect(fill('{a} {toString} {x}', { a: '1' })).toBe('1 {toString} {x}');
  });

  it('no interpreta los valores como plantilla ni como patrón de reemplazo', () => {
    expect(fill('{a}', { a: '{b} $& $1' })).toBe('{b} $& $1');
  });
});
