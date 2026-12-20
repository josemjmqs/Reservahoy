import { BusinessKind } from '@prisma/client';
import { kindFeatures } from './kind-features';

describe('kindFeatures', () => {
  it('sin rubro, todo como siempre', () => {
    expect(kindFeatures(undefined)).toEqual({
      completedEmail: true,
      inviteBookable: true,
      totalDuration: true,
      copyHoursToNew: false,
      memberPhotos: true,
      cardSelects: false,
      servicePhotos: true,
      switchBookable: true,
      productOrders: true,
    });
  });

  it('en canchas no se avisa al completar, no se invita a una cancha, el arriendo tiene una sola duración, una cancha nueva copia el horario, cada cancha puede tener foto (como cada profesional), la tarjeta del arriendo lo elige, el arriendo no lleva foto, nadie pasa de cancha a persona ni al revés y los productos no se piden solos', () => {
    expect(kindFeatures('COURTS')).toEqual({
      completedEmail: false,
      inviteBookable: false,
      totalDuration: false,
      copyHoursToNew: true,
      memberPhotos: true,
      cardSelects: true,
      servicePhotos: false,
      switchBookable: false,
      productOrders: false,
    });
  });

  it('en barbería y peluquería hay solo tiempo de atención, sin duración total', () => {
    expect(kindFeatures('HAIR')).toEqual({
      ...kindFeatures(undefined),
      totalDuration: false,
    });
  });

  it('los demás rubros, como siempre', () => {
    for (const kind of Object.values(BusinessKind)) {
      if (kind === 'COURTS' || kind === 'HAIR') continue;
      expect(kindFeatures(kind)).toEqual(kindFeatures(undefined));
    }
  });
});
