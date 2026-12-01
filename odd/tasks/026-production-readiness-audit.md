# ODD 026 — Auditoría de producción y fixes (bugs, lógica, fugas, pérdida de datos)

> **Estado**: 🚧 EN EJECUCIÓN — auditoría completa; tandas 1 (F1–F10) y 2 (P0 seguridad/datos + offline honesto, F11–F22) aplicadas y verificadas; quedan P1 (decisiones owner) y resto de P0/P2. **Entrega**: cadena de PRs stacked #583–#594 (este commit, #583, solo incluye infra + este doc; los fixes de código llegan en los PRs siguientes de la cadena).
> **Fecha**: 2026-11-30 · **Origen**: request owner en chat (L1)
> **Alcance**: monorepo completo (backend, web, desktop, native, extension, webpage, infra/CI/deploy)

## Header

- **Objective**: dejar la app 100% funcional para producción — encontrar y corregir bugs, fallos de lógica, fugas de memoria, pérdida de datos y funciones no implementadas total/parcialmente.
- **Método**: 3 auditorías paralelas de código (backend+db+core / web+packages / desktop+native+extension) + verificación local de cada hallazgo crítico + gates reales (types, lint, unit, build, e2e contra BD limpia).
- **Delivery**: tandas por severidad; los fixes de esta sesión ya están en working tree (sin commit).

## Baseline verificado (2026-11-30, evidencia real)

| Gate | Resultado |
|---|---|
| `npx turbo run check-types` | ✅ 16/16 |
| `npx turbo run lint` | ✅ 6/6 |
| `npx turbo run test` | ✅ 24/24 — backend 1692, core 519, web 341, desktop 123, extension 39, packages resto |
| `npx turbo run build` | ✅ 16/16 |
| `npm run test:e2e` (backend, postgres limpio 5435 + migrate deploy) | ✅ 16/16 suites, 152 tests |
| `prisma migrate status` (dev docker 5434) | ⚠️ drift encontrado → corregido (ver F8) |
| Backend dev vivo (`:3101/api/v1/health/live` y `/ready`) | ✅ alive + ready |

**CLAUDE.md está desactualizado**: dice "526/633 tests (83%)" y NestJS 11; real: todos los tests verdes, NestJS 12, Prisma 7, prefijo `api/v1`, puertos 3100/3101 (README dice 3200). No usar CLAUDE.md como fuente de estado.

## Fixes aplicados esta sesión (verificados)

