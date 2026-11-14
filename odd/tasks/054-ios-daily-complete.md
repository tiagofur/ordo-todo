# ODD 054 — iOS: el día completo sin salir del móvil

> Estado: EN CURSO — T1
> Fecha: 2026-11-14 · Owner: sesión actual · Issue #530 · Apilada sobre ODD 053 (PR #529)

## Header

- Objective: cerrar los 4 huecos del ciclo diario que obligan a abrir la app de más o ir a la web — sin añadir pantallas ni navegación.
- Branch: `odd/054-ios-daily-complete` (base `odd/053-ios-focus-polish`; retarget a main cuando #529 mergeee).
- Delivery strategy: ask-on-risk. Fuera: Sign in with Apple, APNs push, Kanban/reports/notas, perfil, edición offline.
- Test runner: OrdoTodoTests (Swift Testing) + build por slice + verificación en simulador.

## Tasks

(placeholder — por slice)

## Log

- L1 (user, verbatim): "existe algo mas que podamos mejorar o añadir? como dije no quiero que las apps mobile nativas tengan todo, pero tampoco quiero que el usuario tenga que estar yendo a la app web o desktop para rato a hacer cosas. porque asi quitaria la necesidad de tener una app mobile" → "si, hagamos a la app ios primero"
- L2 (2026-11-14): análisis de "qué te saca del móvil": avisos de tareas (⭐⭐⭐, en brief v1 y Android ya lo tiene), widget decorativo (⭐⭐), etiquetas read-only (⭐⭐), top 3 invisible (⭐⭐), Sign in Apple (⭐, alto). Propuesta aceptada: las 4 primeras.
- L3 (2026-11-14): semántica clave heredada de la corrección #529 (verificada con curl): "Posponer a mañana" desde una notificación debe replicar el mapeo (dueDate/scheduledDate según procedencia + startDate siempre).
