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

(placeholder — se rellena por slice al completar)

## Log

- L1 (user, verbatim): "va quedando hermoso, sigamos con la app ios, lo mejor que podamos hacer, acorde a lo que podemos tener en la app ios sin que tenga demasiadas funciones que vaya a abrumar el usuario acuerdate que es una extension de la app web o desktop no necesitamos todas funciones solo las mas importantes para el trabajo"
- L2 (2026-11-13): exploración completa (2 agentes): inventario iOS 6.364 líneas Swift / 235 claves i18n / 3 targets sin tests; comparativa Android ODD 051 (los "extras" iOS faltantes son todos funciones que SUMAN → diferir); endpoints backend verificados (PATCH /tasks/:id, /timers/start, /ritual/*, /users/me/preferences existen).
- L3 (2026-11-13): decisiones owner cerradas por pregunta directa — quitar 5º tab Buscar; Ritual queda arreglado; diferir todos los extras Android. Plan aprobado vía plan mode.
