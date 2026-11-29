import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { z } from 'zod';
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from './mcp.constants';

/**
 * Owns the SDK `McpServer` instance and tool registration.
 *
 * T1 wires the transport plus a single health tool (`ordo_ping`).
 * Domain tools (`ordo_*`) are registered by the catalog in T3;
 * auth scoping arrives with T2.
 */
@Injectable()
export class McpProtocolService implements OnModuleDestroy {
  private readonly logger = new Logger(McpProtocolService.name);
  private readonly server: McpServer;
  private transport?: Transport;

  constructor() {
    this.server = new McpServer(
      {
        name: MCP_SERVER_NAME,
        version: MCP_SERVER_VERSION,
      },
      {
        /**
         * Server instructions reach every MCP host (ChatGPT, Claude,
         * …) on initialize — the only channel that works without any
         * skill upload. Condensed orientation; the full version lives
         * in the plugin skill `ordo-app` (packages/chatgpt-plugin).
         */
        instructions: [
          'Ordo is a productivity cockpit: tasks, projects, OKR objectives, habits, sticky notes, meetings (with AI), pomodoro timers and a daily planner, organized in multi-user workspaces.',
          '',
          'Orientation:',
          '- Call ordo_workspace_list FIRST. Its ids feed ordo_project_create, ordo_task_list and every ordo_workspace_* tool; myRole tells you what the account may do (MEMBER writes tasks and projects; archiving/deleting workspaces or projects needs OWNER; VIEWER reads).',
          '- Hierarchy: workspace → workflow (project group) → project → tasks (subtasks, dependencies, recurrence-on-completion, comments, tags, custom values). Tasks without a project are personal "express" tasks. Objectives (user-owned) hold key results that drive their progress automatically.',
          '- Deletes are SOFT: workspaces/projects go to a trash and can be restored (ordo_*_restore). Never bulk-delete; confirm destructive actions.',
          '- Token scopes (read, tasks:write, projects:write, workspaces:write) plus the account workspace role limit what you can do; on a scope error, tell the user what their connection is missing.',
          '- Relative dates ("mañana") must become explicit dates before writes. Report tool errors honestly; never claim success without a tool result.',
          '',
          'Common flows: capture (ordo_task_create in the project the user names) → review (ordo_task_list filtered by due, ordo_analytics_summary) → plan (ordo_day_plan, apply only after approval) → OKR setup (ordo_objective_create + key results drive progress) → meetings (ordo_meeting_analyze then ordo_meeting_tasks_convert).',
        ].join('\n'),
      },
    );
    this.registerHealthTools();
  }

  get serverInfo(): { name: string; version: string } {
    return { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION };
  }

  getServer(): McpServer {
    return this.server;
  }

  async connect(transport: Transport): Promise<void> {
    this.transport = transport;
    await this.server.connect(transport);
    this.logger.log('MCP server connected to transport');
  }

  async close(): Promise<void> {
    await this.server.close();
    this.transport = undefined;
  }

  async onModuleDestroy(): Promise<void> {
    await this.close().catch((error: unknown) => {
      this.logger.warn(`Error closing MCP server: ${(error as Error).message}`);
    });
  }

  private registerHealthTools(): void {
    this.server.registerTool(
      'ordo_ping',
      {
        title: 'Ordo ping',
        description: 'Health check for the Ordo MCP server. Always returns ok.',
        inputSchema: z.object({}).shape,
      },
      async () => ({
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify({ ok: true, server: MCP_SERVER_NAME }),
          },
        ],
      }),
    );
  }
}
