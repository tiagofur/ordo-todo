import { Injectable, NotFoundException, Inject } from '@nestjs/common';
import { TaskTemplate } from '@ordo-todo/core';
import type {
  ITaskTemplateRepository,
  TaskTemplateProps,
} from '@ordo-todo/core';
import { CreateTemplateDto, UpdateTemplateDto } from './dto/template.dto';

@Injectable()
export class TemplatesService {
  constructor(
    @Inject('TaskTemplateRepository')
    private readonly templateRepository: ITaskTemplateRepository,
  ) {}

  private toResponse(template: TaskTemplate): TaskTemplateProps {
    return template.props;
  }

  private async findEntityOrThrow(id: string): Promise<TaskTemplate> {
    const template = await this.templateRepository.findById(id);

    if (!template) {
      throw new NotFoundException(`Task template with ID ${id} not found`);
    }

    return template;
  }

  async create(dto: CreateTemplateDto): Promise<TaskTemplateProps> {
    const template = TaskTemplate.create({
      name: dto.name,
      description: dto.description,
      icon: dto.icon,
      titlePattern: dto.titlePattern,
      defaultPriority: dto.defaultPriority as any,
      defaultEstimatedMinutes: dto.defaultEstimatedMinutes,
      defaultDescription: dto.defaultDescription,
      defaultTags: dto.defaultTags,
      workspaceId: dto.workspaceId,
      isPublic: dto.isPublic ?? true,
    });

    const created = await this.templateRepository.create(template);
    return this.toResponse(created);
  }

  async findAll(
    workspaceId: string,
    pagination?: { take?: number; skip?: number },
  ): Promise<TaskTemplateProps[]> {
    const templates = await this.templateRepository.findByWorkspaceId(
      workspaceId,
      pagination,
    );
    return templates.map((t) => this.toResponse(t));
  }

  async findOne(id: string): Promise<TaskTemplateProps> {
    const template = await this.findEntityOrThrow(id);
    return this.toResponse(template);
  }

  async update(id: string, dto: UpdateTemplateDto): Promise<TaskTemplateProps> {
    const template = await this.findEntityOrThrow(id);

    const updatedTemplate = template.update({
      name: dto.name,
      description: dto.description,
      icon: dto.icon,
      titlePattern: dto.titlePattern,
      defaultPriority: dto.defaultPriority,
      defaultEstimatedMinutes: dto.defaultEstimatedMinutes,
      defaultDescription: dto.defaultDescription,
      defaultTags: dto.defaultTags,
      isPublic: dto.isPublic,
    });

    const saved = await this.templateRepository.update(updatedTemplate);
    return this.toResponse(saved);
  }

  async remove(id: string): Promise<void> {
    await this.findEntityOrThrow(id);
    return this.templateRepository.delete(id);
  }
}
