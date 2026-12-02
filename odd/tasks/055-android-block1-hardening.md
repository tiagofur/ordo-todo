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

## B2 — Completar el ciclo diario (propuesta, siguiente PR)
- [ ] **Foco de verdad:** entrada de Foco libre (sin tarea), pantalla completa de foco, mini-player visible en las 4 pestañas, resumen del día.
- [ ] **Captura:** botón `+` en Tareas (host de captura a nivel shell), FAB de Hoy visible durante foco.
- [ ] **Login:** "Olvidé mi contraseña" en AuthScreen (hoy sólo existe dentro de Ajustes).
- [ ] **Detalle:** escribir comentarios, color de etiqueta nueva (hoy gris fijo), protección de recurrencia avanzada estilo iOS (sólo lectura + "editar en la web").
- [ ] **Offline/alarmas:** auto-sync al recuperar red (listener o WorkManager ligero), petición de alarma exacta guiada.

## B3 — Funciones grandes (decisión del owner)
- [ ] Gestión de Proyectos + selector de Workspaces.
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
