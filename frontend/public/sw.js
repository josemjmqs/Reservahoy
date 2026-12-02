// Service worker del panel: solo los avisos push de reservas nuevas
// (lib/push.ts lo registra con alcance /dashboard/ al activarlos en Ajustes).
// No escucha `fetch` ni guarda nada en caché: el panel se carga siempre de la
// red, así nunca queda una versión vieja ni datos de clientes en el equipo

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

// El backend manda { title, body, url, tag } (push-message.ts). iPhone exige
// mostrar una notificación por cada push, así que siempre se muestra una
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    // sin contenido legible: igual se avisa
  }
  event.waitUntil(
    self.registration.showNotification(data.title || "Reservahoy", {
      body: data.body || "Tienes una reserva nueva",
      icon: "/brand/icon-192.png",
      lang: "es",
      tag: data.tag,
      data: { url: data.url },
    }),
  );
});

// Al tocarla abre la Agenda en el día de la reserva: en la ventana del panel
// que ya esté abierta o en una nueva. Solo rutas del panel
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  let url = new URL("/dashboard/agenda", self.location.origin);
  try {
    const target = new URL(event.notification.data?.url, self.location.origin);
    if (
      target.origin === self.location.origin &&
      target.pathname.startsWith("/dashboard")
    ) {
      url = target;
    }
  } catch {
    // sin url: la Agenda de hoy
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const panel = windows.find((w) =>
        new URL(w.url).pathname.startsWith("/dashboard"),
      );
      if (panel) {
        await panel.focus();
        if ("navigate" in panel) {
          const moved = await panel.navigate(url.href).catch(() => null);
          if (moved) return;
        }
      }
      await self.clients.openWindow(url.href);
    })(),
  );
});

// El navegador puede cambiar la suscripción por su cuenta (vence o rota sus
// claves): se guarda la nueva con la sesión del panel. La anterior responde
// 410 en el próximo aviso y el backend la borra
self.addEventListener("pushsubscriptionchange", (event) => {
  const sub = event.newSubscription;
  if (!sub) return;
  const { endpoint, keys } = sub.toJSON();
  event.waitUntil(
    fetch("/api/push/subscriptions", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint, p256dh: keys.p256dh, auth: keys.auth }),
    }).catch(() => {}),
  );
});