| # | Fix | Archivos | Evidencia |
|---|---|---|---|
| F1 | **IDOR creación de tareas vía PAT/MCP**: sin `assigneeId` en el DTO no se validaba la membresía del caller; v1/MCP no pasan por `CreateTaskGuard`. Ahora `TasksService.create` valida SIEMPRE al creador contra el workspace del proyecto (cubre todos los transportes). | `apps/backend/src/tasks/tasks.service.ts` + spec (2 tests actualizados, 1 regresión nueva) | jest backend 160/160, 1692 ✅ |
| F2 | **Focus score doble resta de pausas**: `duration` ya excluye pausas (entity `stop()`); se restaba `totalPauseTime` otra vez → score 0 sistemático persistido en DailyMetrics. | `apps/backend/src/timers/timers.service.ts` | timers.service.spec ✅ |
| F3 | **CsrfGuard nunca eximía `/auth/*` bajo el prefijo global** → `change-password` con cookie (web) daba 403. Ahora se quita `API_PREFIX` antes de comparar. | `apps/backend/src/common/guards/csrf.guard.ts` + spec (2 tests nuevos) | csrf.guard.spec ✅ |
| F4 | **Mini-timer desktop mostraba 404**: ventana nativa `#/mini-timer` sin ruta. Añadida ruta + link del 404 con `Link` (antes `<a href>` rompía el hash router). | `apps/desktop/src/routes.tsx` | vitest desktop 123/123 ✅ |
| F5 | **Fuga + tracking sin consentimiento**: `analytics-store` envolvía `window.fetch` en cada `visibilitychange` sin restaurar (cadena de wrappers creciente) y arrancaba sesión sin consentimiento. Eliminado el monkey-patch; gate de consentimiento. | `apps/desktop/src/stores/analytics-store.ts` | vitest desktop ✅ |
| F6 | **Notas web perdían texto**: el refetch de la invalidación pisaba el tipeo en vuelo y el guardado fallido no avisaba. Dirty-guard (`lastSavedRef`), `onError` toast, flush al desmontar. | `apps/web/src/components/notes/note.tsx` | check-types + vitest web ✅ |
| F7 | **Compose de test destruía el stack dev**: sin `name:` propio, el servicio `postgres` colisionaba con el dev (mismo proyecto `ordo-todo`) y `up -d postgres` recreaba `ordo-postgres-dev` con config de test. Añadido `name: ordo-todo-test`. | `docker-compose.test.yml` | `config -q` ✅; e2e corrido aislado ✅ |
| F8 | **Drift de migraciones en BD dev docker**: `20261128000000_project_owner_backfill` sin aplicar (el backend solo migra al arrancar; con `ownerId=NULL` los checks de owner rechazan mutaciones). Aplicada con `prisma migrate deploy`. | BD dev (5434) | migrate status ✅ |
| F9 | **Deploy fail-closed**: eliminados los `|| true` de lint/type-check en `deploy.yml` (deuda pagada: ambos comandos exit 0 verificados). | `.github/workflows/deploy.yml` | lint+types --workspaces exit 0 |
| F10 | **Ruta Traefik de producción**: healthcheck apuntaba a `/health` (404 → contenedor siempre unhealthy); sin Redis y `REDIS_ENABLED=false` (blacklist/sesiones en memoria). Corregido path, añadido servicio Redis + depends_on + defaults paridad Plesk, migrations desde `packages/db`. | `deploy/docker-compose.prod.yml` | `config -q` ✅ |

## Segunda tanda — P0 seguridad/datos + offline honesto (decisión owner L2)

| # | Fix | Archivos | Evidencia |
|---|---|---|---|
| F11 | **Refresh revocable**: logout revoca también el refresh; change-password y reset revocan TODOS los tokens del usuario (epoch por usuario con espejo en memoria + Redis). `refresh()` rechaza tokens previos al epoch. | `auth.service.ts`, `auth.controller.ts`, `token-blacklist.service.ts` | e2e auth-revocation 5/5 ✅ |
| F12 | **Sesiones reales**: `SessionsService` Redis write-through + espejo local (antes Map muerto sin callers). Login/register registran sesión; refresh rota (nueva sesión, vieja revocada) y exige sesión viva si el usuario tiene registros (`hasAnySession`, migración gradual de tokens legacy). `GET /sessions` y `DELETE /sessions/:id` operativos. | `sessions.service.ts`, `auth.service.ts`, `auth.controller.ts` | e2e: listar + revocar mata el refresh ✅ |
| F13 | **WS gateways blindados**: solo `tokenType=access`, blacklist check, usuario existente y no BLOCKED (antes cualquier JWT: refresh/reset/calendar-state). | `collaboration.gateway.ts`, `notifications.gateway.ts` + modules + specs | jest 160/160 ✅ |
| F14 | **Redis resiliente**: reconnectStrategy nunca se rinde (backoff techo 5s; antes moría tras 10 reintentos → fail-open permanente); `isConnected` se actualiza en error/end/ready; `existsStrict` propaga errores y la blacklist consulta el espejo en memoria ante outage. | `redis.service.ts`, `token-blacklist.service.ts` | jest ✅ |
| F15 | **Sesión expirada web con teardown**: `onAuthError` → invalida CSRF + evento `ordo:session-expired` → `queryClient.clear()` + redirect a login (antes UI "logueada" con todo 401). | `package-api-client.ts`, `providers/index.tsx` | check-types + vitest web ✅ |
| F16 | **Settings honestos**: toast de éxito solo en `onSuccess`, error siempre surfaceado; timer-settings merge local-wins (un write fallido ya no revierte la config del usuario). | `settings/page.tsx`, `timer-settings-provider.tsx` | vitest web ✅ |
| F17 | **currentUser unificado**: `useUpdateProfile` invalida también la key literal `['currentUser']` del auth-provider (identidad/admin ya no quedan stale). | `packages/hooks/src/hooks.ts` | vitest ✅ |
| F18 | **Offline honesto (decisión owner)**: `OrdoApiClient` rechaza mutaciones offline con error claro (no hay outbox; antes se perdían en silencio con la UI prometiendo sync). Topbars web+desktop muestran "Sin conexión — los cambios no se guardan" (i18n en/es/pt-br) y se retiró el indicador fake. Outbox real = feature futura (ODD aparte). | `packages/api-client/src/client.ts`, `topbar.tsx` (web), `TopBar.tsx` (desktop), `packages/i18n/locales/*` | gate 46/46 ✅ |
| F19 | **Templates desktop CRUD real**: hooks cableados a `/templates` del backend (antes list→[] y mutaciones console.warn con toast de éxito falso). | `apps/desktop/src/lib/api-client.ts`, `hooks/api/use-templates.ts` | check-types + vitest desktop ✅ |
| F20 | **Tray timer operativo**: los items del tray emiten el evento unificado `timer:action` (antes `tray-pomodoro-*` sin listeners). | `src-tauri/src/lib.rs` | `cargo check` ✅ |
| F21 | **Delete en task-card desktop**: el item rojo del menú borraba nada (console.log); ahora confirm + mutación + toasts (mismo patrón del detail panel). | `task-card.tsx` | vitest desktop ✅ |
| F22 | **Deep-link OAuth desktop**: solo se acepta `ordo://auth/callback` (antes cualquier `ordo://...?access_token=` fijaba sesión — session fixation). State criptográfico completo queda pendiente (requiere coordinación con backend). | `use-oauth-callback.ts` | vitest desktop ✅ |

