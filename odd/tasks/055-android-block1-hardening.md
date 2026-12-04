# ODD 055 — Android daily driver, ronda 2: estabilidad (B1) y funciones (B2/B3)

**Fecha:** 2-dic-2026 · **Issue:** — · **Prioridad:** P1
**Origen:** auditoría completa de `apps/native/android` (68 archivos Kotlin, 38 suites de test) comparada contra iOS (`apps/native/ios`), los ODD 050–053 y el mapa del backend/web. La base técnica es sólida, pero había 4 crashes seguros en Android 13–15+ y ~14 bugs funcionales que rompían el día a día.

**Criterio de éxito del Bloque 1:** el owner instala el APK en su smartphone físico y el ciclo diario (login → hoy → captura → foco → recordatorios) funciona sin crashes ni mensajes falsos.

---

## B1 — Estabilidad (ESTA PR)

### Crashes (4)
- [x] **C1** Quick Settings tile crasheaba en Android 14+ (`startActivityAndCollapse(Intent)` prohibido con targetSdk≥34) → variante `PendingIntent` (`QuickCaptureTile.kt`).
- [x] **C2** Ajustes → Idioma crasheaba en Android 13+ (`ACTION_APP_LOCALE_SETTINGS` sin data `package:`) → URI + fallback a detalles de la app (`SettingsScreen.kt`).
- [x] **C3** Parar el foco desde alarma/notificación crasheaba en segundo plano (`FocusService.stop` usaba `startService`) → `stopService` + `stopForeground` en `onDestroy`; `start`/`sync` blindados contra rechazo de FGS en background.
- [x] **C4** Reiniciar el teléfono podía crashear en Android 15+ (`FocusBootReceiver` arrancaba FGS `specialUse` desde BOOT_COMPLETED sin sesión activa) → sólo sincroniza si `FocusStore` tiene sesión.

### Bugs funcionales (10+)
- [x] **F1** Guardar el detalle abierto desde Tareas congelaba la pantalla con spinner (el cierre dependía de un evento que sólo HoyScreen colecciona) → el VM cierra el detalle en éxito.
- [x] **F2** Edits offline corrompían el PATCH (`JsonNull`→`"null"`, `estimatedMinutes`→`"30"`, recurrencia→blob string; 400 y pérdida silenciosa) → `OutboxOp.EditTask.patch: Map<String, JsonElement>` real; test de round-trip.
- [x] **F3** Tareas creadas offline no se podían editar (Save nunca habilitado, `original == null`) → baseline local (`TaskEditState.localBaseline`) y Guardar actualiza el create encolado.
- [x] **F4** 6 acciones mostraban snack equivocado (cambiar tarea de foco = "error de red" en éxito; triaje/replan/rituales = "Completada" genérica) → mapeo completo de eventos.
- [x] **F5** Hábitos: stepper pasaba de 10 y bloqueaba Guardar; no se podía borrar la hora (explicit `JsonNull`) ni volver a "Cuando sea" (`ANYTIME` real) (`HabitSheet`/`HabitEdit`).
- [x] **F6** "Hecho" desde la notificación de hábito usaba la cola legacy `HabitSync` (perdía offline y no actualizaba caché/widget) → outbox unificado + drain best-effort; migración legacy ya no strandea ops viejas.
- [x] **F7** Doble envío a la API: toggle en Tareas (outbox + llamada directa) y receptores de recordatorios (enqueue + llamada directa) → un solo escritor (outbox) con drain inmediato best-effort.
- [x] **F8** Foco desincronizado: pausar/parar/terminar desde notificación o alarma dejaba el mini-player congelado (el VM sólo reconciliaba al arrancar) → `FocusStore.flow()` observado; parar desde la app aplica la regla 80% (`stopFromUi`), igual que la notificación.
- [x] **F9** Cerrar sesión / borrar cuenta dejaban caché, outbox, foco, alarmas y widget del usuario anterior → `clearAccountData()` (tokens al final).
- [x] **F10** Recordatorios sin antelación tras reboot (lead reseteado a 0) y sólo de tareas de HOY → boot lee `AppSettings.reminderLeadMinutes` y fusiona `DayStore.loadTasks()`; el feed del app shell también.
- [x] **F11** Filtro fantasma en Tareas: el proyecto elegido bajo "Proyectos" seguía filtrando "Próximas"/"Sin fecha" sin aviso → reset al cambiar de segmento; acciones sobre filas refrescan Tareas (`onQueueChanged` en mutaciones de Hoy).
- [x] **F12** Vencidas >5 quedaban ocultas para siempre → expandir/colapsar "Ver todas (N)" (i18n trilingüe vía codegen).
- [x] **F13** Chips de captura insertaban "hoy/mañana" fijos en español y apilaban fechas (ganaba la primera) → tokens por locale ES/EN/PT y reemplazo del span existente.
- [x] **F14** Permiso `POST_NOTIFICATIONS` sólo se pedía al iniciar foco → se pide al entrar a Hoy; ícono de notificaciones monocromo nuevo (`ic_notification`, el launcher adaptativo se veía como cuadro blanco).
- [x] Pulido: spinners dimensionados en botones (Auth/Focus), tira de días de hábitos i18n (`habits_strip_days`).

