// Lo que un rol limitado puede hacer además de lo suyo: copia de la tabla del
// backend (auth/membership.ts, igual: shared-rules.spec.ts). El panel la usa
// para decidir qué mostrar; quien decide es el backend. El dueño puede todo y
// un rol que no está en la tabla, nada más que lo suyo
// - wholeAgenda: la agenda de todo el negocio (con el filtro) y ver el horario
//   de cualquiera (cambiarlo sigue siendo del dueño)
// - allBlocks: ver, crear y borrar los bloqueos de cualquiera ("Aplica a")
// - allBookingNotices: recibir los avisos de todas las reservas nuevas (ALL)
// - orders: ver y manejar los pedidos de productos
export const PERMISSIONS_LIST = [
  "wholeAgenda",
  "allBlocks",
  "allBookingNotices",
  "orders",
] as const;
export type Permission = (typeof PERMISSIONS_LIST)[number];

const PERMISSIONS: Partial<Record<string, readonly Permission[]>> = {
  RECEPTION: ["wholeAgenda", "allBlocks", "allBookingNotices", "orders"],
};

export function roleCan(role: string, permission: Permission): boolean {
  return role === "OWNER" || (PERMISSIONS[role]?.includes(permission) ?? false);
}