**P0 restante (no abordado esta sesión)**: B5 OAuth social sin state/PKCE (login CSRF), B7 DailyMetrics atómico, B8 tiempo descartado en interrupt/switch, D4 refresh race entre ventanas desktop, W timer sound/username fail-open/collab socket stale rooms/estimatedMinutes/hydration dashboard, M13-M18 desktop, B1 (P1 decisión), billing B6 (P1 decisión).

## Tercera tanda — P0 restante (B5/B7/B8/D4 + quick wins)

| # | Fix | Archivos | Evidencia |
|---|---|---|---|
| F23 | **DailyMetrics atómico (B7)**: nuevo `incrementMetrics` en la interfaz core + implementaciones Prisma (backend Y web server repo) con `increment` a nivel BD, retry P2002 en el primer write del día y clamp a 0 de contadores decrementables. El use case ya no hace read-modify-write con valores absolutos (increments perdidos + 500 bajo concurrencia). | `packages/core` (provider+usecase), `apps/backend/src/repositories/analytics.repository.ts`, `apps/web/src/server/repositories/analytics.prisma.ts` | core 519/519, backend 1702, e2e timers-metrics ✅ |
| F24 | **Tiempo trabajado ya no se descarta (B8)**: stop sin completar, auto-stop al iniciar otra sesión y switch-task registran minutos+focus (pomodoro solo si completada). Duraciones no positivas se ignoran (pausas manipuladas → negativos que corrompían métricas). | `timers.service.ts` (+helper recordWorkMetrics), specs (test actualizado + 2 regresiones) | e2e: 10 min sin completar → minutesWorked=10/pomodoros=0; segunda sesión acumula 15/1 ✅ |
| F25 | **OAuth social con state nonce (B5, login CSRF)**: el guard siembra nonce aleatorio en cookie httpOnly `oauth_state_nonce` (10 min) y lo añade al state; el callback lo verifica con timing-safe compare y rechaza sin match. Un code+state del atacante ya no puede loguear a la víctima en su cuenta. Blacklist: sin Redis configurado usa solo el espejo (sin error por request). | `oauth-platform.guard.ts`+spec, `auth.controller.ts`+spec, `redis.service.ts`, `token-blacklist.service.ts`+spec | guard spec 10/10, controller CSRF tests, e2e oauth-consent ✅ |
| F26 | **Mutex de refresh entre ventanas desktop (D4)**: `DesktopApiClient.refreshToken` con lock+resultado en localStorage; main+mini-timer ya no compiten por el refresh single-use (la perdedora adopta el resultado publicado, sin 401→logout doble). | `apps/desktop/src/lib/api-client.ts` + test nuevo (2 instancias, 1 llamada de red) | vitest desktop 14 files/125 ✅ |
| F27 | **Quick wins web/ui**: `estimatedMinutes` inválido ya no bloquea el submit en silencio (error visible + aria-invalid + mensaje zod); dashboard sin hydration mismatch (rama horaria tras montar, determinista en SSR). | `packages/ui create-task-dialog.tsx`, `dashboard/page.tsx` | gate 46/46 ✅ |

