import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

/** Body de PATCH /focus/preferences (antes sin validar). */
export class UpdateFocusPreferencesDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 100, example: 70 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  defaultVolume?: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  enableTransitions?: boolean;

  @ApiPropertyOptional({ nullable: true, example: 'mode-deep-work' })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(100)
  preferredModeId?: string | null;
}

/** Body de POST /focus/track-usage (antes sin validar). */
export class TrackUsageDto {
  @ApiProperty({ example: 'track-rain-sounds' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  trackId!: string;

  @ApiProperty({ minimum: 0, maximum: 1440, example: 25 })
  @IsInt()
  @Min(0)
  @Max(1440)
  durationMinutes!: number;
}
