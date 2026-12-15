import { BusinessKind } from '@prisma/client';
import { kindFeatures } from './kind-features';

describe('kindFeatures', () => {
  it('sin rubro, todo como siempre', () => {
    expect(kindFeatures(undefined)).toEqual({
      completedEmail: true,
      inviteBookable: true,
      totalDuration: true,
      copyHoursToNew: false,
      cardSelects: false,
    });
  });

  it('en canchas no se avisa al completar, no se invita a una cancha, el arriendo tiene una sola duración y una cancha nueva copia el horario y la tarjeta del arriendo lo elige', () => {
    expect(kindFeatures('COURTS')).toEqual({
      completedEmail: false,
      inviteBookable: false,
      totalDuration: false,
      copyHoursToNew: true,
      cardSelects: true,
    });
  });

  it('los demás rubros, como siempre', () => {
    for (const kind of Object.values(BusinessKind)) {
      if (kind === 'COURTS') continue;
      expect(kindFeatures(kind)).toEqual(kindFeatures(undefined));
    }
  });
});