**P0 restante tras esta tanda**: ~~web mediums~~ → cubiertos en F28 (PR12). Queda el inventario MEDIUM/LOW del doc (no bloqueantes de producción). **P1 (decisiones owner)**: borrado de cuenta en cascada, billing invoice.paid, Android keystore/iOS App Group.

## Cuarta tanda — web mediums (F28, PR12)

| # | Fix | Archivos | Evidencia |
|---|---|---|---|
| F28 | **Web mediums**: (1) sonidos del timer nunca sonaban (AudioContext suspended sin resume, creado en mount sin gesto) + leak de contexts por remount → lazy en playSound + resume() + close al desmontar; iconos de notificación apuntaban a paths inexistentes → /icons/icon-192.png. (2) Username check fail-open (fetch a ruta relativa inexistente en Next → 404 → "available") → usa el cliente inyectado (checkUsernameAvailability), fail-closed (isAvailable null + mensaje), cleanup de timeout y guard de mounted; profile-general-tab pasaba {} como cliente → packageApiClient real. (3) Collaboration socket re-unía rooms stale tras reconnect (closure inicial) → refs de workspace/task actuales en connect/cleanup. | `use-timer-notifications.ts`, `use-username-validation.ts`+test, `profile-general-tab.tsx`, `use-collaboration-socket.ts` | hooks 171/171, gate turbo 46/46 ✅ |

## Hallazgos pendientes (verificados en código por las auditorías; spot-check local de los críticos)

### Backend — CRITICAL / HIGH

- **B1 (CRIT) `DELETE /users/me` destruye datos de terceros**: hard-delete de `User` con cascadas `Workspace.owner→Cascade`, `Project→Workspace`, `Task→Project` (`schema.prisma:739,923,1002`). Un owner borra su cuenta y se llevan TODOS los proyectos/tareas/comentarios/sesiones de los demás miembros. No cancela Stripe (sigue cobrando), no borra ficheros de uploads. `users.service.ts:423-434`, `user.repository.ts:252-256`. **Requiere rediseño (decisión owner)**: bloquear si posee workspaces compartidos / transferir ownership / soft-delete+anonimizar; cancelar Stripe; limpiar uploads.
- **B2 (HIGH) Sesiones y revocación muertas**: `sessions.service.ts` Map en memoria, `createSession()` sin callers, `refresh()` no consulta `isValidSession`; `revokeSession`/`revokeAllOtherSessions` no hacen nada; `GET /sessions` siempre `[]`. Logout/change-password/reset-password **no revocan refresh tokens** (7d) → imposible matar una sesión comprometida. `auth.service.ts:378-403,670-714,775-812`.
- **B3 (HIGH) WS gateways aceptan cualquier JWT** (refresh, reset, calendar-state) sin `tokenType`/blacklist/BLOCKED: `collaboration.gateway.ts:99`, `notifications.gateway.ts:122`.
- **B4 (HIGH) Redis fail-open + sin reconexión**: `redis.service.ts:75-80` reconnectStrategy se rinde tras 10 reintentos para siempre; `exists()` error→false; `isBlacklisted` catch→false → tokens revocados vuelven a valer tras outage; `blacklist()` traga errores.
- **B5 (HIGH) OAuth social sin state/PKCE** (login CSRF): `oauth-platform.guard.ts:18-22` lo admite; `PkceService` existe pero `verifyChallenge` no tiene callers. (El OAuth server de MCP sí es correcto.)
- **B6 (HIGH) Planes de pago prometen 500 créditos IA/mes y no hay refill**: `invoice.paid` es no-op (`billing-webhook.service.ts:113-116`); `aiCreditsPerMonth` no se referencia en backend. Cliente Pro agota el trial y no puede usar IA nunca.
- **B7 (HIGH) DailyMetrics read-modify-write sin transacción** (`update-daily-metrics.usecase.ts:27-96`, `analytics.repository.ts:28-53` upsert absoluto): increments perdidos bajo concurrencia + P2002→500 en el primer write del día.
- **B8 (HIGH) Tiempo trabajado descartado** en stop sin completar, auto-stop y switch-task (`timers.service.ts:190`, `start-timer.usecase.ts:17-21`, `switch-task`): analytics infra-cuenta trabajo real.

