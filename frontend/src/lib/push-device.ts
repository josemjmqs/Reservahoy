// La suscripción push de este equipo, sin llamar a la API: la usa api.ts cuando
// la sesión venció (ya no hay con qué avisarle al backend). Lo que habla con
// el backend está en lib/push.ts

// Alcance del service worker (public/sw.js): solo el panel
export const PUSH_SCOPE = "/dashboard/";

export async function deviceSubscription(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration(PUSH_SCOPE);
  return (await registration?.pushManager.getSubscription()) ?? null;
}

// Deja de recibir avisos en este equipo. Si el backend todavía la tenía, el
// servicio de push le responde 410 en el próximo aviso y la borra
export async function unsubscribeDevice(): Promise<void> {
  try {
    await (await deviceSubscription())?.unsubscribe();
  } catch {
    // sin service worker o sin suscripción: nada que quitar
  }
}
