import {
  BadRequestException,
  Injectable,
  Inject,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { ProjectRepository } from '@ordo-todo/core';
import {
  CreateProjectUseCase,
  UpdateProjectUseCase,
  ArchiveProjectUseCase,
  DeleteProjectUseCase,
  SoftDeleteProjectUseCase,
  RestoreProjectUseCase,
  PermanentDeleteProjectUseCase,
  GetDeletedProjectsUseCase,
} from '@ordo-todo/core';
import { CreateProjectDto } from './dto/create-project.dto';
import { UpdateProjectDto } from './dto/update-project.dto';
import { PrismaService } from '../database/prisma.service';
import { PlanLimitsService } from '../billing/plan-limits.service';
import { EmbeddingIndexerService } from '../ai/retrieval/embedding-indexer.service';

@Injectable()
export class ProjectsService {
  private readonly logger = new Logger(ProjectsService.name);

  constructor(
    @Inject('ProjectRepository')
    private readonly projectRepository: ProjectRepository,
    private readonly prisma: PrismaService,
    private readonly planLimits: PlanLimitsService,
    @Optional() private readonly indexer?: EmbeddingIndexerService,
  ) {}

  async create(createProjectDto: CreateProjectDto, userId?: string) {
    // ODD 012 S4: el plan del dueño del workspace limita sus proyectos
    await this.planLimits.assertWithinProjectLimit(
      createProjectDto.workspaceId,
    );

    const createProjectUseCase = new CreateProjectUseCase(
      this.projectRepository,
    );

    // Generate slug if not provided
    const slug =
      createProjectDto.slug || this.generateSlug(createProjectDto.name);

    let workflowId = createProjectDto.workflowId;
    if (workflowId) {
      // The workflow must group projects of the same workspace; a
      // foreign id would silently attach the project elsewhere.
      const workflow = await this.prisma.workflow.findFirst({
        where: { id: workflowId, workspaceId: createProjectDto.workspaceId },
        select: { id: true },
      });
      if (!workflow) {
        throw new BadRequestException(
          `Workflow ${workflowId} does not belong to workspace ${createProjectDto.workspaceId}`,
        );
      }
    } else {
      const defaultWorkflow = await this.prisma.workflow.findFirst({
        where: { workspaceId: createProjectDto.workspaceId },
      });
      if (defaultWorkflow) {
        workflowId = defaultWorkflow.id;
      } else {
        const newWorkflow = await this.prisma.workflow.create({
          data: {
            name: 'General',
            workspaceId: createProjectDto.workspaceId,
          },
        });
        workflowId = newWorkflow.id;
      }
    }

    const project = await createProjectUseCase.execute({
      ...createProjectDto,
      workflowId,
      slug,
      color: createProjectDto.color ?? '#6B7280',
      isDeleted: false,
      ownerId: userId ?? null,
    });
    await this.indexer?.indexContent(
      'PROJECT',
      String(project.id),
      `${project.props.name}\n${project.props.description ?? ''}`,
    );
    return project.props;
  }

  private generateSlug(name: string): string {
    return name
      .toLowerCase()
      .replace(/ /g, '-')
      .replace(/[^\w-]+/g, '');
  }

  async findAll(
    workspaceId: string,
    pagination?: { take?: number; skip?: number },
  ) {
    const projects = await this.projectRepository.findByWorkspaceId(
      workspaceId,
      pagination,
    );
    return projects.map((p) => p.props);
  }

  async findAllByUser(
    userId: string,
    pagination?: { take?: number; skip?: number },
  ) {
    const projects = await this.projectRepository.findAllByUserId(
      userId,
      pagination,
    );
    return projects.map((p) => p.props);
  }

  async findOne(id: string) {
    const project = await this.projectRepository.findById(id);
    return project?.props;
  }

  async findBySlug(slug: string, workspaceId: string) {
    const project = await this.projectRepository.findBySlug(slug, workspaceId);
    return project?.props;
  }

  async update(id: string, updateProjectDto: UpdateProjectDto) {
    const existing = await this.projectRepository.findById(id);
    if (!existing) {
      throw new NotFoundException('Project not found');
    }
    this.assertNotTrashed(existing);

    const updateProjectUseCase = new UpdateProjectUseCase(
      this.projectRepository,
    );
    const project = await updateProjectUseCase.execute(id, updateProjectDto);
    await this.indexer?.indexContent(
      'PROJECT',
      String(project.id),
      `${project.props.name}\n${project.props.description ?? ''}`,
    );
    return project.props;
  }

  /**
   * Lifecycle actions on a soft-deleted project used to pass (archive
   * toggling inside the trash, re-deleting, editing). The trash is a
   * resting state: restore first, then act (#545 sibling fix).
   */
  private assertNotTrashed(project: { props: { isDeleted: boolean } }): void {
    if (project.props.isDeleted) {
      throw new BadRequestException(
        'Project is in the trash; restore it first',
      );
    }
  }

  async archive(id: string) {
    this.logger.log(`Archiving project: ${id}`);
    const existing = await this.projectRepository.findById(id);
    if (!existing) {
      throw new NotFoundException('Project not found');
    }
    this.assertNotTrashed(existing);
    const archiveProjectUseCase = new ArchiveProjectUseCase(
      this.projectRepository,
    );
    const project = await archiveProjectUseCase.execute(id);
    this.logger.log(
      `Project ${id} archived successfully. Status: ${project.props.archived}`,
    );
    await this.indexer?.indexContent(
      'PROJECT',
      String(project.id),
      `${project.props.name}\n${project.props.description ?? ''}`,
    );
    return {
      ...project.props,
      isArchived: project.props.archived,
    };
  }

  async complete(id: string) {
    this.logger.log(`Completing project: ${id}`);
    const project = await this.projectRepository.findById(id);
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    this.assertNotTrashed(project);

    // Use the complete method from the entity
    const completedProject = project.complete();

    const updateProjectUseCase = new UpdateProjectUseCase(
      this.projectRepository,
    );
    const updated = await updateProjectUseCase.execute(id, {
      completed: completedProject.props.completed,
      completedAt: completedProject.props.completedAt,
    });

    this.logger.log(`Project ${id} completed at: ${updated.props.completedAt}`);
    await this.indexer?.indexContent(
      'PROJECT',
      String(updated.id),
      `${updated.props.name}\n${updated.props.description ?? ''}`,
    );
    return {
      ...updated.props,
      status: updated.props.completed ? 'COMPLETED' : 'ACTIVE',
    };
  }

  async remove(id: string) {
    const existing = await this.projectRepository.findById(id);
    if (!existing) {
      throw new NotFoundException('Project not found');
    }
    this.assertNotTrashed(existing);

    const softDeleteProjectUseCase = new SoftDeleteProjectUseCase(
      this.projectRepository,
    );
    await softDeleteProjectUseCase.execute(id);
    await this.indexer?.removeContent('PROJECT', id);
    return { success: true };
  }

  async getDeleted(workspaceId: string) {
    const getDeletedProjectsUseCase = new GetDeletedProjectsUseCase(
      this.projectRepository,
    );
    return getDeletedProjectsUseCase.execute(workspaceId);
  }

  async restore(id: string) {
    const restoreProjectUseCase = new RestoreProjectUseCase(
      this.projectRepository,
    );
    try {
      await restoreProjectUseCase.execute(id);
    } catch (error: any) {
      if (
        error.message?.includes('not found') ||
        error.message === 'Project not found'
      ) {
        throw new NotFoundException('Project not found');
      }
      throw error;
    }

    // Get the restored project to return it
    const project = await this.projectRepository.findById(id);
    if (!project) {
      throw new NotFoundException('Project not found');
    }
    await this.indexer?.indexContent(
      'PROJECT',
      String(project.id),
      `${project.props.name}\n${project.props.description ?? ''}`,
    );
    return {
      ...project.props,
      deletedAt: null,
    };
  }

  async permanentDelete(id: string) {
    const permanentDeleteProjectUseCase = new PermanentDeleteProjectUseCase(
      this.projectRepository,
    );
    try {
      await permanentDeleteProjectUseCase.execute(id);
      await this.indexer?.removeContent('PROJECT', id);
      return { success: true };
    } catch (error: any) {
      if (
        error.message?.includes('not found') ||
        error.message === 'Project not found'
      ) {
        throw new NotFoundException('Project not found');
      }
      throw error;
    }
  }
}