### Backend — MEDIUM (selección; lista completa en transcripts de auditoría)

- Pause/resume con timestamps del cliente y sin guards de estado → duración manipulable, `activeSeconds` negativo corrompe métricas (`pause/resume-timer.usecase.ts`, entity sin clamp).
- XP/pomodoro farming: cualquier WORK completada (30s) cuenta 1 pomodoro + XP; `StopTimerDto.sessionId` ignorado.
- Cron "long work session" muerto (query con userId 'system' + rango contradictorio, `smart-notifications.service.ts:110-121`); recordatorios de due-date para tareas en papelera (sin filtro `deletedAt`).
- **Reports IA fake cobrados**: sin GEMINI key o ante error devuelve `getMockReport()` y se cobran 5 créditos (`gemini-ai.service.ts:913-1095`, `ai.service.ts:486-488`).
- Admin "grant Pro N días" no expira nunca (`plan-limits.service.ts:50-83` ignora `stripeCurrentPeriodEnd`).
- JWT rotation endpoint no-op que reporta éxito (`jwt-rotation.service.ts:44-56`).
- **SSRF en webhooks salientes**: solo check https, sin bloqueo de IPs privadas (`webhooks.service.ts:56-66`).
- Uploads huérfanos: `cleanOrphanedFiles()` sin callers; cascades borran filas pero no ficheros → disco sin límite.
- Emails de reset/invitación fallan en silencio (`SendEmailResult` ignorado; mock mode devuelve success:true).
- Billing lifecycle sweeps sin guard de estado (pisan webhooks concurrentes).
- Search semántico devuelve tareas de papelera y no incluye tareas asignadas en workspaces compartidos.
- `WsThrottleGuard` Map sin evicción; `DEFAULT_ADMIN_EMAILS=['tiagofur@gmail.com']` hardcoded; timers pueden trackear/mutar tareas de otro usuario (sin ownership check en start/switch); bucketing de DailyMetrics en TZ del servidor; focus score last-write-wins.
- E2e gaps: sin cobertura de timers, billing, auth refresh/logout/reset/change-password, sessions, attachments, analytics, MCP, webhooks, search, notifications, gamification, deleteAccount.

### Web — CRITICAL / HIGH

- **W1 (CRIT) Offline sync es fachada**: `queueAction`/`addPendingAction` sin callers de producción; topbar muestra "Synced"/pendientes sobre una cola vacía; SW background-sync nunca registrado y con URL de replay incorrecta. Offline las mutaciones fallan y se pierden. `sync-store.ts:170`, `topbar.tsx:78`, `public/sw.js`. **Decisión owner: outbox real vs UI honesta.**
- **W2 (HIGH) Settings mienten "Guardado"**: `updatePreferences.mutate` + `toast.success` inmediato sin onError (`settings/page.tsx:124-156`); timer-settings-provider merge backend-wins + write solo localStorage → config revertida si falla el backend.
- **W3 (HIGH) Sesión expirada sin teardown**: `packageApiClient` sin `onAuthError` → UI sigue "logueada" con todo 401; sin redirect a login ni clear de QueryClient.
- **W4 (HIGH) Dos caches de currentUser divergentes**: auth-provider `['currentUser']` vs hooks `['user','current']`; `useUpdateProfile` no invalida la primera → identidad/admin stale hasta reload.

