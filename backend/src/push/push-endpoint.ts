// El endpoint de una suscripción lo entrega el navegador y el backend le hace
// un POST en cada aviso: si se aceptara cualquier URL, alguien con cuenta podría
// hacer que el servidor llame a donde quiera (SSRF). Solo https y los servicios
// de push de los navegadores
const PUSH_HOSTS = [
  'fcm.googleapis.com', // Chrome, Edge en Android, Samsung Internet
  'push.apple.com', // Safari (web.push.apple.com)
  'push.services.mozilla.com', // Firefox (updates.push.services.mozilla.com)
  'notify.windows.com', // Edge en Windows (wns2-*.notify.windows.com)
];

export function isPushEndpoint(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) {
    return false;
  }
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}
