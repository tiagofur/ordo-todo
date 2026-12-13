import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsObject, IsOptional, Max, Min } from 'class-validator';

/**
 * Campos editables del perfil de IA. Antes el body era `Record<string, any>`
 * y se clonaba tal cual sobre la entidad: un `userId` en el body hacía que el
 * upsert escribiera el perfil de OTRO usuario.
 */
export class UpdateAIProfileDto {
  @ApiPropertyOptional({ description: 'hour (0-23) → score (0-1)' })
  @IsOptional()
  @IsObject()
  peakHours?: Record<number, number>;

  @ApiPropertyOptional({ description: 'day (0-6) → score (0-1)' })
  @IsOptional()
  @IsObject()
  peakDays?: Record<number, number>;

  @ApiPropertyOptional({ minimum: 1, maximum: 1440 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(1440)
  avgTaskDuration?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 1 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  completionRate?: number;

  @ApiPropertyOptional({ description: 'category → score (0-1)' })
  @IsOptional()
  @IsObject()
  categoryPreferences?: Record<string, number>;
}
