# Plan: una demo por rubro

Hoy hay una sola demo en producción, la peluquería de `reservahoy.cl/demo`. Quien tiene un taller o una consulta dental la ve y no se reconoce: los servicios, los textos (en canchas, "Canchas" en vez de "Equipo") y la forma de trabajar (el auto que se deja y se retira) son de otro negocio. La idea es tener una demo por rubro, con su página pública y su panel de solo lectura.

## Qué hay

| Rubro | Página | Negocio | Panel: dueño | Panel: la otra cuenta |
|---|---|---|---|---|
| Peluquería (`HAIR`) | `/demo` (la de siempre) | Peluquería Demo, con fotos de cortes | Camila | Diego, profesional |
| Estética (`BEAUTY`) | `/demo-estetica` | Estética Demo: rostro, uñas (manos y pies), depilación, cejas y pestañas, masajes | Antonia | Sofía, profesional |
| Dentista (`DENTAL`) | `/demo-dentista` | Clínica Dental Demo: general, urgencias, estética dental, ortodoncia | Dra. Paula | Dr. Andrés, profesional (ortodoncia) |
| Mecánico (`MECHANIC`) | `/demo-mecanico` | Taller Mecánico Demo: servicios con duración total de horas o días (se deja el auto) | Jorge | Luis, profesional |
| Canchas (`COURTS`) | `/demo-canchas` | Complejo Deportivo Demo: 10 canchas, casi llenas en la noche | Pedro (no atiende) | Marcela, recepción |

- "Otro" (`OTHER`) no tiene demo.
- `/demo` sigue siendo la peluquería: hay enlaces a ella que ya circulan.
- Sin fotos, salvo la peluquería (los cortes). Clientes, correos y teléfonos ficticios (`@ejemplo.cl`).
- Las reservas van de ayer a unos días más, según el horario de cada uno: el workflow "Demo" las vuelve a crear a diario.

## Cómo se arma

### PR 1: backend y datos (hecho)

- `DEMO_SLUGS` (`backend/src/business/demos.ts`): el slug de la demo de cada rubro. Están en `RESERVED_SLUGS`, así nadie puede registrarlos.
- Los datos: `prisma/demos.mts` (`DEMOS`, `recreateDemos`) con la peluquería de siempre (`demo-business.mts`), las canchas (`courts-business.mts`, el mismo armado que el negocio de canchas local) y estética, dentista y mecánico (`beauty-business.mts`, `dental-business.mts`, `mechanic-business.mts`), descritos como datos y armados con `createExampleBusiness` (`example-business.mts`).
- Cada demo se crea aparte: si el slug o los correos de una ya son de un negocio real (alguien se registró con ese slug antes de reservarlo), esa no se toca, las demás se crean y el workflow falla con el slug, sin datos de personas.
- `POST /auth/demo` recibe `kind` (opcional: sin él, la peluquería, para que el panel anterior siga entrando). `role: "staff"` entra con la otra cuenta del negocio, sea profesional o recepción.
- El negocio de canchas local pasa de `/demo-canchas` a `/ejemplo-canchas` (el seed lo mueve).
- Tras mergear: correr el workflow "Demo" a mano y revisar que se crearon las cinco.

### PR 2: elegir el rubro (frontend)

- `frontend/src/lib/demos.ts`: la misma lista que `DEMO_SLUGS`, con el nombre de cada rubro (`shared-rules.spec.ts`).
- Portada: "Ver una página de ejemplo" despliega la lista de rubros y cada uno lleva a su demo.
- `/login`: "Ver el panel de demostración" deja elegir el rubro.
- Franja del panel demo: cambiar de cuenta se queda en el mismo rubro ("Ver como profesional", o "como recepción" en canchas), y deja pasar a otro rubro.
- E2e en `demo.spec.ts`: entrar al panel de cada rubro, la portada y cambiar de cuenta.
- Se mergea después de confirmar que el workflow creó las cinco demos: si no, la portada llevaría a la página de un negocio real.