### Web — MEDIUM (selección)

- Sonidos de timer nunca suenan (AudioContext suspended sin resume, autoplay policy) + leak de contexts; iconos de notificación con path incorrecto.
- Username check fail-open (fallback relativo 404 → "available") + sin AbortController/cleanup.
- Collaboration socket re-une rooms stale tras reconnect (deps `[enabled]`).
- `estimatedMinutes` inválido bloquea submit sin feedback (solo se renderiza error de title).
- Profile security: "Google Connected" y "last changed 3 months ago" hardcoded/fake.
- PWA shortcuts dispatch eventos sin listeners + toasts fantasma duplicados con los handlers reales.
- **Web Push no implementado**: la suscripción nunca se envía al backend; `subscribe()` sin callers de producción.
- `api-instance.ts` exportado: baseURL siempre localhost + tokens localStorage (landmine para consumidores).
- Retry del api-client repite POSTs no idempotentes (latent, web no activa retry).
- `env.ts` default NEXT_PUBLIC_API_URL=localhost en prod sin fail-fast.
- Dashboard hydration mismatch (rama horaria en render) + strings English hardcoded.
- "Change Avatar" sin onClick; "Remember me" decorativo; links /terms y /privacy → 404.
- Ambient synthesizer ctx nunca cerrado; object URLs de attachments sin revoke al cancelar; notificaciones double-polling 30s sin invalidación por socket; CSRF cache sin single-flight.

### Desktop — CRITICAL / HIGH

- **D1 (CRIT) Offline inexistente con UI que lo promete**: `offline-sync-store.addOperation` solo llamado por tests; indicadores/diálogos de sync nunca montados o no-op; stores Electron fantasma (`window.electronAPI`); `syncProjectOperation`/`syncWorkspaceOperation`/`syncSessionOperation` son comentarios "(omitted for brevity)" que se cuentan como sincronizados. README/CHANGELOG prometen SQLite+LWW que no existe (sin dependencia sqlite). **Misma decisión owner que W1.**
- **D2 (HIGH) Auto-updater fake**: `useAutoUpdater` setTimeout→'not-available'; download/install vacíos; sin tauri-plugin-updater. No hay camino de actualización en producción.
- **D3 (HIGH) Templates CRUD fake-success**: `use-templates.ts` list→[], mutaciones console.warn+`{}`; la UI toast-ea "Template created". Backend SÍ tiene `/templates` completo → cablear.
- **D4 (HIGH) Refresh race entre ventanas**: dedupe por instancia; main+timer refrescan el mismo refresh token single-use → el perdedor fuerza logout de ambos. Android ya lo resolvió con RefreshGate; desktop no.
- **D5 (HIGH) Deep-link OAuth sin state ni path**: cualquier `ordo://...?access_token=...` fija sesión (session fixation). `use-oauth-callback.ts:48-66`. Tokens además viajan en query string.
- **D6 (HIGH) Tray timer muerto**: `tray-pomodoro-start`/`toggle` emitidos sin listeners; delete de task-card no-op (`task-card.tsx:160`).
- **D7 (HIGH) Android release no publicable**: sin signingConfig ni minify; debug apunta a producción por defecto; `gradle-daemon-jvm.properties` sin trackear.
- **D8 (HIGH) Tokens siempre espejados a localStorage + CSP null** (`storage.ts:53-98`, `tauri.conf.json:49`): XSS exfiltra ambos tokens; store y localStorage pueden divergir.

### Desktop/Native — MEDIUM (selección)

- Sync engine con guard por llamada (POSTs duplicados si se activara); interval IDs en localStorage; `listen()` sin cancelled-flag en 3 de 4 métodos del bridge; indicador de sync montado es ficción Electron; "Retry Failed" no reintenta failed; conflictos nunca detectados (match por string 'conflict') y LWW es local-always-wins con `updated_at` NaN; actividades de tarea siempre `[]`; "Google Connected" fake + Connect/Upgrade sin handler; reportes mensuales generables pero invisibles; AudioContext por notificación sin close; "minimize to tray" sin implementación; badge Rust stub; deep-links no-auth muertos; duración de sesión analytics siempre 0.
- Native: Android sin intent-filter `ordo://` (PRODUCT.md lo claims), auth solo email (OAuth users no pueden entrar en móvil), iOS App Group sin aprovisionar; emulator smoke pendiente (ODD 050).
- Webpage: auth-context llama a `ordotodo.app/api/v1` (host equivocado; API vive en `api.ordotodo.app`) y borra el token al fallar.
- Extension: completa y sólida; solo lista proyectos del primer workspace.

