import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class LogoutDto {
  @ApiPropertyOptional({
    description:
      'Optional refresh token for non-cookie clients (desktop/mobile/extension) so logout revokes both access and refresh tokens',
  })
  @IsOptional()
  @IsString()
  refreshToken?: string;
}
