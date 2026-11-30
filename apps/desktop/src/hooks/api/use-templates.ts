import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';

export interface TaskTemplate {
    id: string;
    name: string;
    description?: string;
    icon?: string;
    titlePattern?: string;
    defaultPriority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
    defaultEstimatedMinutes?: number;
    defaultDescription?: string;
    defaultTags?: string[];
    workspaceId: string;
    isPublic: boolean;
    createdAt: string;
    updatedAt: string;
}

export interface CreateTemplateDto {
    name: string;
    description?: string;
    icon?: string;
    titlePattern?: string;
    defaultPriority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
    defaultEstimatedMinutes?: number;
    defaultDescription?: string;
    defaultTags?: string[];
    workspaceId: string;
    isPublic?: boolean;
}

export type UpdateTemplateDto = Partial<Omit<CreateTemplateDto, 'workspaceId'>>;

export function useTemplates(workspaceId?: string) {
    return useQuery({
        queryKey: ['templates', { workspaceId }],
        queryFn: async () => {
            const data = await apiClient.getTemplates(workspaceId!);
            return (Array.isArray(data) ? data : []) as TaskTemplate[];
        },
        enabled: !!workspaceId,
    });
}

export function useTemplate(id: string) {
    return useQuery({
        queryKey: ['templates', id],
        queryFn: async () => {
            return (await apiClient.getTemplate(id)) as TaskTemplate;
        },
        enabled: !!id,
    });
}

export function useCreateTemplate() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (data: CreateTemplateDto) => {
            return (await apiClient.createTemplate(data)) as TaskTemplate;
        },
        onSuccess: (_, variables) => {
            queryClient.invalidateQueries({ queryKey: ['templates', { workspaceId: variables.workspaceId }] });
        },
    });
}

export function useUpdateTemplate() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ id, data }: { id: string; data: UpdateTemplateDto }) => {
            return (await apiClient.updateTemplate(id, data)) as TaskTemplate;
        },
        onSuccess: (_, variables) => {
            queryClient.invalidateQueries({ queryKey: ['templates'] });
            queryClient.invalidateQueries({ queryKey: ['templates', variables.id] });
        },
    });
}

export function useDeleteTemplate() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (id: string) => {
            await apiClient.deleteTemplate(id);
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['templates'] });
        },
    });
}
