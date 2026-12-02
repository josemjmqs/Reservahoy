# Panel instalable (PWA) y avisos push

Estado: PR 1 mergeado (josemjmqs/Reservahoy#189). PR 2 implementado con las decisiones recomendadas (texto sin datos del cliente; la misma preferencia del correo más el interruptor por dispositivo). Diferencias con este plan: no hay página "Sin conexión" (el service worker no escucha `fetch`, así nunca deja una versión vieja ni datos en caché), y se sumó `POST /push/subscriptions/renew` para que el panel renueve la suscripción y quite del navegador la que el backend ya borró. Las reglas vigentes están en `CLAUDE.md`.

Plan de implementación. Dos PR separados: instalar el panel no guarda datos nuevos ni suma proveedores; las notificaciones push sí, y además traen el service worker.

## PR 1: panel instalable

No toca `/privacidad` ni `/terminos`.

### 1. Manifest solo para el panel
- Íconos ya listos en `public/brand/` (`icon-192.png`, `icon-512.png`, `icon-512-maskable.png`).
- Archivo estático `public/panel.webmanifest`, no `app/manifest.ts`: Next pone ese en todas las páginas, y un cliente que agrega a inicio la página de su peluquería se llevaría un ícono que abre el panel.
- Enlazado solo desde el panel y `/login` (`metadata.manifest`). `dashboard/layout.tsx` era `"use client"` y no puede exportar `metadata`: se separa en un `layout.tsx` de servidor y un `DashboardShell` de cliente.
- `start_url: "/dashboard/agenda"`, `id: "/dashboard"`, `scope: "/"` (para que el login, que en iPhone se pide la primera vez porque la app no comparte cookies con Safari, no se abra en una ventana de Safari encima), `display: "standalone"`, `lang: "es"`.

### 2. iPhone
- `appleWebApp: { capable: true, title: "Reservahoy", statusBarStyle: "default" }`: el contenido empieza debajo de la barra de estado, sin `safe-area-inset-top`.
- Revisar la barra de abajo (`--safe-bottom-max`) en modo app, sin la barra de Safari.
- `themeColor` en `viewport` para la barra de estado de Android.

### 3. "Instalar la app" en Ajustes (los dos roles)
- Android/Chrome: botón con `beforeinstallprompt`.
- iPhone: los pasos (Compartir → "Agregar a inicio") y que adentro hay que iniciar sesión una vez.
- Escondido si ya está instalada (`display-mode: standalone` o `navigator.standalone`). Sin ventanas que aparecen solas.

### 4. Revisar en modo app
- `target="_blank"` (página pública), WhatsApp y `tel:` se abren fuera de la app.
- En iPhone no hay botón atrás ni deslizar para recargar: toda pantalla necesita salida (hoy las pestañas siempre están visibles, también en Ayuda).
- Los enlaces de los correos (confirmar correo, restablecer contraseña) abren Safari, no la app: aceptable.

### 5. Pruebas y documentación
- `e2e/pwa.spec.ts`: el manifest y sus campos; el enlace está en `/dashboard` y `/login` y no en `/[slug]`; la tarjeta de Ajustes con iPhone simulado y escondida en modo app (`addInitScript`).
- La tarjeta en `mobile-viewports.spec.ts` (280 px, WebKit).
- Regla en `CLAUDE.md`, quitar "Panel instalable (PWA)" de pendientes, `CODE_REVIEW.md`.
- Playwright no simula una app instalada: la prueba final es en un iPhone real.

Sin service worker en este PR: Chrome y Safari instalan sin él (confirmar en la revisión), y trae el riesgo de dejar versiones viejas en caché. Solo lo necesitan las push.

## PR 2: notificaciones push de reservas nuevas

### Backend
- Modelo `PushSubscription` (miembro, `endpoint` único, `p256dh`, `auth`, navegador, fechas) y migración.
- `POST/DELETE /push/subscriptions` (en `PANEL_ROUTES`).
- `web-push` con VAPID en Render: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT=mailto:contacto@reservahoy.cl`.
- Envío desde `notifyStaff` con la misma regla de `newBookingsScope` que el correo; sin `await`, sin romper el flujo, Sentry sin el endpoint. Una suscripción que responde 404/410 se borra.
- Quitar acceso (`revokeAccess`) borra las suscripciones del miembro en la misma transacción; cerrar sesión borra la de ese equipo.

### Frontend
- `public/sw.js`: `push`, `notificationclick` (abre la Agenda en el día de la reserva) y una página "Sin conexión". Nunca guarda en caché respuestas de la API (traen datos de clientes).
- Ajustes: "Avisos en este teléfono". El permiso se pide al tocar el botón (requisito de iPhone) y, en iPhone, solo con la app instalada; si no, "instala primero".

### Legal
Dato nuevo y proveedores nuevos (servicios de push de Apple, Google y Mozilla; el contenido va cifrado): actualizar las dos páginas con su fecha y sumarlo a la revisión legal pendiente.

### Pruebas
int-spec de suscripciones (incluido que quitar acceso las borre), unitaria del contenido de la notificación, casos en `api-isolation.spec.ts`.

## Decisiones abiertas
1. PR 1: merge automático (decidido por el dueño); la prueba en un iPhone real va después del despliegue.
2. Texto de la notificación, que se ve en la pantalla bloqueada: recomendado "Nueva reserva: Corte de pelo, mañana 10:30", sin el nombre del cliente.
3. Preferencia de push: la misma `newBookingsScope` del correo más un interruptor por teléfono (recomendado) o una aparte.
