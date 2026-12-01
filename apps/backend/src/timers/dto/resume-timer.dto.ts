import { IsDate, IsOptional } from 'class-validator';
import { Type } from 'class-transformer';

export class ResumeTimerDto {
  /**
   * Deprecated/ignored: the server anchors pause duration to the stored
   * `currentPauseStart`. Kept optional for backwards compatibility with
   * older clients that still send it.
   */
  @IsOptional()
  @IsDate()
  @Type(() => Date)
  pauseStartedAt?: Date;
}