**Tests:** 241 JVM (0 fallos) — +2 hábitos (null explícito, ANYTIME), +1 outbox (tipos JSON en el round-trip del patch). `assembleRelease` (R8) y `assembleDebug` verdes. Smoke en emulador: arranque sin crashes.

---

## B2 — Completar el ciclo diario (IMPLEMENTADA, PR en vuelo)
- [x] **Foco libre:** entrada sin tarea (`requestFreeFocus`) desde el día vacío de Hoy y desde `ordo://foco` (que abre la pantalla completa si hay sesión viva); presets 15/25/50 + sin límite ya existentes.
- [x] **Pantalla completa de foco** (`focus/FocusScreen.kt`): countdown grande con anillo, modo, pausa/reanudar, skip con regla 80%, stop con confirmación, cambiar tarea y resumen del día (pomodoros + minutos vía `/timers/stats`).
- [x] **Mini-player global:** vive en el shell (bottomBar encima de la NavigationBar; overlay en layout expandido) — visible en las 4 pestañas; el título abre la pantalla completa.
- [x] **Captura a nivel shell:** la hoja de captura vive en `OrdoNav`; el VM cierra la hoja al crear (nada de cierres por eventos); botón `+` nuevo en Tareas; FAB de Hoy visible durante foco (se eleva sobre el mini-player).
- [x] **"Olvidé mi contraseña" en el login** (`AuthScreen` + `AuthSession.sendPasswordReset`): diálogo con email prellenado; verificado E2E (200 + confirmación).
- [x] **Insignia Top 3:** estrella ámbar en las filas de Hoy para las tareas de `ritual.morningTop3` (CD accesible).
- [x] **Comentarios escribibles:** caja en el detalle (`POST /comments`); las capturas locales sin id de servidor no comentan aún.
- [x] **Etiquetas con color:** paleta de 10 presets al crear (antes nacían gris fijo #6B7280).
- [x] **Recurrencia avanzada protegida:** `interval > 1` o `dayOfMonth` se muestran "Personalizada" (solo lectura) + "Editar en la web" — el dropdown antiguo las pintaba como "Ninguna" y un tap las borraba.
- [x] **Auto-sync al volver la red:** `NetworkCallback` en el shell → pull-to-refresh con debounce (coalesce wifi+celda).
- [x] **Fila de alarmas exactas** en Ajustes (estado honesto + botón Conceder en Android 12+).

### Bugs reales cazados por el smoke E2E (backend dev + cuenta probe)
1. **CRASH al iniciar sesión:** el auto-sync registraba `NetworkCallback` sin `ACCESS_NETWORK_STATE` en el manifest → `SecurityException` en cada login firmado. Fix: permiso añadido.
2. **El foco NUNCA pudo arrancar en las nativas:** `POST /timers/start` rechaza `durationMinutes` ("property should not exist") → 400 siempre. Mismo "no server contract" que iOS dejó diferido en ODD 052. Fix: `StartTimerDto.durationMinutes?` (1..600) + pass-through al use case (`TimeSession.duration` ya era opcional en DB); test de backend; Android mapea `duration`→`durationMinutes` del payload activo (`@SerialName`).

**Ronda de revisión #614 (3 P2 + 6 P3 corregidos en el mismo PR):** comentarios bloqueados con hint honesto en capturas locales; snackbars de Hoy/Foco movidos al shell (funcionan desde cualquier pestaña); layout expandido reserva hueco sobre el mini-player; FAB sin doble offset; diálogo de stop solo cuando NO acredita; título "Foco libre" en sesiones sin tarea; estado focus-screen sobrevive rotación (rememberSaveable); color de etiqueta ahora se pinta en los chips del detalle.

**Verificación B2:** 242 tests Android (0 fallos) + 26 tests backend timers (incluye pass-through de duración) · `assembleRelease` (R8) y `assembleDebug` verdes · smoke E2E en emulador contra backend dev: login → permiso → captura → foco libre (deep link) → sesión viva → mini-player en 2 tabs → pantalla completa → stop con 200.

## B3-1 — Proyectos + Workspaces en móvil (IMPLEMENTADA, PR en vuelo)
Elección del owner (de la tanda B3: proyectos/workspaces, bandeja, calendario, notas, chat IA, adjuntos).

**Contrato (exploración completa del backend):**
- `POST /projects` `{name, workspaceId, color?}`; `PUT /projects/:id` parcial; `PATCH /projects/:id/archive` = **toggle** sin body; `GET /projects/all` = no borrados **incluidos archivados**, cross-workspace por membresía (filtro local); trash (`DELETE`+`restore`+`permanent`) queda para la web.
- `GET /workspaces` `{id, name, slug, color, ownerId, isArchived, stats}`; **el workspace activo no existe server-side** → se recuerda en `AppSettings` y se filtra local.
- Usuario solo = OWNER (todo permitido). **Límites FREE: 3 proyectos/workspace y 1 workspace** → `402 PLAN_LIMIT_REACHED` (snackbar dedicado). Un registro nuevo **no trae workspace** → flujo "crear espacio" primero.

**Implementación (Android):**
- `NativeProject` += `archived`/`description`; `ProjectsRepository` (create/update/archive-toggle) y `WorkspacesRepository` (list/create) nuevos; `AppSettings.activeWorkspaceId`.
- `TasksViewModel`: workspaces + workspace activo (persistido, validado contra la lista), CRUD/archivo de proyectos con snackbars, 402 mapeado (`isPlanLimitError`), filtro de tareas por workspace en `visible()` (las express, sin proyecto, se ven en todos).
- `TasksScreen` segmento Proyectos = gestor sereno: chip de workspace (dropdown si >1), "+ Nuevo proyecto" (diálogo nombre + paleta 10 colores), long-press en chip → renombrar/archivar, sección "Archivados (N)" colapsable con desarchivar; estado vacío "Crear espacio de trabajo" para cuentas nuevas; los pickers del detalle no ofrecen archivados.
- Helper puros + tests: `activeProjects`/`archivedProjects`/`defaultWorkspaceId`/`isPlanLimitError`.

**Verificación:** tests puros nuevos (248 total, 0 fallos), `assembleRelease` verde, smoke E2E contra backend dev (crear workspace → crear proyecto → renombrar → archivar → desarchivar).

**Bugs de contrato cazados por el smoke B3-1 (3):**
1. **PUT vs PATCH:** `PUT /projects/:id` es el verbo del update; Android enviaba PATCH → 404. `ApiClient.put` añadido y usado.
2. **`GET /timers/stats` rechaza `date`** ("property should not exist" — el `@ApiQuery date` de Swagger está desactualizado; el DTO solo acepta `startDate`/`endDate`) → los stats de hoy del móvil daban 400 siempre → Android envía `startDate=endDate=día`.
3. **El modelo de stats nunca coincidió con la respuesta real** (`totalMinutesWorked`/`pomodorosCompleted`/`avgFocusScore` vs los nombres inventados de Android) → estadísticas de foco SIEMPRE en cero. Modelo alineado a la respuesta real con getters estables (`totalWorkMinutes`/`completedPomodoros`) para la UI.

Nota: el entorno dev no aplica el tope FREE de proyectos (el 4º pasó 201) — el snackbar de 402 queda cubierto por test unitario (`isPlanLimitError`) y se validará con el plan real del owner.

## B3 restante (pendiente decisión owner)
- [x] Gestión de Proyectos + selector de Workspaces (B3-1 arriba).
- [ ] Vista Calendario (días/semana).
- [ ] Notas rápidas.
- [ ] Bandeja de notificaciones in-app (`/notifications`) y push FCM después (backend sin registro de device-tokens, T17 sigue bloqueado).
- [ ] Chat IA en móvil.
- [ ] Adjuntos en tareas.

## Notas / gotchas
- `strings.xml` es GENERADO: toda cadena nueva va a `packages/i18n/src/locales/*.json` (namespace `Native`) + `npm run generate -w @ordo-todo/native-codegen`.
- `OutboxOp.EditTask` cambió de `Map<String,String?>` a `Map<String,JsonElement>`; los ops viejos en DataStore siguen decodificando (strings planos = JsonPrimitives válidos).
- El ` FocusService.stop` usa `stopService` desde receptores; `start/sync` toleran rechazo de FGS en background (Android 12+).
- Release sin `keystore.properties` compila `app-release-unsigned.apk` (4.7 MB con R8). Para el teléfono del owner: `app-debug.apk` (43 MB, app "Ordo dev", apunta a producción).
- Emulador local: arrancar con tarea de fondo del harness (nohup muere); `adb kill-server` afecta a otras sesiones que usan adb — avisar si hay sesiones Android paralelas.
