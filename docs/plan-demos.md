# Plan: una demo por rubro

Hoy hay una sola demo en producción, la peluquería de `reservahoy.cl/demo`. Quien tiene un taller o una consulta dental la ve y no se reconoce: los servicios, los textos (en canchas, "Canchas" en vez de "Equipo") y la forma de trabajar (el auto que se deja y se retira) son de otro negocio. La idea es tener una demo por rubro, con su página pública y su panel de solo lectura.

## Qué hay

| Rubro | Página | Negocio | Panel: dueño | Panel: la otra cuenta |
|---|---|---|---|---|
| Peluquería (`HAIR`) | `/demo` (la de siempre) | Peluquería Demo, solo con corte de pelo y perfilado de barba | Camila | Diego, profesional |
| Estética (`BEAUTY`) | `/demo-estetica` | Estética Demo: rostro, uñas (manos y pies), depilación, cejas y pestañas, masajes | Antonia | Sofía, profesional |
| Dentista (`DENTAL`) | `/demo-dentista` | Clínica Dental Demo: general, urgencias, estética dental, ortodoncia | Dra. Paula | Dr. Andrés, profesional (ortodoncia) |
| Mecánico (`MECHANIC`) | `/demo-mecanico` | Taller Mecánico Demo: servicios con duración total de horas o días (se deja el auto) | Jorge | Luis, profesional |
| Canchas (`COURTS`) | `/demo-canchas` | Complejo Deportivo Demo: 11 canchas (futbolito y fútbol 9), casi llenas en la noche | Pedro (no atiende) | Marcela, recepción |

- "Otro" (`OTHER`) no tiene demo.
- `/demo` sigue siendo la peluquería: hay enlaces a ella que ya circulan.
- Sin fotos de servicios. Clientes, correos y teléfonos ficticios (`@ejemplo.cl`).
- Las reservas van de ayer a unos días más, según el horario de cada uno: el workflow "Demo" las vuelve a crear a diario.

## Cómo se arma

### PR 1: backend y datos (hecho)

- `DEMO_SLUGS` (`backend/src/business/demos.ts`): el slug de la demo de cada rubro. Están en `RESERVED_SLUGS`, así nadie puede registrarlos.
- Los datos: `prisma/demos.mts` (`DEMOS`, `recreateDemos`) con la peluquería de siempre (`demo-business.mts`), las canchas (`courts-business.mts`, el mismo armado que el negocio de canchas local) y estética, dentista y mecánico (`beauty-business.mts`, `dental-business.mts`, `mechanic-business.mts`), descritos como datos y armados con `createExampleBusiness` (`example-business.mts`).
- Cada demo se crea aparte: si el slug o los correos de una ya son de un negocio real (alguien se registró con ese slug antes de reservarlo), esa no se toca, las demás se crean y el workflow falla con el slug, sin datos de personas.
- `POST /auth/demo` recibe `kind` (opcional: sin él, la peluquería, para que el panel anterior siga entrando). `role: "staff"` entra con la otra cuenta del negocio, sea profesional o recepción.
- El negocio de canchas local pasa de `/demo-canchas` a `/ejemplo-canchas` (el seed lo mueve).
- Tras mergear: correr el workflow "Demo" a mano y revisar que se crearon las cinco.

### PR 2: elegir el rubro (frontend), en tres partes

El workflow "Demo" ya crea las cinco (desde el 13 de diciembre de 2026 su registro dice `Demo lista en /…` para cada una), así que cada parte se puede mergear apenas esté lista. Cada una se despliega sola y deja todo funcionando.

- **2a. La franja respeta el rubro** (hecho; va primero, sin cambio visible en la peluquería): hoy "Ver como profesional" manda `POST /auth/demo` sin `kind`, así que desde otra demo llevaría a la peluquería, y la franja dice "la dueña" y "un profesional" aunque en canchas la otra cuenta sea recepción. Antes de que exista una entrada a las otras demos, la franja manda el rubro del negocio en que está (`me.membership.business.kind`) y nombra las cuentas según la demo ("Ver como recepción" en canchas, el dueño o la dueña según quién sea). Suma `frontend/src/lib/demos.ts`: la misma lista que `DEMO_SLUGS`, con el rubro, el slug y quién es cada cuenta (en `shared-rules.spec.ts`, que revisa que sean iguales). Hecho en `DemoBanner` (`dashboard/DashboardShell.tsx`) con `DEMOS` y `demoKindOf` de `lib/demos.ts` (sin rubro, o con uno sin demo, la peluquería). Pruebas: `shared-rules.spec.ts` (los mismos slugs y la misma demo por defecto) y `demo.spec.ts`, que entra a la demo de canchas con `POST /auth/demo` y `kind` (el seed crea las cinco), pasa a recepción y vuelve al dueño, siempre en canchas.
- **2b. Elegir el rubro en el panel demo** (hecho): en `/login`, "Ver el panel de demostración" deja elegir el rubro (el texto ya no dice "una peluquería") y entra a su panel; la franja deja pasar a otro rubro con la misma lista, sin desbordarse desde 280 px. Hecho con `DEMO_CHOICES` de `lib/demos.ts` (los rubros con demo, con el nombre del registro): en `/login`, un `Select` ("Rubro del negocio de ejemplo", parte en la peluquería); en la franja (`dashboard/DemoBanner.tsx`), otro ("Rubro de la demostración") que entra a la demo elegida con la misma cuenta (el dueño o la otra). Pruebas: `shared-rules.spec.ts` (la lista tiene cada demo una vez) y `demo.spec.ts`, que entra desde `/login` a la peluquería, a canchas y al dentista y pasa en la franja al mecánico como dueño y a estética como profesional. `POST /auth/demo` tiene un límite de 10 por minuto por IP y lo del navegador sale con la misma, así que entre todas entran 9 veces; `mobile-viewports.spec.ts` suma el panel demo con la franja en cada ancho y entra directo en el backend con su propia IP.
- **2c. Portada** (hecho): "Ver una página de ejemplo" despliega la lista de rubros y cada uno lleva a la página pública de su demo (`/demo` sigue siendo la peluquería). Es lo que ve cualquiera que llega a Reservahoy, por eso va aparte. Hecho en `components/DemoPagesMenu.tsx` (un botón con `aria-expanded` que despliega los rubros de `DEMO_CHOICES`, cada uno un enlace a su slug; se cierra con Esc o tocando fuera). Pruebas: `demo.spec.ts` abre la lista, revisa el enlace de cada rubro, que se cierre con Esc y tocando fuera, y llega a la página de canchas; `mobile-viewports.spec.ts` revisa la portada con la lista abierta en cada ancho.
