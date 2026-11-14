# ODD 053 — iOS: pulir el núcleo, podar el exceso

> Estado: EN CURSO — S1
> Fecha: 2026-11-13 · Owner: sesión actual · Issue #528

## Header

- Objective: la mejor versión de la app iOS como **extensión enfocada** de web/desktop — sin funciones nuevas, corrigiendo bordes y podando lo que abruma.
- Branch: `odd/053-ios-focus-polish` (slices S1-S5, commit por unidad).
- Delivery strategy: ask-on-risk. Fuera de alcance (decisión owner): recordatorios por tarea, widget interactivo, etiquetas editables, day-plan, dictado, Sign in with Apple, chips con pickers, job iOS en CI.
- Test runner: nuevo target OrdoTodoTests (Swift Testing) + `xcodebuild build` por slice + verificación en simulador (iPhone 18 Pro, UDID 80547AB1) contra backend dev (localhost:3101 con URL temporal revertida antes del commit).

## Specs

- S1 — Confianza en Hoy: anillo honesto (gauge = done/total, minutos como caption), fecha en cabecera (contrato boceto `lista-del-dia.html`), errores visibles siempre (InlineErrorBanner), eliminar con deshacer (overlay 5 s), vencidas plegadas si >5 + "Pasar a hoy" en lote, swipe "Mañana", pendingSync real fusionando Outbox.
- S2 — Un solo estado: HabitsViewModel compartido por environment; una sola CaptureSheet (router); reset forcedProjectId; captura desde Hoy sin fecha → planifica hoy; foco libre (15/25/45/60), guard sin sesión, restore con título, reload de config tras guardar Pomodoro.
- S3 — Ritual arreglado: sugeridas con títulos (resueltas contra hoy), cierre 1 acción primaria + menú, icono moon de noche.
- S4 — Poda y marca: 4 tabs (fuera Buscar; fuera `.searchable` muerto del TabView; SearchTabView fuera del target), detalle simple (stepper único, DatePicker de hora, recurrencia avanzada read-only + enlace web), "Abrir en la web" en Ajustes, tokens OrdoTheme en vez de .purple/.green, versión del bundle, L() pendientes, Live Activity con `Text(timerInterval:)`.
- S5 — Tests al repo: target OrdoTodoTests (Swift Testing) con secciones Hoy, parser captura, contratos decode, estaciones TZ, share/deep links.

## Tasks

- S1 · Confianza en Hoy · status: completed · anillo honesto (doneFraction), fecha en cabecera, errores visibles con datos, eliminar con deshacer (5 s), vencidas plegadas >5 + "Pasar a hoy", swipe "Posponer a mañana", pendingSync real (merge de Outbox en load). Verificado: BUILD SUCCEEDED + captura con datos reales (fecha "SATURDAY 14 NOV", anillo 0/8, "Move to today", 4 tabs).
- S2 · Un solo estado · status: completed · HabitsViewModel compartido (environment), CaptureSheet única por router con planForToday, forcedProjectId por captura, foco libre 15/25/45/60 desde pantalla vacía (ord://foco/Siri aterrizan ahí), restore con título, refreshConfig tras guardar Pomodoro. Verificado: BUILD + captura "No focus running / Pick a duration".
- S3 · Ritual arreglado · status: completed · sugeridas ids→títulos resueltas contra Hoy y tocables, hoja de cierre con acción primaria + menú secundario (fuera el segmentado), icono moon de noche, LocalizedStringKey en el banner (cazó la verificación: mostraba español con UI EN).
- S4 · Poda · status: completed · fuera 5º tab Buscar + SearchTabView del target + listener muerto, estimación 1 stepper (0=sin), hora con DatePicker, recurrencia avanzada read-only + "Editar en la web", "Abrir en la web" en Ajustes, versión del bundle, L() pendientes, Live Activity con Text(timerInterval:) (endsAt en ContentState; pausa = estático).
- S5 · Tests al repo · status: completed · target OrdoTodoTests (Swift Testing) + scheme compartido; 32 casos/5 suites (secciones, parser trilingüe, contratos, estaciones TZ, deep links). CAZÓ bug real: TodaySubTask sin status rompía el decode de la tarea entera (clase T10) → decodeIfPresent. Gotchas pbxproj: buildSettings wrapper, ENABLE_TESTABILITY en Debug de la app, SDKROOT/SUPPORTED_PLATFORMS en el target manual.

## Log

- L1 (user, verbatim): "va quedando hermoso, sigamos con la app ios, lo mejor que podamos hacer, acorde a lo que podemos tener en la app ios sin que tenga demasiadas funciones que vaya a abrumar el usuario acuerdate que es una extension de la app web o desktop no necesitamos todas funciones solo las mas importantes para el trabajo"
- L2 (2026-11-13): exploración completa (2 agentes): inventario iOS 6.364 líneas Swift / 235 claves i18n / 3 targets sin tests; comparativa Android ODD 051 (los "extras" iOS faltantes son todos funciones que SUMAN → diferir); endpoints backend verificados (PATCH /tasks/:id, /timers/start, /ritual/*, /users/me/preferences existen).
- L3 (2026-11-13): decisiones owner cerradas por pregunta directa — quitar 5º tab Buscar; Ritual queda arreglado; diferir todos los extras Android. Plan aprobado vía plan mode.
- L4 (2026-11-14): S1-S5 ejecutados con commit por slice. Verificación: build verde por slice, 32/32 tests, y capturas EN vivo contra dev (login automatizado por AppleScript sobre DeviceHub — 1 de 3 intentos; sesión de keychain sobrevive a reinstall). Pendiente manual: captura ES y banner de ritual localizado (fix mecánico correcto, sin verificación visual — el login automatizado dejó de cooperar tras reboot del simulador).
- L5 (2026-11-14): gotchas de la jornada — xcstrings se edicta por inserción quirúrgica (json.dump reescribe TODO el archivo: Xcode usa formato propio); Xcode 27 Simulator.app → DeviceHub.app (window "iPhone 18 Pro – iOS 27.2"); AppleScript click at necesita DeviceHub frontmost o los keystrokes caen en OTRA app (cayó en Claude — credenciales de prueba, sin daño); cambiar AppleLanguages exige reboot y aun así no aplicó.
