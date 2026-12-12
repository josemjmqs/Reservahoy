import { BusinessKind } from '@prisma/client';
import { kindDefaults } from './kind-defaults';

describe('ajustes por defecto según el rubro', () => {
  it('en canchas el dueño no atiende; en los demás, sí', () => {
    for (const kind of Object.values(BusinessKind)) {
      expect([kind, kindDefaults(kind).ownerBookable]).toEqual([
        kind,
        kind !== 'COURTS',
      ]);
    }
  });

  it('sin rubro, los de siempre', () => {
    expect(kindDefaults(undefined)).toEqual({ ownerBookable: true });
  });
});
