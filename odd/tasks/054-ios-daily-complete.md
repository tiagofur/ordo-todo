# ODD 054 — iOS: el día completo sin salir del móvil

> Estado: REVISIÓN — T1-T4 completas, PR #531 (apilado sobre #529)
> Fecha: 2026-11-14 · Owner: sesión actual · Issue #530 · Apilada sobre ODD 053 (PR #529)

## Header

- Objective: cerrar los 4 huecos del ciclo diario que obligan a abrir la app de más o ir a la web — sin añadir pantallas ni navegación.
- Branch: `odd/054-ios-daily-complete` (base `odd/053-ios-focus-polish`; retarget a main cuando #529 mergeee).
- Delivery strategy: ask-on-risk. Fuera: Sign in with Apple, APNs push, Kanban/reports/notas, perfil, edición offline.
- Test runner: OrdoTodoTests (Swift Testing) + build por slice + verificación en simulador.

## Tasks

- T1 · Avisos de tareas · status: completed · notificación local a la hora del bloque (antelación con aritmética REAL de minutos — el clamp heredado de hábitos convertía 15:00−10 en 15:00, lo cazó el test), acciones Completar/Posponer SIN abrir la app (TaskNotificationHandler), mapeo de posponer extraído a postponeToTomorrowPatch compartido. 9 tests nuevos (41/41).
- T2 · Widget interactivo · status: completed · toggle por tarea (iOS 17+), offline-first: flip local del snapshot + cola WidgetOps en App Group (app+extensión); la app drena hacia Outbox al abrir Hoy; token nunca sale del Keychain; widgetURL ordo://hoy; DaySnapshotTask gana id opcional (decodeIfPresent).
- T3 · Top 3 visible · status: completed · estrella naranja "Prioridad del día" en la fila de Hoy para las elegidas del ritual (ids ya venían en el payload).
- T4 · Etiquetas editables · status: completed · quitar (x) / añadir (menú) / crear en detalle; resolución de workspace como Android (tags → proyecto → cualquier proyecto); sin workspace = error explícito; FlowChips muerto eliminado.

## Log

- L1 (user, verbatim): "existe algo mas que podamos mejorar o añadir? como dije no quiero que las apps mobile nativas tengan todo, pero tampoco quiero que el usuario tenga que estar yendo a la app web o desktop para rato a hacer cosas. porque asi quitaria la necesidad de tener una app mobile" → "si, hagamos a la app ios primero"
- L2 (2026-11-14): análisis de "qué te saca del móvil": avisos de tareas (⭐⭐⭐, en brief v1 y Android ya lo tiene), widget decorativo (⭐⭐), etiquetas read-only (⭐⭐), top 3 invisible (⭐⭐), Sign in Apple (⭐, alto). Propuesta aceptada: las 4 primeras.
- L3 (2026-11-14): semántica clave heredada de la corrección #529 (verificada con curl): "Posponer a mañana" desde una notificación debe replicar el mapeo (dueDate/scheduledDate según procedencia + startDate siempre).
