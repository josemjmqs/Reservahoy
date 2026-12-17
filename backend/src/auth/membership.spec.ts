import { MemberRole } from '@prisma/client';
import { can, isOwner, rolesWith, type Permission } from './membership';

const PERMISSIONS: Permission[] = [
  'wholeAgenda',
  'allBlocks',
  'allBookingNotices',
  'orders',
];

describe('permisos por rol', () => {
  it('el dueño puede todo', () => {
    for (const p of PERMISSIONS) expect(can({ role: 'OWNER' }, p)).toBe(true);
  });

  it('recepción ve y cambia la agenda y los bloqueos de todos, recibe todos los avisos y maneja los pedidos', () => {
    for (const p of PERMISSIONS) {
      expect(can({ role: 'RECEPTION' }, p)).toBe(true);
    }
    // Pero no es dueña: lo que es solo del dueño sigue cerrado (assertOwner)
    expect(isOwner({ role: 'RECEPTION' })).toBe(false);
  });

  it('un profesional solo lo suyo', () => {
    for (const p of PERMISSIONS) expect(can({ role: 'STAFF' }, p)).toBe(false);
  });

  // Un rol que se agregue a la base parte sin permisos hasta sumarlo a la tabla
  it('un rol desconocido no puede nada', () => {
    const role = 'NEW_ROLE' as MemberRole;
    for (const p of PERMISSIONS) expect(can({ role }, p)).toBe(false);
  });

  it('rolesWith da los roles de la base que tienen el permiso', () => {
    expect(rolesWith('allBookingNotices').sort()).toEqual(
      ['OWNER', 'RECEPTION'].sort(),
    );
    // Los pedidos no son de ningún profesional (docs/plan-productos.md)
    expect(rolesWith('orders').sort()).toEqual(['OWNER', 'RECEPTION'].sort());
    expect(Object.values(MemberRole)).toContain('RECEPTION');
  });
});
