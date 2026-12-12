import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

// Cómo se nombran los servicios o productos en los errores
export type OrderWords = {
  repeated: string;
  notFound: string;
  changed: string;
};

// El dueño manda la lista completa (también los desactivados) en el orden
// nuevo. Uno de otro negocio responde 404, como en el resto de la API; una
// lista incompleta, 409: otro dueño creó uno mientras tanto y hay que recargar
export function assertFullOrder(
  ids: string[],
  own: ReadonlySet<string>,
  words: OrderWords,
): void {
  if (new Set(ids).size !== ids.length) {
    throw new BadRequestException(words.repeated);
  }
  if (ids.some((id) => !own.has(id))) {
    throw new NotFoundException(words.notFound);
  }
  if (ids.length !== own.size) {
    throw new ConflictException(words.changed);
  }
}
