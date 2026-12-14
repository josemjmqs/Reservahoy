// Un cliente borrado (CustomersService.erase, docs/plan-borrado.md, PR 2):
// sus reservas se conservan sin sus datos. El correo pasa a una dirección del
// dominio reservado .invalid (RFC 2606), que nunca recibe correo: sigue siendo
// única por negocio (@@unique([businessId, email])) y un correo de verdad
// nunca choca con ella (al reservar se valida que el correo tenga dominio con
// punto). Los correos al cliente se saltan esas direcciones (isErasedEmail)
export const ERASED_NAME = 'Cliente borrado';

export function erasedEmail(customerId: string): string {
  return `borrado-${customerId}@invalid`;
}

// Sin correo (una reserva anotada desde el panel) no es un cliente borrado
export function isErasedEmail(email: string | null): boolean {
  return !!email && email.toLowerCase().endsWith('@invalid');
}
