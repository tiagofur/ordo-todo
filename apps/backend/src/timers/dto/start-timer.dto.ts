import {
  IsString,
  MinLength,
  IsEnum,
  IsOptional,
  IsInt,
  Min,
  Max,
} from 'class-validator';

export class StartTimerDto {
  @IsOptional()
  taskId?: string;

  @IsEnum(['WORK', 'SHORT_BREAK', 'LONG_BREAK', 'CONTINUOUS'])
  @IsOptional()
  type?: 'WORK' | 'SHORT_BREAK' | 'LONG_BREAK' | 'CONTINUOUS';

  /**
   * Planned length in minutes suggested by the client (mobile free-focus
   * presets). Optional: absent means the server-owned Pomodoro preferences
   * still rule. Without it the native apps' presets could never start a
   * session — the strict ValidationPipe rejected the property outright.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(600)
  durationMinutes?: number;
}
