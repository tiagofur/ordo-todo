import { Module, forwardRef } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { NotificationsService } from './notifications.service';
import { NotificationsController } from './notifications.controller';
import { SmartNotificationsService } from './smart-notifications.service';
import { NotificationsGateway } from './notifications.gateway';
import { DatabaseModule } from '../database/database.module';
import { RepositoriesModule } from '../repositories/repositories.module';
import { AIModule } from '../ai/ai.module';
import { SlackModule } from '../slack/slack.module';
import { TokenBlacklistService } from '../auth/token-blacklist.service';

@Module({
  imports: [
    DatabaseModule,
    RepositoriesModule,
    forwardRef(() => AIModule),
    forwardRef(() => SlackModule),
    JwtModule.registerAsync({
      imports: [ConfigModule],
      useFactory: (configService: ConfigService) => ({
        secret: configService.get<string>('JWT_SECRET'),
        signOptions: { expiresIn: '1d' as const },
      }),
      inject: [ConfigService],
    }),
  ],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    SmartNotificationsService,
    NotificationsGateway,
    TokenBlacklistService,
  ],
  exports: [NotificationsService, NotificationsGateway],
})
export class NotificationsModule {}
