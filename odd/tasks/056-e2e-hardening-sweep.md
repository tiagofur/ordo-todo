# ODD 056 — Barrido e2e pre-GA: fuzzing de API + IDOR + suites completas

Autorizado por el owner (dic 2026): "pruebas e2e en todo lo que puedas, busca
fallos y corrígelos en loop para liberar en producción sin beta".

## Método

1. Suites existentes en Node 24 (como CI): unit de todos los workspaces,
   check-types, e2e backend contra Postgres 16 + pgvector.
2. Fuzzer sobre el OpenAPI completo (295 rutas, 383 operaciones): ids reales,
   aleatorios y malformados; bodies vacíos/basura/JSON roto; query params
   inválidos; anónimo. Cualquier 5xx o >10 s es hallazgo.
3. Pase IDOR: un segundo usuario llama cada ruta con ids reales del primero;
   cualquier 2xx sobre un recurso ajeno es hallazgo.
4. Web: crawler Playwright por las 32 rutas autenticadas (errores JS/consola)
   y suite Playwright de flujos críticos (auth, tareas, proyectos, hábitos,
   notas) contra build de producción (`next start`) + backend real.

## Hallazgos y fixes (S#)

- **S1 (seguridad)** `PATCH /ai/profile` clonaba el body sin validar sobre la
  entidad; un `userId` ajeno hacía que el upsert escribiera el perfil de IA de
  otro usuario. → DTO `UpdateAIProfileDto` + el servicio fuerza `userId`.
- **S2 (seguridad)** `GET /comments/:id` devolvía cualquier comentario a
  cualquier usuario autenticado. → `findOne(id, userId)` verifica acceso a la
  tarea (misma regla que `create`).
- **S3 (seguridad)** `GET /timers/task/:taskId` exponía título y stats de
  tareas ajenas. → `TaskIdParamGuard` (reglas de `TaskGuard`).
- **S4 (seguridad)** `GET /analytics/team/:workspaceId` exponía métricas de
  equipos ajenos. → `WorkspaceGuard` + `@WorkspaceContext`.
- **S4b (seguridad)** `GET`/`DELETE /ai/reports/:id` no filtraban por dueño:
  cualquier usuario leía y BORRABA informes ajenos. → `getReport/deleteReport`
  reciben `userId` y responden 404 si no es suyo.
- **S5 (seguridad/info leak)** Los errores de Prisma salían al cliente con la
  consulta y rutas del servidor (`/home/.../dist/...`). → el filtro global
  mapea `PrismaClientValidationError`/P2023/otros a 400 genéricos.
- **S6** ~30 rutas respondían 500 a entrada inválida:
  - body ausente (Express 5 deja `req.body` undefined y `ValidationPipe` no
    valida) → `DefaultBodyPipe` global antes de `ValidationPipe`;
  - `workspaceId`/`projectId` no-string leídos por guards (corren antes que
    los pipes) → 400 en `BaseResourceGuard`, `CreateTaskGuard`, `@WorkspaceId`;
  - fechas/enteros de query inválidos (`new Date('x')`, `parseInt('abc')`) →
    `OptionalDatePipe` / `OptionalNonNegativeIntPipe`;
  - `/analytics/range` sin fechas → 400; provider de integración desconocido →
    `ParseEnumPipe(IntegrationProvider)`;
  - `PATCH /focus/preferences`, `POST /focus/track-usage` sin DTO → DTOs;
  - errores de dominio de `@ordo-todo/core` (`throw new Error("Task not found")`
    etc.) → el filtro los mapea a 404/403/409/400; los errores de programación
    (TypeError…) siguen siendo 500 y ocultos en producción.
- **S7** Respuestas 4xx etiquetadas `"error": "Internal Server Error"` (p. ej.
  429 de registro, 400 `INVALID_NAME`) → etiqueta derivada del status.
- **S7b** `GET /focus/tracks/recommended` quedaba tapado por `tracks/:id`
  (declarado antes) y devolvía vacío → rutas reordenadas; track/mode/favorito
  inexistente → 404 (antes 200 vacío / favorito fantasma).
- **S8** Ruido de logs: `console.log` de cada excepción en el filtro y logs
  `info` por request en `TaskGuard` → eliminados / `debug`.

### Web / clientes

- **W1 (bug funcional)** `GET /habits/today` devuelve `{ habits, grouped, summary }`
  pero la página de hábitos web y los widgets de dashboard (web y desktop)
  hacían `Array.isArray(data) ? data : []` → la lista de hoy salía **siempre
  vacía**. Nuevo helper `extractTodayHabits()` en `@ordo-todo/api-client`
  (+ tests) usado en los tres sitios.
- **W2 (UX/i18n)** `CreateProjectDialog` estaba en inglés fijo (ningún caller
  pasaba `labels`) y su estado "sin workspace" era un callejón sin salida.
  Ahora usa `useTranslations('CreateProjectDialog')` por defecto y expone
  `onCreateWorkspace` (dashboard y proyectos llevan a `/workspaces`).
- **W3 (UX)** El tour de IA se abría encima de diálogos modales y bloqueaba
  el formulario; ahora espera a que no haya `role="dialog"` abierto.
- **W4 (UX)** Registro con nombre inválido (p. ej. con dígitos) mostraba
  "Request failed with status code 400" o nada. Nuevo mensaje localizado
  `Auth.register.errors.invalidName` y `resolveRegisterErrorMessage` nunca
  muestra el texto genérico de axios.
- **W5 (tests)** Las specs Playwright de `apps/web/e2e` estaban obsoletas
  (selectores y rutas de versiones anteriores). Reescritas con helpers
  compartidos (`e2e/helpers.ts`); 10/10 pasan.

## Allowed edit surfaces

`apps/backend/src/**`, `apps/backend/test/**`, `apps/web/src/**`,
`apps/web/e2e/**`, `apps/desktop/src/components/dashboard/HabitsWidget.tsx`,
`packages/api-client/src/**`, `packages/i18n/src/locales/*.json`, este doc.

## Verification

```bash
cd apps/backend
npm run check-types
npm run test                       # unit
npm run test:e2e                   # incluye test/hardening-regressions.e2e-spec.ts

cd ../web
npx vitest run
npm run build && npx next start -p 3100 &   # backend en :3101
npx playwright test --trace off             # e2e/*.spec.ts
```

## Log

- Baseline (antes de cambios): unit 24/24 tareas turbo OK, check-types 16/16 OK,
  e2e backend 18 suites / 159 tests OK (Node 24; en Node 22 fallan todas por
  `require(esm)` de NestJS 12 — CI usa Node 24, correcto).
- Fuzzer antes: 68 respuestas 5xx (≈30 rutas distintas) + 5 IDOR (S1–S4b) + 1 ruta tapada.
- Después: unit backend 168 suites / 1826 tests OK; e2e 19 suites / 182 tests
  OK (nueva suite de regresión con 23 casos); check-types y build OK.
- Fuzzer después: 0 respuestas 500 (solo 503 esperados de IA sin
  `GEMINI_API_KEY`), 0 IDOR.
- Web: crawler 32/32 rutas sin errores JS; Playwright 10/10 (antes de W1 falló
  hábitos); vitest web 56 archivos / 351 tests OK; api-client 15/264 OK;
  desktop 16/140 OK; `turbo check-types` 16/16 OK; eslint 0 errores.
