import { api } from "./api";
import { installPlatform, isStandalone } from "./install";
import { browserLabel } from "./overflow";
import {
  deviceSubscription,
  PUSH_SCOPE,
  unsubscribeDevice,
} from "./push-device";

// Avisos push de reservas nuevas en este equipo (Ajustes, PushSettings). Qué
// reservas llegan lo decide la preferencia de correo (newBookings); esto solo
// prende o apaga los avisos en el equipo. El backend está en backend/src/push
//
// - on / off: activados o no en este equipo
// - blocked: la persona los bloqueó para Reservahoy (se cambia en los ajustes
//   del navegador o del teléfono, no desde la página)
// - needs-install: iPhone y iPad solo los permiten con la app instalada
// - unsupported: el navegador no tiene avisos push
// - unavailable: el servidor no tiene las claves VAPID; no se muestra nada
export type PushState =
  | "on"
  | "off"
  | "blocked"
  | "needs-install"
  | "unsupported"
  | "unavailable";

// Sin claves VAPID en el backend no hay avisos para nadie: el bloque de
// Ajustes no aparece. Una vez por página
let serverKey: Promise<string | null> | null = null;
function publicKey(): Promise<string | null> {
  serverKey ??= api<{ publicKey: string | null }>("/push/key")
    .then((r) => r.publicKey)
    .catch(() => {
      serverKey = null; // sin red: se vuelve a preguntar la próxima vez
      return null;
    });
  return serverKey;
}

function support(): "ok" | "needs-install" | "unsupported" {
  // En Safari de iPhone, fuera de la app instalada, no existe PushManager
  if (
    installPlatform(navigator.userAgent, navigator.maxTouchPoints) === "ios" &&
    !isStandalone()
  ) {
    return "needs-install";
  }
  return "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
    ? "ok"
    : "unsupported";
}

// La clave VAPID llega en base64url y subscribe() la pide en bytes
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function sameKey(sub: PushSubscription, key: Uint8Array): boolean {
  const current = sub.options.applicationServerKey;
  if (!current) return false;
  const a = new Uint8Array(current);
  return a.length === key.length && a.every((b, i) => b === key[i]);
}

// Al abrir el panel (DashboardShell): si este equipo tiene avisos, se renuevan
// para que no venzan (30 días, lo que dura la sesión). Si el backend ya no los
// tiene para esta cuenta (le quitaron el acceso, restableció la contraseña,
// vencieron o eran de otra cuenta en este equipo), se quitan del navegador.
// Una vez por cuenta mientras la página esté abierta (cerrar sesión y entrar
// con otra no recarga la página)
let synced: { memberId: string; done: Promise<void> } | null = null;
export function syncPush(memberId: string): Promise<void> {
  if (synced?.memberId === memberId) return synced.done;
  const done = (async () => {
    try {
      if (support() !== "ok" || Notification.permission !== "granted") return;
      const sub = await deviceSubscription();
      if (!sub) return;
      const { active } = await api<{ active: boolean }>(
        "/push/subscriptions/renew",
        { method: "POST", body: JSON.stringify({ endpoint: sub.endpoint }) },
      );
      if (!active) await sub.unsubscribe();
    } catch {
      // sin red o el backend no responde: se intenta la próxima vez
    }
  })();
  synced = { memberId, done };
  return done;
}

export async function readPushState(memberId: string): Promise<PushState> {
  if (!(await publicKey())) return "unavailable";
  const s = support();
  if (s !== "ok") return s;
  if (Notification.permission === "denied") return "blocked";
  await syncPush(memberId);
  const sub = await deviceSubscription().catch(() => null);
  return sub && Notification.permission === "granted" ? "on" : "off";
}

// Al tocar "Activar avisos". El permiso se pide primero: iPhone solo lo
// muestra en respuesta directa al toque. Devuelve el estado en que quedó
export async function enablePush(): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission === "denied") return "blocked";
  if (permission !== "granted") return "off"; // cerró la pregunta sin elegir

  const serverPublicKey = await publicKey();
  if (!serverPublicKey) {
    throw new Error("Los avisos en el teléfono no están disponibles por ahora");
  }
  const key = keyBytes(serverPublicKey);
  await navigator.serviceWorker.register("/sw.js", { scope: PUSH_SCOPE });
  const registration = await navigator.serviceWorker.ready;
  let sub = await registration.pushManager.getSubscription();
  // Si cambió la clave del servidor, la suscripción anterior ya no sirve
  if (sub && !sameKey(sub, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: key,
  });
  const { endpoint, keys } = sub.toJSON();
  try {
    await api("/push/subscriptions", {
      method: "POST",
      body: JSON.stringify({
        endpoint,
        p256dh: keys?.p256dh,
        auth: keys?.auth,
        browser: browserLabel(navigator.userAgent),
      }),
    });
  } catch (e) {
    // Si el backend no la guardó, tampoco queda activa en el navegador
    await sub.unsubscribe().catch(() => {});
    throw e;
  }
  return "on";
}

// Al tocar "Desactivar" y al cerrar sesión: primero se le avisa al backend
// (con la sesión todavía abierta) y después se quita del navegador, aunque el
// backend no responda
export async function disablePush(): Promise<void> {
  const sub = await deviceSubscription().catch(() => null);
  if (!sub) return;
  await api("/push/subscriptions", {
    method: "DELETE",
    body: JSON.stringify({ endpoint: sub.endpoint }),
  }).catch(() => {});
  await unsubscribeDevice();
}
