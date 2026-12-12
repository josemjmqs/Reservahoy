import { BusinessKind } from '@prisma/client';
import { kindFeatures } from './kind-features';

describe('kindFeatures', () => {
  it('sin rubro, todo como siempre', () => {
    expect(kindFeatures(undefined)).toEqual({
      completedEmail: true,
      inviteBookable: true,
    });
  });

  it('en canchas no se avisa al completar ni se invita a una cancha', () => {
    expect(kindFeatures('COURTS')).toEqual({
      completedEmail: false,
      inviteBookable: false,
    });
  });

  it('los demás rubros, como siempre', () => {
    for (const kind of Object.values(BusinessKind)) {
      if (kind === 'COURTS') continue;
      expect(kindFeatures(kind)).toEqual(kindFeatures(undefined));
    }
  });
});
