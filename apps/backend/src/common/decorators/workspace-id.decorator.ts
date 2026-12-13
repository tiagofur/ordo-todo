import {
  BadRequestException,
  createParamDecorator,
  ExecutionContext,
} from '@nestjs/common';

function asId(value: unknown): string {
  if (typeof value !== 'string') {
    throw new BadRequestException('workspaceId must be a string');
  }
  return value;
}

/**
 * Param decorator to extract the workspaceId from the request.
 * The workspaceId should be provided as a header 'x-workspace-id' or query param 'workspaceId'.
 *
 * @example
 * @Get()
 * findAll(@WorkspaceId() workspaceId: string) { ... }
 */
export const WorkspaceId = createParamDecorator(
  (data: unknown, ctx: ExecutionContext): string => {
    const request = ctx.switchToHttp().getRequest();

    // Try to get from header first (preferred)
    const headerWorkspaceId = request.headers['x-workspace-id'];
    if (headerWorkspaceId) {
      return asId(headerWorkspaceId);
    }

    // Fall back to query param
    const queryWorkspaceId = request.query?.workspaceId;
    if (queryWorkspaceId) {
      return asId(queryWorkspaceId);
    }

    // Fall back to body (for POST requests)
    const bodyWorkspaceId = request.body?.workspaceId;
    if (bodyWorkspaceId) {
      return asId(bodyWorkspaceId);
    }

    // If attached by a guard
    if (request.workspaceId) {
      return request.workspaceId as string;
    }

    throw new BadRequestException(
      'WorkspaceId not found. Please provide x-workspace-id header or workspaceId query param.',
    );
  },
);