### Infra / docs

- `npx -y prisma@7` floating en migrations (ambas rutas) → pinear a la versión del lockfile (7.10.1).
- `docker-compose.yml` raíz: solo postgres con credenciales dev (trampa de documentación).
- Deploy workflow no corre unit/e2e propios (depende de CI del mismo push, sin gate entre workflows); `skip_tests` de emergencia existe.
- Backups: cron diario documentado (RUNBOOK §5 / setup-vps.sh) — **verificar en el VPS que existe y que la copia sale del servidor** (no verificable desde aquí).
- E2E local: el puerto 5432 del compose de test choca con postgres del host en esta máquina (workaround: override de puerto; valorar `TEST_DB_PORT` configurable).
- CLAUDE.md/README desactualizados (módulos, versiones, puertos, estado de tests); `apps/mobile` retirado pero con corpses de build en disco.

## Decisiones pendientes (owner)

1. **Offline (W1/D1)**: ¿outbox durable real (patrón Android Outbox) cableado a las mutaciones, o retirar la promesa y mostrar estado honesto "offline — los cambios no se guardan"? Implementar outbox web+desktop es feature de varios días; retirarla es rápido y honesto.
2. **Borrado de cuenta (B1)**: ¿bloquear si posee workspaces con otros miembros, transferir ownership, o soft-delete+anonimización? + cancelar Stripe + limpiar uploads.
3. **Sesiones/revocación (B2/B3/B4)**: persistir sesiones (DB/Redis), cablear createSession en login/OAuth, validar en refresh, revocar refresh en logout/change/reset, tokenType+blacklist+BLOCKED en WS, Redis reconnect+fail-closed.
4. **Billing (B6)**: implementar refill en `invoice.paid` + enforcement de `aiCreditsPerMonth` (o ajustar la promesa de planes).
5. **Features fake (D2/D3/D6, W push, badges)**: cablear lo que tiene backend (templates, tray, delete) y decidir updater (requiere claves de firma) vs retirar UI.
6. **Android/iOS (D7)**: signing keystore + minify + trackear gradle-daemon-jvm.properties; App Group iOS; smoke real en emulador.

## Plan propuesto

- **P0 (seguridad/datos, sin decisión producto)**: B3, B4, B5, W3, W4, W2, D4, D5, D6, D3, B7, B8 + clamp pause/resume. Tests e2e nuevos para auth refresh/logout/change-password y timers.
- **P1 (decisiones owner)**: B1 rediseño, offline W1/D1, billing B6, sesiones B2.
- **P2 (higiene funcional)**: search papelera/asignadas, recordatorios papelera, cron 2h, reports IA fake (no cobrar sin IA), grant Pro expiry, JWT rotation real o retirar, SSRF webhooks, uploads cleanup, emails fail-loud, XP farming.
- **P3 (docs/infra)**: actualizar CLAUDE.md/README, pinear prisma, TEST_DB_PORT, borrar corpses mobile, verificar backups VPS, parity native.

## Verification

- `npx turbo run check-types lint test build` → todo verde (evidencia arriba).
- Backend: `cd apps/backend && NODE_OPTIONS=--experimental-vm-modules npx jest` → 160/160, 1692.
- E2E: postgres aislado (proyecto `ordo-todo-test`, puerto libre) + `prisma migrate deploy` + `npm run test:e2e` → **17/17 suites, 157 tests** (incl. `auth-revocation.e2e-spec.ts` nuevo, 5 tests).
- Rust desktop: `cargo check` (toolchain rustup) → exit 0 tras F20.
- Compose: `docker compose -f deploy/docker-compose.prod.yml config -q` y `-f docker-compose.test.yml config -q` → OK.
- Tanda 2: gate `check-types test` 40/40 + `build` 16/16. 41 archivos, +894/−212 (sin commit).

