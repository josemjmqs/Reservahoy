# Reservahoy

Plataforma de reservas online para pequeños negocios. Cada negocio tiene una página pública (`/[slug]`) donde sus clientes reservan sin cuenta, y un panel para administrar servicios, equipo, horarios y agenda.

## Stack
- Backend: NestJS 12 (CommonJS), TypeScript, Prisma 6.19 (NO usar Prisma 7), PostgreSQL 16
- Frontend: Next.js (App Router, `src/`), TypeScript, Tailwind v4 (`@tailwindcss/postcss`)
- Node 22. Tests: Jest en modo ESM (unitarios `*.spec.ts`, integración `*.int-spec.ts` contra PostgreSQL)
- Infra: Vercel (frontend), Render (API), Neon (DB), Cloudflare (DNS, R2 para respaldos y para fotos de servicios), Resend (correo)

## Estructura
- `backend/`: API (auth, business, services, products, members, working-hours, time-blocks, availability, bookings, agenda, notifications, payments, push, settings, storage, support, customers, export, health)
- `frontend/`: Next.js. El navegador llama a `/api/*` (rewrite hacia el backend con `API_URL`), así la cookie de sesión es first-party
- `docker-compose.yml`: PostgreSQL local en el puerto 5433

## Comandos
- Todo `npm`/`npx` se ejecuta DENTRO de `backend/` o `frontend/`; en la raíz solo `docker compose` y `git`
- Backend: `npm run start:dev`, `npx nest build`, `npm test`, `npm run test:integration`, `npm run test:cov` (las dos juntas con cobertura)
- Frontend: `npm run dev` (puerto 3001), `npx tsc --noEmit`, `npm run lint`, `npm run build`
- Base local: `docker compose up -d`; consola: `docker compose exec db psql -U reservaya -d reservaya`
- Datos de prueba: `npx prisma db seed` (en `backend/`; solo contra bases locales). Negocio `demo-peluqueria`: dueña `demo@reservahoy.local`, profesional (STAFF) `diego@reservahoy.local`, recepción `recepcion@reservahoy.local`, todos con `demo1234`; `SEED_TODAY=1` agrega reservas hoy. También crea `demo-catalogo`, `ejemplo-canchas` y las demos de cada rubro. Detalle, demos de producción (`/demo`, solo lectura) y el workflow "Borrar negocio": `docs/claude/seed-y-demos.md`

## Dónde está el detalle
Este archivo tiene solo lo que vale para casi cualquier tarea. Antes de tocar un área, leer su archivo (son la referencia completa, no un resumen):

| Área | Archivo |
| --- | --- |
| Seed, demos de producción, cerrar un negocio | `docs/claude/seed-y-demos.md` |
| Roles y permisos, sesión, quitar acceso, `/auth/me`, invitaciones, quién atiende (`bookable`) | `docs/claude/roles-y-cuentas.md` |
| Panel según el rol, panel en celular, Agenda en grilla, PWA, avisos push | `docs/claude/panel.md` |
| Cobros con Mercado Pago | `docs/claude/pagos.md` |
| Celulares de todo tamaño, cuándo usar el skill de diseño, sistema visual | `docs/claude/celular-y-diseno.md` |
| Página pública: datos del negocio, logo, dirección, color de marca, estilos Clásico y Vitrina | `docs/claude/pagina-publica.md` |
| Correos, Sentry, avisos de reserva, cancelar, servicio listo, ayuda, aviso de negocio nuevo | `docs/claude/correos-y-errores.md` |
| Contacto, privacidad y términos, borrar y descargar datos, precio | `docs/claude/legal-y-datos.md` |
| Rubro del negocio y vocabulario | `docs/claude/rubros.md` |
| Productos, categorías y orden, duración, reservas de varios servicios, horario, fotos | `docs/claude/catalogo-y-horario.md` |
| Pruebas (Jest, cobertura, reglas compartidas, e2e con Playwright) | `docs/claude/tests.md` |
| Pendientes conocidos | `docs/claude/pendientes.md` |

Los planes de cada función están en `docs/plan-*.md` y `docs/tipos-de-negocio.md`. Una regla nueva va en el archivo de su área; aquí solo si vale para casi todo.

