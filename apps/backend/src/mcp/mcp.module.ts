import { Module } from '@nestjs/common';
import { ApiTokensModule } from '../api-tokens/api-tokens.module';
import { OAuthModule } from '../oauth/oauth.module';
import { V1Module } from '../v1/v1.module';
import { TasksModule } from '../tasks/tasks.module';
import { SchedulingModule } from '../scheduling/scheduling.module';
import { SearchModule } from '../search/search.module';
import { HabitsModule } from '../habits/habits.module';
import { ObjectivesModule } from '../objectives/objectives.module';
import { WorkspacesModule } from '../workspaces/workspaces.module';
import { TimersModule } from '../timers/timers.module';
import { NotesModule } from '../notes/notes.module';
import { TagsModule } from '../tags/tags.module';
import { MeetingsModule } from '../meetings/meetings.module';
import { ProjectsModule } from '../projects/projects.module';
import { WorkflowsModule } from '../workflows/workflows.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { CustomFieldsModule } from '../custom-fields/custom-fields.module';
import { AuthAuditService } from '../auth/auth-audit.service';
import { McpController } from './mcp.controller';
import { McpWellKnownController } from './mcp-well-known.controller';
import { McpProtocolService } from './mcp-protocol.service';
import { McpCatalogService } from './mcp-catalog.service';
import { McpMetadataService } from './mcp-metadata.service';
import { McpAuthGuard } from './mcp-auth.guard';

@Module({
  imports: [
    ApiTokensModule,
    OAuthModule,
    V1Module,
    TasksModule,
    // ODD 005 S6 (T5): RiskAlertService for ordo_day_plan risks.
    // No cycle: SchedulingModule imports RepositoriesModule only.
    SchedulingModule,
    SearchModule,
    HabitsModule,
    ObjectivesModule,
    // ordo_workspace_list + workspace names on task/project listings.
    WorkspacesModule,
    // Timer tools (start/stop/pause/resume/active).
    TimersModule,
    // Notes, tags and meetings tools (block D).
    NotesModule,
    TagsModule,
    MeetingsModule,
    // Project lifecycle tools (archive/complete/delete/restore/trash)
    // and workflow listing for project grouping.
    ProjectsModule,
    WorkflowsModule,
    // Analytics read tools (summary/period/project time distribution).
    AnalyticsModule,
    // Tranche E: notifications digest and custom fields.
    NotificationsModule,
    CustomFieldsModule,
  ],
  controllers: [McpController, McpWellKnownController],
  providers: [
    McpProtocolService,
    McpCatalogService,
    McpMetadataService,
    McpAuthGuard,
    AuthAuditService,
  ],
  exports: [McpProtocolService, McpAuthGuard],
})
export class McpModule {}