## Log

- **L1** (2026-11-30, owner, verbatim): "revisa la app por bugs, fallos de logica, fuga de memoria o perdida de datos... que funciones no estan implementadas total o parcialmente, etc.. tenemos ya que dejar esta app 100% funcional a produccion"
- **L2** (2026-11-30, sesión): auditoría completa (3 agentes + verificación local), baseline verde, F1–F10 aplicados y verificados. Incidente operativo: el compose de test sin nombre de proyecto recreó el postgres dev (F7 lo corrige); stack dev restaurado y migración pendiente aplicada (F8), sin pérdida de datos.
- **L3** (2026-11-30, owner): elige "P0 seguridad/datos" + "Offline: UI honesta ya". Tanda 2 (F11–F22) aplicada: revocación de refresh/sesiones reales/WS/Redis, teardown de sesión web, settings honestos, offline honesto con guard de mutaciones, templates/tray/delete desktop, deep-link path check. Evidencia: e2e auth-revocation 5/5, suite e2e completa, gate turbo types+tests+build, cargo check.
- **L4** (2026-11-30, sesión): "sigamos" → tanda 1 commiteada en 10 work-units (rama fix/production-readiness-026) + tanda 3 (F23–F27): DailyMetrics atómico, tiempo en interrupt/switch, OAuth state nonce, mutex refresh desktop, quick wins ui/web. Evidencia: e2e 18/18 suites 158 tests, backend 1702, core 519, desktop 125, gate turbo 46/46. Hallazgo colateral: web tiene su propio PrismaAnalyticsRepository (src/server/repositories) que también implementa la interfaz core — actualizado en F23.
- **L5** (2026-11-30, owner): "preparamos los PRs y seguimos con web mediums" → cadena de 11 PRs stacked (#583–#593, todos ≤400 líneas, sin size:exception; auth partido en 3 slices y analytics en 2; contenido de la cadena idéntico a la rama verificada). PR12 con F28 web mediums sobre el tope. P0 de la auditoría cerrado; quedan MEDIUM/LOW no bloqueantes y P1 con decisiones owner.
- **L6** (2026-11-30/12-01, sesión + owner): "p2" → tanda P2 completa aplicada, revisada y MERGEADA en producción: cadena #597–#602 (squash uno a uno con CI 9/9 por PR y revisor independiente por slice). Fixes: reports IA sin mock cobrado (503/502 honesto) + IDOR project report, SSRF webhooks (util nuevo con DNS fail-closed + redirect:error), papelera/visibilidad en search+notifs y cron real de sesiones largas (fix de revisión: pauseData wrapper), Pro regalado con expiración + sweeps updateMany atómicos + grantPro normaliza stripeSubscriptionId, timers clamp/ownership/XP≥5min (flip IN_PROGRESS solo owner/assignee), throttle evicción, uploads cleanup diario, jwt-rotate 501 honesto, emails fail-loud, webpage API_URL sin doble /api/v1, #550 pt-br (lowerCaseLng), fugas audio/object-URLs y UI honesta. Evidencia: e2e 18/18 suites 159 tests contra postgres aislado, gate turbo 46/46 + build 16/16, deploys verdes. Issues: #550 CERRADO. Quedan P1 (B1/B6 → L7) y P2 menores documentados en los PRs.
- **L7** (2026-12-01, owner): "hagamos tu recomendación" → P1 en marcha: **B6** refill mensual de créditos IA en `invoice.paid` (PLANS[].limits.aiCreditsPerMonth, idempotente por invoice id vía ledger + guard de evento refill) y **B1** `DELETE /users/me` seguro (409 WORKSPACE_OWNERSHIP_TRANSFER_REQUIRED si posee workspaces con otros miembros, cancelación inmediata de Stripe —aborta el borrado si Stripe falla—, limpieza de ficheros /uploads/ locales que quedarían huérfanos, y solo entonces cascada). Pendiente de PR/revisión al cierre de esta entrada.