import type { StorageService } from './storage.service';

// Para las pruebas que crean un servicio que usa R2 sin probar las fotos: sin
// R2, como en local sin las variables R2_* (la subida responde 503)
export const noStorage = {
  enabled: false,
  urlFor: () => null,
} as unknown as StorageService;
