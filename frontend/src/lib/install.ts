// Instalar el panel como app (PWA, ver lib/panel-app.ts): qué se le puede
// ofrecer a cada navegador. La tarjeta es InstallAppCard (en Ajustes)
//
// - Chrome, Edge y Samsung Internet avisan con `beforeinstallprompt` que se
//   puede instalar, y ese evento abre su propia ventana para hacerlo: un botón
// - iPhone y iPad no tienen ese evento: se instala desde Compartir, así que se
//   muestran los pasos
// - Android sin el evento (ya lo rechazó hace poco, u otro navegador): los
//   pasos del menú
// - Ya instalada (abierta como app) o un computador sin el evento: nada

export type InstallPlatform = "ios" | "android" | "other";

// iPadOS se presenta como un Mac: se distingue porque tiene pantalla táctil
export function installPlatform(
  userAgent: string,
  maxTouchPoints: number,
): InstallPlatform {
  if (/iPhone|iPad|iPod/.test(userAgent)) return "ios";
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) return "ios";
  if (/Android/.test(userAgent)) return "android";
  return "other";
}

// Abierta desde el ícono de inicio (navigator.standalone es solo de Safari)
export function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

// No está en los tipos de TypeScript (no es estándar)
type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

// Un objeto nuevo en cada cambio: useSyncExternalStore compara por referencia
export type InstallSnapshot = {
  prompt: InstallPromptEvent | null;
  installed: boolean;
};

let snapshot: InstallSnapshot = { prompt: null, installed: false };
const listeners = new Set<() => void>();

function update(next: Partial<InstallSnapshot>) {
  snapshot = { ...snapshot, ...next };
  listeners.forEach((l) => l());
}

// Chrome manda el evento al cargar la página, casi siempre antes de que alguien
// abra Ajustes: se escucha desde que carga el panel (DashboardShell importa
// este archivo). preventDefault: sin la barrita de "Instalar" que Chrome
// muestra sola en Android; se instala solo si la persona lo pide
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    update({ prompt: e as InstallPromptEvent });
  });
  window.addEventListener("appinstalled", () =>
    update({ prompt: null, installed: true }),
  );
}

export function subscribeInstall(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const getInstallSnapshot = () => snapshot;

// El evento sirve una sola vez: después de la ventana de Chrome se descarta.
// Si la acepta, llega `appinstalled`
export async function promptInstall() {
  const { prompt } = snapshot;
  if (!prompt) return;
  update({ prompt: null });
  await prompt.prompt();
  await prompt.userChoice.catch(() => undefined);
}
