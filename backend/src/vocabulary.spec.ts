import { BusinessKind } from '@prisma/client';
import {
  countLabel,
  DEFAULT_VOCABULARY,
  fill,
  templateParts,
  vocabularyFor,
} from '../../frontend/src/lib/vocabulary';

// Textos por rubro del panel (frontend/src/lib/vocabulary.ts). No es una regla
// repetida, pero el frontend no tiene pruebas unitarias propias y este archivo
// es puro, como los que revisa shared-rules.spec.ts

describe('vocabulario por rubro', () => {
  it('sin rubro (un backend anterior) usa los textos de siempre', () => {
    expect(vocabularyFor(undefined)).toEqual(DEFAULT_VOCABULARY);
  });

  it('cada rubro de la base tiene todos los textos, ninguno vacío', () => {
    for (const kind of Object.values(BusinessKind)) {
      const v = vocabularyFor(kind);
      expect(Object.keys(v).sort()).toEqual(
        Object.keys(DEFAULT_VOCABULARY).sort(),
      );
      for (const [key, text] of Object.entries(v)) {
        expect([kind, key, text]).not.toContain('');
      }
    }
  });

  it('un rubro cambia solo los textos que define', () => {
    const v = vocabularyFor('COURTS', {
      COURTS: { member: 'Cancha', team: 'Canchas' },
    });
    expect(v).toEqual({
      ...DEFAULT_VOCABULARY,
      member: 'Cancha',
      team: 'Canchas',
    });
    // Los demás rubros no se ven afectados
    expect(vocabularyFor('HAIR', { COURTS: { member: 'Cancha' } }).member).toBe(
      'Profesional',
    );
  });

  it('un rubro desconocido (de un backend más nuevo) usa los textos de siempre', () => {
    expect(vocabularyFor('FOOD' as BusinessKind)).toEqual(DEFAULT_VOCABULARY);
  });

  it('cuenta en singular, plural o ninguno', () => {
    const noun: [string, string] = ['servicio', 'servicios'];
    expect(countLabel(0, noun)).toBe('Sin servicios');
    expect(countLabel(1, noun)).toBe('1 servicio');
    expect(countLabel(3, noun)).toBe('3 servicios');
  });

  it('fill pone cada valor y deja tal cual lo que no tiene', () => {
    expect(
      fill(DEFAULT_VOCABULARY.completedNoticeSent, { customer: 'Ana' }),
    ).toBe('Le avisamos a Ana por correo que su servicio está listo.');
    expect(fill('{a} {toString}', { a: '$&' })).toBe('$& {toString}');
  });

  it('templateParts deja el texto en los pares y los nombres en los impares', () => {
    expect(templateParts('Hola {customer}, a {email}.')).toEqual([
      'Hola ',
      'customer',
      ', a ',
      'email',
      '.',
    ]);
    // Cada plantilla del aviso de servicio listo usa solo sus nombres
    expect(
      templateParts(DEFAULT_VOCABULARY.completeDialogBody).filter(
        (_, i) => i % 2 === 1,
      ),
    ).toEqual(['customer', 'email']);
  });
});