## Reglas del proyecto
- El `businessId` SIEMPRE se obtiene de la membresía del usuario autenticado, nunca del cliente, con `getMembership` (`auth/membership.ts`), que solo acepta membresías activas. Recursos de otro negocio responden 404
- Roles `OWNER` (puede todo, puede haber varios), `STAFF` (solo lo suyo) y `RECEPTION` (no atiende, la agenda de todos). Usar `isOwner`, `assertOwner`, `can(m, permiso)` y `scopeMemberId` (`auth/membership.ts`; en el panel `isOwner(me)`/`can(me, …)` de `lib/me.tsx`), nunca comparar `role === 'STAFF'`: un rol nuevo debe partir limitado. Una acción que no es de su rol responde 403; un recurso de otro profesional, 404. Lo que el panel oculta lo sigue negando el backend. Detalle: `docs/claude/roles-y-cuentas.md`
- Rubro (`Business.kind`): nunca preguntar `kind === 'COURTS'` en las pantallas; las diferencias van en tablas por rubro (`kindFeatures`, `kindDefaults`, `lib/vocabulary.ts`). Un texto del panel que nombre a quien atiende, al equipo, los servicios o "Completada" va en `lib/vocabulary.ts`. Detalle: `docs/claude/rubros.md`
- La restricción `booking_no_overlap` (exclusion constraint de PostgreSQL) es la garantía final contra dobles reservas; solape y deadlock se traducen a 409
- Todas las fechas se guardan en UTC y se convierten con luxon según la zona del negocio (`America/Santiago`)
- Código y nombres en inglés; textos visibles al usuario en español
- Correos: nunca rompen el flujo principal, se mandan sin `await` (`void`) y pasan por `NotificationsService.send`. Un aviso que debe salir una sola vez lo envía solo quien cambia el estado (`updateMany` condicional). El correo del cliente puede ser `null`. Detalle: `docs/claude/correos-y-errores.md`
- Sentry es un tercero que ve todos los negocios: nunca le llegan datos personales (correos, teléfonos, nombres, endpoints, ids de rutas). Un `catch` que se traga un error que importa llama a `Sentry.captureException`
- Los correos se normalizan a minúsculas (trim + lowercase)
- Un negocio recibe reservas solo si tiene un dueño activo con `emailVerifiedAt` (`AvailabilityService.acceptsBookings`)
- Los tokens de un solo uso (reset de contraseña, verificación de correo, invitaciones) se guardan solo como hash SHA-256 (las invitaciones usan `newToken`/`hashToken` de `auth/one-time-token.ts`)
- Al crear una ruta nueva en el frontend, agregarla a `RESERVED_SLUGS` (`register.dto.ts`)
- Un campo nuevo de `PATCH` que el panel manda se envía solo si cambió (un backend anterior lo rechazaría mientras se despliega)
- Interfaz: cada página cabe desde 280 px sin desplazamiento lateral; todo `input`/`select`/`textarea` mide 16 px en pantallas táctiles (`text-base sm:pointer-fine:text-sm`, como `fieldClass`); nunca `maximum-scale` ni `user-scalable=no`. Las horas se eligen con `TimePicker` (nunca `<input type="time">`) y se muestran con la utilidad `time`; el color con `ColorPicker` (nunca `<input type="color">`). Fechas largas con `capitalize` de `lib/format.ts`, nunca la clase CSS. Un cambio a la página pública se revisa en los tres estilos (Clásico, Vitrina y Portada). Detalle: `docs/claude/celular-y-diseno.md` y `docs/claude/pagina-publica.md`
- Una tabla nueva relacionada con un negocio se suma a `business-deletion.int-spec.ts` (el borrado del negocio debe llevársela). Un dato nuevo que se guarde, un proveedor nuevo o un cambio en los plazos actualiza `/privacidad` y `/terminos` y su fecha (`docs/claude/legal-y-datos.md`)
- Una regla que está en el backend y se repite en el panel va en `frontend/src/lib` (funciones puras) y se suma a `backend/src/shared-rules.spec.ts`

## Tests
- Jest en ESM (NestJS 12 es solo ESM); los servicios se prueban con un `PrismaClient` real. `npm run test:cov` corre unitarias e integración y falla si la cobertura baja del piso
- e2e con Playwright en `frontend/e2e/` (`npm run e2e`, con backend con `THROTTLE_LIMIT=1000`, frontend y el seed). Al crear una ruta nueva en el backend, agregarla a `PANEL_ROUTES` (casos `other`, `staff` y `reception`) o a `PUBLIC_ROUTES` de `api-isolation.spec.ts`
- Cada carpeta de `frontend/src/app` debe estar en `RESERVED_SLUGS`: lo revisa `auth-dto.spec.ts`
- Detalle (qué prueba cada spec, sesiones demo, `e2e/db.ts`, límite del login): `docs/claude/tests.md`

## Prisma y migraciones
- No editar migraciones ya aplicadas; crear nuevas con `npx prisma migrate dev --name ...`
- Detener el servidor antes de `prisma generate`/`migrate` (EPERM en Windows)
- Producción aplica migraciones con `prisma migrate deploy` al arrancar (Render)
- `/health/live` no debe tocar la base: es el Health Check Path de Render (reinicia el backend si no responde) y lo visita UptimeRobot; una falla pasajera de Neon reiniciaría el backend

## Seguridad
- NUNCA leer, mostrar ni commitear archivos `.env`, claves de Neon/R2/Resend, ni `age-key.txt`
- Los respaldos y dumps viven fuera del repo
- No ejecutar comandos destructivos ni contra producción sin confirmación explícita
- `.claude/settings.json`: un comando habitual nuevo se suma a `allow`; uno que toque producción o borre, a `deny` (gana sobre `allow`)

