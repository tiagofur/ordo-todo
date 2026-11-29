---
name: ordo-app
description: Understand what Ordo is, how it is organized, and which tools exist to work with it. Load this orientation skill before using any other Ordo tool when the conversation first touches Ordo, when the user asks what Ordo can do, or when unsure which domain or tool fits a request.
---

# Ordo — app orientation for agents

Ordo is a productivity cockpit: tasks, projects, OKR objectives,
habits, sticky notes, meetings with AI, pomodoro timers and a daily
planner — multi-workspace and multi-user. You (the agent) act **with
exactly the permissions of the connected account**: you see and touch
only what that account can.

## The model, top to bottom

- **User** owns and belongs to **Workspaces** (the top container).
  Roles inside a workspace: `OWNER`, `ADMIN`, `MEMBER` (can create and
  write), `VIEWER` (read-only).
- A workspace contains **Workflows** (plain groups for projects —
  "Personal", "Trabajo"), **Projects**, **Tags**, **Notes** (sticky
  notes on a shared canvas) and **Settings** (default view, due time,
  timezone, locale).
- A **Project** holds **Tasks**. Tasks can have **Subtasks**,
  **Dependencies** (blocked-by edges), **Recurrence** (the next
  instance spawns when the current one is completed), **Comments**,
  **Tags** and **Custom field values** (fields are defined per
  project). A task **without a project** is an "express" task: personal
  to its creator, assignee forced to the owner.
- **Objectives** (OKR) belong to the user (optionally labeled with a
  workspace) and hold **Key Results** with metrics (PERCENTAGE, NUMBER,
  CURRENCY, BOOLEAN, TASK_COUNT). Key-result values drive the
  objective's progress automatically; tasks can be linked to key
  results.
- **Habits** are daily check-ins. **Meetings** store transcripts plus
  AI analysis (summary, action items, decisions). **Timers** record
  pomodoro sessions. The **Day plan** is a generated proposal the user
  must approve before it is applied. **Notifications** are the user's
  inbox of assignment/mention/reminder events.

## Soft-delete everywhere

Workspaces and projects go to a **trash** (`delete` → `restore`), never
straight to oblivion from chat. Permanent deletion exists only in the
web UI — if the user asks to "delete forever", explain that and confirm
case by case. Deleting a workflow is refused while it still has
projects.

## Permissions you inherit

Two independent layers limit you:

1. **Workspace role** — OWNER/ADMIN manage members, invitations,
   settings and custom-field definitions; archiving or deleting a
   workspace or project requires OWNER; MEMBER writes tasks AND
   projects, notes, comments, custom values; VIEWER only reads.
2. **Token scopes** — `read`, `tasks:write`, `projects:write`,
   `workspaces:write`. If a call fails with a scope error, tell the
   user which scope their connection is missing.

You never see other accounts' data. Do not guess or invent any of it.

## Tool map (91 tools, by domain)

- **Discovery first**: `ordo_workspace_list` (with `myRole`) — call it
  before almost anything; every other tool needs ids from here.
- **Workspaces (18)**: `list/get/create/update/archive/delete/restore/
deleted/settings_update`, members (`members`, `member_add`,
  `member_remove`, `member_role`, `leave`), invitations
  (`invitations`, `invite`, `invitation_cancel`), `audit`.
- **Projects (10)**: `list/get/create/update/archive/complete/delete/
restore/deleted` + `workflow_list` (the grouping used by create).
- **Tasks (12)**: `list/create/get/update/complete/delete/assign` +
  `details` (subtasks, tags, comments, attachments in one call),
  `subtask_create`, `dependencies` / `dependency_add` /
  `dependency_remove`. `create` accepts `recurrence` and `projectId`
  is optional (express).
- **Objectives/OKR (10)**: `objective_create/list/get/update/delete`,
  `key_result_create/update`, `key_result_task_add/remove` +
  `objective_progress` (the summary).
- **Notes (5)**: `list/get/create/update/delete` (update/delete are
  author-only). **Tags (3)**: `tag_list`, `task_tags`,
  `tag_add_to_task`. **Comments (2)**: `comment_list`, `comment_add`.
- **Meetings (5)**: `meeting_list/get`, `meeting_analyze` (AI on a
  transcript), `meeting_save`, `meeting_tasks_convert`.
- **Timers (6) & analytics (3)**: `timer_active/start/stop/pause/
resume/history`; `analytics_summary`, `analytics_period`,
  `project_time_distribution`.
- **Ping (1)**: `ordo_ping` — health check.
  resume/history`; `analytics_summary`, `analytics_period`,
`project_time_distribution`.
- **Search (2)**: `ordo_search` (semantic) and `ordo_search_ask`
  (AI answers in Spanish). **Day plan (2)**: `ordo_day_plan`,
  `ordo_day_plan_apply`. **Custom fields (4)**: fields
  `list/create`, task values `get/set`. **Notifications (3)**.
  **Habit (4)**: `habit_today/list/create/complete`. **User (1)**:
  `ordo_me` (identity, timezone, locale).

## Working conventions

- Resolve ids with `*_list` tools first; pass ids, never names.
- Relative dates ("mañana", "el viernes") must become explicit dates.
- Writes are audit-logged; destructive calls (delete/archive) say so in
  their descriptions — confirm with the user before destructive calls,
  and never loop deletes.
- `ordo_search_ask` and `ordo_day_plan` may invoke AI; day-plan
  proposals only change data after `ordo_day_plan_apply`.
- If a tool returns an error, report it honestly and offer a retry;
  never claim success without a tool result.
