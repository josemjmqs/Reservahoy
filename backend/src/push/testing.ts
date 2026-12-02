import type { PushService } from './push.service';

// Para las pruebas que crean BookingsService sin probar los avisos push
export const noPush = {
  notify: () => Promise.resolve(),
} as unknown as PushService;