## Flujo de trabajo
- Una rama por función (`feat/...`, `fix/...`, `docs/...`), PR, CI en verde (`backend`, `frontend`, `integration`, `e2e`) y merge
- Los PR se mergean apenas el CI está en verde, con el merge automático de GitHub (mergear a `main` despliega a producción, y Reservahoy ya tiene usuarios reales). Hay dos excepciones, que se abren sin `--auto` y las mergea el dueño: lo que él diga que no se debe mergear solo y los cambios delicados (punto siguiente)
- Cambios delicados: cobros y pagos, sesión, roles y permisos, migraciones de Prisma, y guardar, exportar o borrar datos de clientes. Ante la duda, es delicado; si solo cambian textos, estilos o docs de esas áreas, no. El PR dice al inicio de su descripción "Cambio delicado: requiere revisión" y por qué. Lo revisa una sesión nueva, nunca la que lo escribió, con `/code-review high <n>`; quien lo escribió corrige lo que corresponda y anota en el PR qué encontró la revisión y qué descartó y por qué. Si un PR que ya tenía merge automático pasa a ser delicado, se desactiva antes de subir el commit
- Push y PR desde la carpeta local con la sesión de GitHub CLI del dueño (`gh auth login` + `gh auth setup-git`): `git push -u origin <rama>`, `gh pr create` y, enseguida (salvo en las dos excepciones de arriba), `gh pr merge <n> --auto --merge`. GitHub mergea solo cuando pasan los checks obligatorios y borra la rama remota (el repo tiene "Allow auto-merge" y "Automatically delete head branches"). Si se suben más commits al PR, el merge automático sigue activo. Si `gh` no está en el PATH, usar `C:\Program Files\GitHub CLI\gh.exe`. Nunca pedir ni manejar tokens: si la sesión vence, el dueño corre `gh auth login`
- `main` está protegida por un ruleset: solo se cambia por PR, exige `backend`, `frontend`, `integration` y `e2e` en verde y la rama al día con `main` (si quedó atrás: `gh pr update-branch <n>`). Si un check falla, el merge automático espera: arreglar en la misma rama y subir otro commit. Un job de CI nuevo que deba bloquear el merge se agrega también al ruleset
- Para volver a `main` tras un merge usar `git switch -C main origin/main`, nunca `git checkout main` con un `main` local desactualizado
- Tras mergear, borrar la rama y crear una nueva para el siguiente cambio
- Antes de commitear: `npx nest build` y `npm run lint` (backend; el lint falla también con avisos y lo corre el job `backend` del CI) y `npx tsc --noEmit` + `npm run lint` + `npm run build` (frontend)
- Todo cambio va con pruebas, y se corren antes de commitear: una regla o ruta nueva del backend lleva su caso en el `*.spec.ts` o `*.int-spec.ts` que corresponda (y en `api-isolation.spec.ts` si es ruta del panel), y un cambio que se ve en el navegador, su prueba e2e en `frontend/e2e/`. Antes de commitear se corre `npm run test:cov` (backend; corre las unitarias y las de integración y revisa el piso de cobertura) y las e2e de lo que se tocó (`npx playwright test e2e/<archivo>.spec.ts`), no solo la nueva: también las que pasan por la misma pantalla o ruta. Un arreglo de un error suma la prueba que lo habría detectado. Si alguna no se pudo correr (por ejemplo WebKit en local), se dice en el PR para que la revise el CI
- En efectos de React no llamar `setState` de forma síncrona: el efecto llama a una función que solo hace el fetch y guarda el resultado en el `.then` (regla de `eslint-config-next`)
- Cambios de interfaz: antes de mergear, levantar backend y frontend con el seed e iniciar sesión con Playwright para revisarlos en pantalla (escritorio y celular)
- Commits pequeños con prefijos `feat:`, `fix:`, `docs:`, `chore:`, `test:`
- La descripción de cada PR lleva una sección "Para revisar": los archivos modificados en orden de lectura, numerados, cada uno con una línea de qué mirar en él (si se suben más commits, se actualiza).
- Cuando el dueño quiere entender cómo se hizo una parte del proyecto, se le arma en el momento la lista de archivos en orden de lectura con lo que hace cada uno, a partir del archivo del área en `docs/claude/`, el código actual, el historial (`git log`, `git blame`) y las descripciones de los PR

## Cuidar el contexto
- `npm run test:cov` y Playwright en local muestran solo el resumen y las fallas; no cambiarles el reporte para ver más. Otra salida larga (logs, `git diff` grande, build con error) se filtra con `| tail -n 40` o `grep`, o se guarda en un archivo y se busca en él
- Los archivos grandes (`[slug]/page.tsx`, `charges.service.ts`, las specs de más de 20 KB) se leen por partes: `Grep` para ubicar y `Read` con `offset`/`limit`
- De `docs/claude/` se lee el archivo del área que se toca, no todos
- Una búsqueda que recorre muchos archivos (dónde se usa algo en todo el código) va a un subagente `Explore`, que devuelve solo la conclusión

## Pendientes conocidos
Ver `docs/claude/pendientes.md` (revisión legal, crear reservas desde el panel, recordatorios, permisos configurables, avisos de cancelación, entre otros).
