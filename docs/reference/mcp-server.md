# Ordo MCP Server (technical reference)

> **Última actualización**: 2026-10-25
> **Autor/Mantenedor**: equipo Ordo
> **Estado**: ✅ Operativo (ODD 001 — tras el fix de descubrimiento
> OAuth en raíz y compatibilidad DCR para conectores reales)

Remote MCP server exposing Ordo to Claude, ChatGPT, Hermes, OpenClaw
and Cursor over Streamable HTTP with OAuth 2.1. A developer should be
able to connect a generic MCP client using only this document.

- ODD spec: `odd/tasks/001-mcp-server.md`
- Public REST sibling: `docs/reference/api-reference.md` (same
  contracts, same services underneath)
- Base URLs below assume the API host root (e.g. `https://api.ordotodo.app`).

## 📋 Índice rápido

- [Transport](#transport)
- [Authentication](#authentication)
- [Scopes and step-up](#scopes-and-step-up)
- [Tool catalog](#tool-catalog)
- [Permissions and audit](#permissions-and-audit)
- [Throttling](#throttling)
- [Connecting a generic client](#connecting-a-generic-client)
- [Errors](#errors)

---

## Transport

- **Endpoint**: `POST /mcp` (mounted outside the `api/v1` global
  prefix, like `/v1/*`)
- **Protocol**: JSON-RPC 2.0 over Streamable HTTP (MCP SDK
  `@modelcontextprotocol/sdk`, server `ordo-mcp`)
- **Mode**: stateless — every request gets a fresh transport
  (`sessionIdGenerator: undefined`), no session tracking, no SSE
  streams held open
- `GET /mcp` → `405` (stateless server: use POST for all requests)
- `DELETE /mcp` → `200 {ok: true}` (nothing to terminate server-side)

## Authentication

`POST /mcp` accepts either credential (checked in this order):

1. **OAuth access token** — JWT issued by `POST /api/v1/oauth/token`
   (`tokenType: oauth_access`, 1h TTL). Full flow in
   `docs/reference/api-reference.md` (register → authorize → exchange
   → refresh → revoke, userinfo).
2. **Personal access token** — `ordo_pat_...` created via
   `POST /api/v1/api-tokens` (secret shown once).

```http
Authorization: Bearer <oauth-jwt | ordo_pat_...>
```

Bearer in the `Authorization` header only — never in query params.
Missing/invalid/expired/revoked credentials → `401`.

Discovery (no auth required):

```bash
# Protected resource metadata (RFC 9728), at the origin root
curl https://api.ordotodo.app/.well-known/oauth-protected-resource
# → {"resource": "https://api.ordotodo.app/mcp",
#     "authorization_servers": ["https://api.ordotodo.app"],
#     "scopes_supported": ["read", "tasks:write",
#       "projects:write"],
#     "bearer_methods_supported": ["header"],
#     "resource_signing_alg_values_supported": ["HS256"]}

# Authorization server metadata (RFC 8414). Served at the origin root
# (what ChatGPT/Claude probe) and mirrored under the API prefix:
curl https://api.ordotodo.app/.well-known/oauth-authorization-server
curl https://api.ordotodo.app/api/v1/oauth/.well-known/oauth-authorization-server
```

Unauthenticated calls to `/mcp` answer `401` with an RFC 9728
challenge header pointing at the protected-resource metadata, so
clients can start discovery from the challenge alone.

Client registration accepts both flavors:

- **RFC 7591 dynamic client registration** (what ChatGPT/Claude
  send): `POST /api/v1/oauth/register` with `client_name` +
  `redirect_uris`; extra RFC 7591 fields are tolerated. The
  `client_id` is always minted per registration (`ordo_cl_…`) —
  never derived from `client_uri`, so nobody can graft callback URLs
  onto an existing client.
- **Client ID Metadata Document**: send `metadataUrl`; the client id
  is that document's origin and callback URLs must live there.
  Re-registration is strictly idempotent: it returns the existing
  client and rejects any request that would add redirect URIs or
  scopes.

`resource` (RFC 8707) is accepted on authorize/token and tolerated —
issued tokens do not embed an audience yet. Scope handling: clients
with registered scopes are capped by them; open DCR clients get
whatever they request clamped to the known vocabulary, defaulting to
`read` when they ask for nothing (there is no consent screen yet —
a phishing link must not mint a write token in one click). Scope
step-up errors list everything missing at once.

## Scopes and step-up

Required scope per tool (see catalog below). Calling a tool without
its scope returns a tool error naming the missing scope:

```json
{
  "error": "Tool ordo_task_create requires scope \"tasks:write\" (granted: read)",
  "missingScopes": ["tasks:write"]
}
```

At the HTTP layer, insufficient scope returns `403` listing **every**
missing scope at once plus a step-up header, so clients upgrade in a
single round-trip:

```http
HTTP/1.1 403 Forbidden
WWW-Authenticate: Bearer error="insufficient_scope",
  scope="tasks:write projects:write"
```

Available scopes: `read`, `tasks:write`, `projects:write`,
`workspaces:write`, `admin:webhooks` (same vocabulary as PATs and
OAuth). `workspaces:write` gates the workspace lifecycle and
membership tools. PAT users just add it to a token. OAuth clients
granted before it existed re-consent on the next connect — but note
DCR idempotency: a registered client requesting a scope its stored
registration lacks is rejected (`invalid_client_metadata`), so first
widen the stored registration in the DB
(`UPDATE "OAuthClient" SET scopes = scopes || 'workspaces:write'
WHERE "clientId" = '…'`) or delete the row and let the host
re-register.

## Tool catalog

91 tools. Reads need `read`; mutations need the write scope shown.
All tools scope operations to the token owner (see Permissions).

| Tool                               | Scope              | Arguments                                                                                                                                                                                                           | Does                                                                                                                                         |
| ---------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `ordo_ping`                        | `read`             | —                                                                                                                                                                                                                   | Health check → `{ok: true}`                                                                                                                  |
| `ordo_search`                      | `read`             | `query`*, `limit?` (1–50)                                                                                                                                                                                           | Semantic search across tasks, projects, habits                                                                                               |
| `ordo_workspace_list`              | `read`             | —                                                                                                                                                                                                                   | List my workspaces (id, name, slug, description, tier, member count, myRole). Call this first: its ids feed the project/task/workspace tools |
| `ordo_workspace_get`               | `read`             | `workspaceId`*                                                                                                                                                                                                      | One workspace with stats and myRole (settings included for OWNER/ADMIN)                                                                      |
| `ordo_workspace_create`            | `workspaces:write` | `name`*, `description?`, `color?`, `icon?`                                                                                                                                                                          | Create a workspace owned by the caller (slug auto-generated, plan limits apply)                                                              |
| `ordo_workspace_update`            | `workspaces:write` | `workspaceId`*, `name?`, `description?`, `color?`, `icon?`                                                                                                                                                          | Update a workspace (OWNER/ADMIN)                                                                                                             |
| `ordo_workspace_archive`           | `workspaces:write` | `workspaceId`*                                                                                                                                                                                                      | Archive a workspace (OWNER; destructive)                                                                                                     |
| `ordo_workspace_delete`            | `workspaces:write` | `workspaceId`*                                                                                                                                                                                                      | Soft-delete a workspace, recoverable via restore (OWNER; destructive)                                                                        |
| `ordo_workspace_restore`           | `workspaces:write` | `workspaceId`*                                                                                                                                                                                                      | Restore a soft-deleted workspace (OWNER)                                                                                                     |
| `ordo_workspace_deleted`           | `read`             | —                                                                                                                                                                                                                   | List my soft-deleted workspaces (the trash)                                                                                                  |
| `ordo_workspace_settings_update`   | `workspaces:write` | `workspaceId`*, `defaultView?`, `defaultDueTime?`, `timezone?`, `locale?`                                                                                                                                           | Update workspace defaults (OWNER/ADMIN)                                                                                                      |
| `ordo_workspace_invitations`       | `read`             | `workspaceId`*                                                                                                                                                                                                      | List workspace invitations with status (OWNER/ADMIN)                                                                                         |
| `ordo_workspace_invitation_cancel` | `workspaces:write` | `workspaceId`_, `invitationId`_                                                                                                                                                                                     | Cancel a PENDING invitation (OWNER/ADMIN)                                                                                                    |
| `ordo_workspace_audit`             | `read`             | `workspaceId`*, `limit?`, `offset?`                                                                                                                                                                                 | Workspace audit trail (OWNER/ADMIN)                                                                                                          |
| `ordo_task_list`                   | `read`             | `projectId?`, `workspaceId?`, `due?` (today/overdue/week), `status?`, `priority?`, `assignedToMe?`, `includeCompleted?`                                                                                             | List my tasks with project/workspace names (completed hidden unless `includeCompleted`)                                                      |
| `ordo_task_create`                 | `tasks:write`      | `title`*, `projectId?` (omit → EXPRESS task, personal), `description?`, `priority?`, `dueDate?` (ISO), `recurrence?` {pattern, interval?, daysOfWeek?, dayOfMonth?, endDate?}                                       | Create a task (owner forced to caller); a recurrence regenerates it on completion                                                            |
| `ordo_task_get`                    | `read`             | `id`*                                                                                                                                                                                                               | Get a task by id                                                                                                                             |
| `ordo_task_update`                 | `tasks:write`      | `id`*, `title?`, `description?`, `priority?`, `status?`, `dueDate?`, `doDate?` (ISO; `""` clears), `projectId?` (move)                                                                                              | Update a task I own or move it to another project                                                                                            |
| `ordo_task_delete`                 | `tasks:write`      | `id`*                                                                                                                                                                                                               | Permanently delete a task I own (destructive)                                                                                                |
| `ordo_task_details`                | `read`             | `id`*                                                                                                                                                                                                               | Full task view: subtasks, tags, comments, attachments                                                                                        |
| `ordo_subtask_create`              | `tasks:write`      | `parentTaskId`_, `title`_, `description?`, `priority?`, `assigneeId?`                                                                                                                                               | Add a subtask under a task (project inherited)                                                                                               |
| `ordo_task_dependencies`           | `read`             | `id`*                                                                                                                                                                                                               | `{blockedBy, blocking}` of a task                                                                                                            |
| `ordo_task_dependency_add`         | `tasks:write`      | `taskId`_, `blockingTaskId`_                                                                                                                                                                                        | Make taskId blocked by another (cycles rejected; both ends must be accessible)                                                               |
| `ordo_task_dependency_remove`      | `tasks:write`      | `taskId`_, `blockingTaskId`_                                                                                                                                                                                        | Remove a dependency edge                                                                                                                     |
| `ordo_analytics_summary`           | `read`             | —                                                                                                                                                                                                                   | Dashboard snapshot (today/week, streak, totals)                                                                                              |
| `ordo_analytics_period`            | `read`             | `period`* (daily/weekly/monthly/range), `date?` (the day itself for daily; the week/month START otherwise), `startDate?`+`endDate?`                                                                                 | Metrics for a period or range                                                                                                                |
| `ordo_project_time_distribution`   | `read`             | —                                                                                                                                                                                                                   | Tracked minutes/percentage/tasks per project                                                                                                 |
| `ordo_timer_history`               | `read`             | `taskId?`, `type?`, `startDate?`, `endDate?`, `limit?`                                                                                                                                                              | My past timer sessions (filters + pagination)                                                                                                |
| `ordo_task_complete`               | `tasks:write`      | `id`*                                                                                                                                                                                                               | Mark a task completed                                                                                                                        |
| `ordo_project_list`                | `read`             | `workspaceId?`                                                                                                                                                                                                      | List my projects with workspace names (flags: archived, completed; workspaces in the trash are hidden)                                       |
| `ordo_project_create`              | `projects:write`   | `name`_, `workspaceId`_, `description?`, `color?`, `icon?`, `workflowId?`                                                                                                                                           | Create a project (workspace MEMBER+; creator becomes owner; workflow groups it — see `ordo_workflow_list`)                                   |
| `ordo_project_get`                 | `read`             | `id`*                                                                                                                                                                                                               | Get a project by id (workspace name included)                                                                                                |
| `ordo_project_update`              | `projects:write`   | `id`*, `name?`, `description?`, `color?`, `icon?`                                                                                                                                                                   | Update a project (workspace MEMBER+)                                                                                                         |
| `ordo_project_archive`             | `projects:write`   | `id`*                                                                                                                                                                                                               | Toggle archived/active (workspace OWNER/ADMIN; destructive)                                                                                  |
| `ordo_project_complete`            | `projects:write`   | `id`*                                                                                                                                                                                                               | Mark a project completed, one-way (workspace MEMBER+)                                                                                        |
| `ordo_project_delete`              | `projects:write`   | `id`*                                                                                                                                                                                                               | Soft-delete a project, recoverable via restore (workspace OWNER/ADMIN; destructive)                                                          |
| `ordo_project_restore`             | `projects:write`   | `id`*                                                                                                                                                                                                               | Restore a soft-deleted project (workspace OWNER/ADMIN)                                                                                       |
| `ordo_project_deleted`             | `read`             | `workspaceId`*                                                                                                                                                                                                      | List the project trash of a workspace I belong to                                                                                            |
| `ordo_workflow_list`               | `read`             | `workspaceId`*                                                                                                                                                                                                      | List a workspace's project groups (workflows); ids feed `ordo_project_create`                                                                |
| `ordo_comment_add`                 | `tasks:write`      | `taskId`_, `content`_                                                                                                                                                                                               | Comment on a task as the caller                                                                                                              |
| `ordo_habit_today`                 | `read`             | —                                                                                                                                                                                                                   | Today's habits + completion status                                                                                                           |
| `ordo_habit_complete`              | `tasks:write`      | `id`*, `note?`                                                                                                                                                                                                      | Complete a habit for today                                                                                                                   |
| `ordo_objective_progress`          | `read`             | —                                                                                                                                                                                                                   | Current OKR period summary                                                                                                                   |
| `ordo_objective_create`            | `tasks:write`      | `title`_, `endDate`_, `description?`, `startDate?`, `period?`, `color?`, `icon?`, `workspaceId?`                                                                                                                    | Create my objective (progress derives from key results)                                                                                      |
| `ordo_objective_list`              | `read`             | `status?`, `period?`, `workspaceId?`                                                                                                                                                                                | My objectives with key results                                                                                                               |
| `ordo_objective_get`               | `read`             | `id`*                                                                                                                                                                                                               | One objective with key results and linked tasks                                                                                              |
| `ordo_objective_update`            | `tasks:write`      | `id`*, `title?`, `description?`, `startDate?`, `endDate?`, `status?`, `progress?` (0–100), `color?`, `icon?`                                                                                                        | Update my objective                                                                                                                          |
| `ordo_objective_delete`            | `tasks:write`      | `id`*                                                                                                                                                                                                               | Delete my objective (destructive)                                                                                                            |
| `ordo_key_result_create`           | `tasks:write`      | `objectiveId`_, `title`_, `metricType`* (PERCENTAGE/NUMBER/CURRENCY/BOOLEAN/TASK_COUNT), `targetValue`*, `startValue?`, `currentValue?`, `unit?`, `description?`                                                    | Add a measurable key result                                                                                                                  |
| `ordo_key_result_update`           | `tasks:write`      | `keyResultId`*, `title?`, `currentValue?`, `targetValue?`, `startValue?`, `unit?`, `description?`                                                                                                                   | Update a key result (`currentValue` drives objective progress)                                                                               |
| `ordo_key_result_task_add`         | `tasks:write`      | `keyResultId`_, `taskId`_, `weight?` (0.1–10)                                                                                                                                                                       | Link a task to a key result                                                                                                                  |
| `ordo_key_result_task_remove`      | `tasks:write`      | `keyResultId`_, `taskId`_                                                                                                                                                                                           | Unlink a task from a key result                                                                                                              |
| `ordo_me`                          | `read`             | —                                                                                                                                                                                                                   | Token owner identity (id, email, username, name, image, timezone, locale)                                                                    |
| `ordo_day_plan`                    | `read`             | —                                                                                                                                                                                                                   | Today's plan: blocks, frozen tasks, pending changes, risk alerts (may generate a new proposal)                                               |
| `ordo_timer_active`                | `read`             | —                                                                                                                                                                                                                   | Currently running session (task title, type, elapsed seconds, paused) or `{active: false}`                                                   |
| `ordo_timer_start`                 | `tasks:write`      | `taskId?`, `type?` (WORK/SHORT_BREAK/LONG_BREAK/CONTINUOUS)                                                                                                                                                         | Start tracking time (stops any previous session as interrupted; verifies task access: owner, assignee or workspace member)                   |
| `ordo_timer_stop`                  | `tasks:write`      | `wasCompleted?`                                                                                                                                                                                                     | Stop the active session (`{stopped:false}` when nothing is running)                                                                          |
| `ordo_timer_pause`                 | `tasks:write`      | —                                                                                                                                                                                                                   | Pause the active session                                                                                                                     |
| `ordo_timer_resume`                | `tasks:write`      | —                                                                                                                                                                                                                   | Resume a paused session                                                                                                                      |
| `ordo_note_list`                   | `read`             | `workspaceId`*, `search?`, `limit?` (1–100)                                                                                                                                                                         | Search/list workspace notes (membership required)                                                                                            |
| `ordo_note_get`                    | `read`             | `id`*                                                                                                                                                                                                               | Get a note (author or member)                                                                                                                |
| `ordo_note_create`                 | `tasks:write`      | `workspaceId`_, `content`_, `color?`                                                                                                                                                                                | Create a sticky note (author = caller)                                                                                                       |
| `ordo_note_update`                 | `tasks:write`      | `noteId`*, `content?`, `color?`, `x?`, `y?`, `width?`, `height?`                                                                                                                                                    | Update a note I authored (author-only)                                                                                                       |
| `ordo_note_delete`                 | `tasks:write`      | `noteId`*                                                                                                                                                                                                           | Delete a note I authored (author-only; destructive)                                                                                          |
| `ordo_habit_list`                  | `read`             | `includeArchived?`                                                                                                                                                                                                  | All habits with schedule and state                                                                                                           |
| `ordo_habit_create`                | `tasks:write`      | `name`*, `description?`, `frequency?`, `targetDaysOfWeek?`, `targetCount?`, `timeOfDay?`, `preferredTime?`                                                                                                          | Create a habit (owner = caller)                                                                                                              |
| `ordo_tag_list`                    | `read`             | `workspaceId`*                                                                                                                                                                                                      | List workspace tags (membership required)                                                                                                    |
| `ordo_task_tags`                   | `read`             | `taskId`*                                                                                                                                                                                                           | Tags attached to a task (task access required)                                                                                               |
| `ordo_tag_add_to_task`             | `tasks:write`      | `taskId`_, `tagId`_                                                                                                                                                                                                 | Attach a tag (task access + tag-workspace membership)                                                                                        |
| `ordo_meeting_list`                | `read`             | `projectId?`, `limit?` (1–50)                                                                                                                                                                                       | My recent meetings, newest first (lean records: no transcripts)                                                                              |
| `ordo_meeting_get`                 | `read`             | `id`*                                                                                                                                                                                                               | One meeting in full: transcript, analysis, metadata                                                                                          |
| `ordo_meeting_analyze`             | `read`             | `transcript`*, `meetingTitle?`, `participants?`, `durationMinutes?`, `projectContext?`                                                                                                                              | AI analysis: summary, action items, decisions, topics (no persistence)                                                                       |
| `ordo_meeting_save`                | `tasks:write`      | `title`_, `date`_, `durationMinutes`*, `transcript?`, `projectId?` (workspace MEMBER+), `analysis?` {summary?, keyPoints?, actionItems? [{title, priority, …}], decisions? [string], sentiment?, followUpRequired?} | Save a meeting record (analysis stored as a full MeetingAnalysis)                                                                            |
| `ordo_meeting_tasks_convert`       | `tasks:write`      | `actionItems`* [{title, priority, description?, assignee?, dueDate?, context?}], `projectId?`, `autoAssign?`                                                                                                        | Turn action items into real tasks                                                                                                            |
| `ordo_notifications`               | `read`             | `limit?` (1–50), `unreadOnly?`                                                                                                                                                                                      | My notifications digest + unread count                                                                                                       |
| `ordo_notification_read`           | `tasks:write`      | `notificationId`*                                                                                                                                                                                                   | Mark one of my notifications read                                                                                                            |
| `ordo_notification_read_all`       | `tasks:write`      | —                                                                                                                                                                                                                   | Mark all my notifications read                                                                                                               |
| `ordo_search_ask`                  | `read`             | `question`*                                                                                                                                                                                                         | AI natural-language answer over my data (responds in Spanish)                                                                                |
| `ordo_custom_fields_list`          | `read`             | `projectId`*                                                                                                                                                                                                        | Custom field definitions of a project                                                                                                        |
| `ordo_custom_field_create`         | `tasks:write`      | `projectId`_, `name`_, `type`* (TEXT/NUMBER/SELECT/MULTI_SELECT/DATE/URL/EMAIL/CHECKBOX), `description?`, `options?`, `isRequired?`, `position?`                                                                    | Define a custom field (workspace MEMBER+)                                                                                                    |
| `ordo_task_custom_values_get`      | `read`             | `taskId`*                                                                                                                                                                                                           | Custom values set on a task                                                                                                                  |
| `ordo_task_custom_values_set`      | `tasks:write`      | `taskId`_, `values`_ [{fieldId, value}]                                                                                                                                                                             | Upsert custom values (validated per type; workspace MEMBER+)                                                                                 |
| `ordo_comment_list`                | `read`             | `taskId`*                                                                                                                                                                                                           | Comments of a task (task access required)                                                                                                    |
| `ordo_workspace_members`           | `read`             | `workspaceId`*                                                                                                                                                                                                      | Members of a workspace I belong to (userId, name, role)                                                                                      |
| `ordo_workspace_invite`            | `workspaces:write` | `workspaceId`_, `email`_, `role?` (ADMIN/MEMBER/VIEWER)                                                                                                                                                             | Invite by email (sends the invitation email; OWNER/ADMIN)                                                                                    |
| `ordo_workspace_member_add`        | `workspaces:write` | `workspaceId`_, `userId`_, `role?`                                                                                                                                                                                  | Directly add an existing user, idempotent (OWNER/ADMIN)                                                                                      |
| `ordo_workspace_member_remove`     | `workspaces:write` | `workspaceId`_, `userId`_                                                                                                                                                                                           | Remove a member, owner protected (OWNER/ADMIN; destructive)                                                                                  |
| `ordo_workspace_member_role`       | `workspaces:write` | `workspaceId`_, `userId`_, `role`* (ADMIN/MEMBER/VIEWER)                                                                                                                                                            | Change a member's role; domain rules forbid self/owner changes (OWNER/ADMIN)                                                                 |
| `ordo_workspace_leave`             | `workspaces:write` | `workspaceId`*                                                                                                                                                                                                      | Leave a workspace I belong to (owner cannot leave; destructive)                                                                              |
| `ordo_task_assign`                 | `tasks:write`      | `taskId`_, `assigneeId`_ (member userId or null to clear)                                                                                                                                                           | Assign a task I own to a workspace member                                                                                                    |
| `ordo_day_plan_apply`              | `tasks:write`      | `proposalId`*                                                                                                                                                                                                       | Apply a day-plan proposal onto my tasks                                                                                                      |

The `initialize` result carries ~1.5 KB of server `instructions`
(condensed orientation for the agent: hierarchy, discovery-first
flow, scopes). Spec-compliant hosts may ignore it.

Example `tools/call` (JSON-RPC over `POST /mcp`):

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "ordo_task_create",
    "arguments": { "title": "Via agent", "projectId": "proj-1" }
  }
}
```

Results return `content: [{type: "text", text: "<json>"}]`;
failures return `isError: true` with `{error, ...}` JSON in the text.

## Permissions and audit

- **Inheritance**: tools delegate to the same `/v1` services as REST,
  so the agent sees/operates exactly what the token owner can.
  Cross-owner access surfaces as tool errors (`403`/`404`
  semantics) without leaking whether the resource exists
  (conformance-tested).
- **Guests**: there is no guest role in the membership model
  (`OWNER`/`ADMIN`/`MEMBER`/`VIEWER`) — every MCP caller is a full
  user resolved from its token; nothing extra to block.
- **Revoke**: revoking the PAT (`DELETE /api/v1/api-tokens/:id`) or
  the OAuth refresh token (`POST /api/v1/oauth/revoke`) makes
  subsequent MCP calls `401` immediately (validated per request,
  nothing cached).
- **Audit**: every successful mutating tool call — everything in
  `MUTATING_TOOLS` (`mcp-catalog.service.ts`): tasks
  (`create|update|complete|delete|assign`, `subtask_create`,
  `dependency_add|remove`), projects
  (`create|update|archive|complete|delete|restore`), workspaces
  (`create|update|archive|delete|restore`, member
  `add|remove|role|leave|invite`, `invitation_cancel`,
  `settings_update`), objectives
  (`create|update|delete`, key_result `create|update|task_add|task_remove`),
  meetings (`save`, `tasks_convert`), `ordo_comment_add`, habits
  (`complete|create`), `ordo_day_plan_apply`, timers
  (`start|stop|pause|resume`), `ordo_note_create`,
  `ordo_tag_add_to_task` — emits an `MCP_TOOL_CALL`
  audit event with `{tool}` metadata + user id. Reads are not logged
  (signal over noise).

## Throttling

Two layers, same as `/v1`:

On `/mcp` every request is an HTTP POST, so the bucket is chosen from
the JSON-RPC body: `tools/list`, `ping` and unknown methods count as
reads; a `tools/call` counts as a **write** unless the tool's scope in
`MCP_TOOL_SCOPES` is `read`.

1. **Per-token buckets** (`TokenRateLimitGuard` on `POST /mcp`):
   300 reads/min, 100 writes/min per PAT id / OAuth client (IP
   fallback). `429` with `Retry-After` + `X-RateLimit-*` headers.
2. **Global guard** (`CustomThrottleGuard`): unmatched routes fall
   through to the default 100 req/min behavior.

No per-tool limits beyond these buckets — documented here so the
absence is explicit, not an oversight.

## Connecting a generic client

With the TypeScript SDK (any MCP client works the same way):

```typescript
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const transport = new StreamableHTTPClientTransport(
  new URL("https://api.ordotodo.app/mcp"),
  {
    requestInit: {
      headers: { Authorization: `Bearer ${process.env.ORDO_PAT}` },
    },
  },
);

const client = new Client({ name: "my-agent", version: "1.0.0" });
await client.connect(transport);

const { tools } = await client.listTools();
console.log(tools.map((t) => t.name)); // ordo_search, ordo_task_list, …

const created = await client.callTool({
  name: "ordo_task_create",
  arguments: { title: "Via agent", projectId: "proj-1" },
});
```

For OAuth clients (Claude/ChatGPT/Hermes/OpenClaw): point the
connector at `https://api.ordotodo.app/mcp`; discovery via
`/.well-known/oauth-protected-resource` + the RFC 8414 metadata
provides the authorization server, scopes and bearer rules, ending
in the standard browser-approve flow. Per-client 1-click guides live
in ODD 002 (out of scope here).

## Errors

| Symptom                                    | Meaning                                                           |
| ------------------------------------------ | ----------------------------------------------------------------- |
| HTTP `401`                                 | Missing/invalid/expired/revoked token                             |
| HTTP `403` + `WWW-Authenticate: scope="…"` | Authenticated but missing scope(s); step up                       |
| HTTP `429` + `Retry-After`                 | Per-token bucket exhausted                                        |
| Tool `isError: true`                       | Domain failure (`{error}` JSON, e.g. not found, forbidden, scope) |
| HTTP `405` on `GET /mcp`                   | Stateless server — use POST                                       |

```

Check: a developer connects a generic MCP client using only this doc
(human review criterion).
```
