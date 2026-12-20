import type { BusinessKind } from '@prisma/client';

// Lo que cambia en el funcionamiento según el rubro (docs/tipos-de-negocio.md,
// "Funciones de cada rubro"). A diferencia de kindDefaults, no es un ajuste
// que el dueño cambie: vale mientras el negocio sea de ese rubro. El código
// pregunta por la función (kindFeatures(kind).completedEmail), nunca por el
// rubro suelto. La copia del panel está en frontend/src/lib/business-kind.ts
// (iguales: shared-rules.spec.ts)
export interface KindFeatures {
  // Correo al cliente al completar ("servicio listo"). En canchas no: al
  // terminar el arriendo el cliente ya se fue, no hay nada que avisarle
  completedEmail: boolean;
  // Si se puede invitar al panel a quien atiende. En canchas quien atiende es
  // una cancha, que no entra al panel (sí las personas con acceso)
  inviteBookable: boolean;
  // Duración total del servicio (totalMin/totalMaxMin, informativa: cuando el
  // cliente deja algo y vuelve). En canchas no: el arriendo dura lo que se
  // juega, así que tiene una sola duración, la que ocupa la cancha. En
  // barbería y peluquería tampoco: el cliente se queda mientras lo atienden,
  // así que basta con el tiempo de atención
  totalDuration: boolean;
  // Si quien atiende y se agrega parte con el horario de los que ya atienden
  // (el del primero activo que tenga horario; después se cambia en Horario).
  // En canchas sí: suelen abrir todas a la misma hora, y una cancha sin
  // horario no se puede arrendar
  copyHoursToNew: boolean;
  // Foto de quien atiende (en el panel y al elegirlo en la página pública).
  // En canchas sí: una foto de la cancha ayuda a elegirla. En los demás no,
  // porque sería la foto de una persona (un dato personal más que guardar)
  memberPhotos: boolean;
  // Solo de la página pública (el backend no la usa; está para que las dos
  // tablas sean iguales): tocar cualquier parte de la tarjeta de un servicio
  // lo elige, no solo el "+". En canchas sí: el arriendo se elige de un toque
  cardSelects: boolean;
  // Foto de cada servicio. En canchas no: el arriendo se elige por la cancha
  // (que sí tiene foto: memberPhotos), así que su formulario no la ofrece y
  // subirla responde 400
  servicePhotos: boolean;
  // Si el dueño puede pasar a alguien entre quienes atienden y quienes no
  // (bookable al editar). En canchas no: una cancha no se vuelve persona ni
  // una persona cancha. El panel no ofrece la casilla y el PATCH responde 400
  switchBookable: boolean;
  // Pedidos de solo productos desde la página pública (docs/plan-productos.md,
  // 3e). En canchas no: los productos (pelota, petos) se llevan con el
  // arriendo; la página sigue pidiendo un arriendo y crear un pedido responde
  // 400. Tampoco sale la pestaña Pedidos (sellsProducts de /auth/me)
  productOrders: boolean;
}

const DEFAULTS: KindFeatures = {
  completedEmail: true,
  inviteBookable: true,
  totalDuration: true,
  copyHoursToNew: false,
  memberPhotos: false,
  cardSelects: false,
  servicePhotos: true,
  switchBookable: true,
  productOrders: true,
};

const BY_KIND: Partial<Record<BusinessKind, Partial<KindFeatures>>> = {
  HAIR: {
    totalDuration: false,
  },
  COURTS: {
    completedEmail: false,
    inviteBookable: false,
    totalDuration: false,
    copyHoursToNew: true,
    memberPhotos: true,
    cardSelects: true,
    servicePhotos: false,
    switchBookable: false,
    productOrders: false,
  },
};

export function kindFeatures(
  kind: BusinessKind | null | undefined,
): KindFeatures {
  return { ...DEFAULTS, ...(kind && BY_KIND[kind]) };
}
