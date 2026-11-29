import { BadRequestException, Injectable, Inject } from '@nestjs/common';
import type { WorkflowRepository } from '@ordo-todo/core';
import {
  CreateWorkflowUseCase,
  ListWorkflowsUseCase,
  UpdateWorkflowUseCase,
  DeleteWorkflowUseCase,
} from '@ordo-todo/core';
import { PrismaService } from '../database/prisma.service';
import { CreateWorkflowDto } from './dto/create-workflow.dto';
import { UpdateWorkflowDto } from './dto/update-workflow.dto';

@Injectable()
export class WorkflowsService {
  constructor(
    @Inject('WorkflowRepository')
    private readonly workflowRepository: WorkflowRepository,
    private readonly prisma: PrismaService,
  ) {}

  async create(createWorkflowDto: CreateWorkflowDto) {
    const createWorkflowUseCase = new CreateWorkflowUseCase(
      this.workflowRepository,
    );
    const workflow = await createWorkflowUseCase.execute(createWorkflowDto);
    return workflow.props;
  }

  /**
   * A workspaceId is mandatory: passing undefined used to list every
   * workflow of every workspace (the repository drops the filter).
   */
  async findAll(workspaceId?: string) {
    if (!workspaceId) {
      throw new BadRequestException('workspaceId is required');
    }
    const listWorkflowsUseCase = new ListWorkflowsUseCase(
      this.workflowRepository,
    );
    const workflows = await listWorkflowsUseCase.execute(workspaceId);
    return workflows.map((w) => w.props);
  }

  async findOne(id: string) {
    const workflow = await this.workflowRepository.findById(id);
    if (!workflow) {
      return null;
    }
    return workflow.props;
  }

  async update(id: string, updateWorkflowDto: UpdateWorkflowDto) {
    const updateWorkflowUseCase = new UpdateWorkflowUseCase(
      this.workflowRepository,
    );
    const workflow = await updateWorkflowUseCase.execute({
      id,
      ...updateWorkflowDto,
    });
    return workflow.props;
  }

  /**
   * Deleting a workflow would hard-cascade every project (and every
   * task inside them) through Prisma's onDelete — the documented
   * contract says they must be reassigned or deleted first, so refuse
   * instead of destroying them silently.
   */
  async remove(id: string) {
    const projectCount = await this.prisma.project.count({
      where: { workflowId: id },
    });
    if (projectCount > 0) {
      throw new BadRequestException(
        `Cannot delete workflow: it still has ${projectCount} project(s). Reassign or delete them first.`,
      );
    }
    const deleteWorkflowUseCase = new DeleteWorkflowUseCase(
      this.workflowRepository,
    );
    await deleteWorkflowUseCase.execute(id);
    return { success: true };
  }
}
