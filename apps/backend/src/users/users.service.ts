import {
  Injectable,
  Inject,
  Logger,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { unlink } from 'fs/promises';
import { basename, join } from 'path';
import type { UserRepository } from '@ordo-todo/core';
import { UserByEmail, ChangeUserName } from '@ordo-todo/core';
import { PrismaService } from '../database/prisma.service';
import { StripeService } from '../billing/stripe.service';
import { isAdminEmail } from '../common/utils/admin-emails';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { UpdatePreferencesDto } from './dto/update-preferences.dto';
import { UserProfileResponseDto } from './dto/user-response.dto';

const BILLABLE_STATUSES = ['ACTIVE', 'PAST_DUE', 'TRIALING', 'UNPAID'];

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @Inject('UserRepository')
    private readonly userRepository: UserRepository,
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly stripeService: StripeService,
  ) {}

  async getMe(email: string) {
    try {
      const userByEmailUseCase = new UserByEmail(this.userRepository);
      const user = await userByEmailUseCase.execute(email);
      // ODD 019: single source of truth for the admin menu entry.
      return user
        ? { ...user.props, isAdmin: isAdminEmail(this.configService, email) }
        : null;
    } catch {
      return null;
    }
  }

  /**
   * Get full user profile with subscription, integrations, and preferences
   */
  async getFullProfile(email: string): Promise<UserProfileResponseDto> {
    try {
      // Use explicit select to avoid issues with missing columns in database
      const user = await this.prisma.user.findUnique({
        where: { email },
        select: {
          id: true,
          email: true,
          username: true,
          name: true,
          emailVerified: true,
          image: true,
          phone: true,
          jobTitle: true,
          department: true,
          bio: true,
          timezone: true,
          locale: true,
          lastUsernameChangeAt: true,
          createdAt: true,
          updatedAt: true,
          subscription: true,
          integrations: true,
          preferences: true,
        },
      });

      if (!user) {
        throw new NotFoundException('User not found');
      }

      return {
        id: user.id,
        email: user.email,
        username: user.username,
        name: user.name,
        emailVerified: user.emailVerified,
        image: user.image,
        phone: user.phone,
        jobTitle: user.jobTitle,
        department: user.department,
        bio: user.bio,
        timezone: user.timezone,
        locale: user.locale,
        lastUsernameChangeAt: user.lastUsernameChangeAt ?? null,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        subscription: user.subscription
          ? {
              plan: user.subscription.plan,
              status: user.subscription.status,
              expiresAt: user.subscription.stripeCurrentPeriodEnd,
            }
          : null,
        integrations: (user.integrations ?? []).map((integration) => ({
          provider: String(integration.provider),
          isActive: integration.isActive,
          providerEmail: integration.providerEmail,
          lastSyncAt: integration.lastSyncAt,
        })),
        preferences: user.preferences
          ? {
              theme: user.preferences.theme,
              defaultView: user.preferences.defaultView,
              startOfWeek: user.preferences.startOfWeek,
              timerMode: user.preferences.timerMode,
              pomodoroDuration: user.preferences.pomodoroDuration,
              shortBreakDuration: user.preferences.shortBreakDuration,
              longBreakDuration: user.preferences.longBreakDuration,
              pomodorosUntilLongBreak: user.preferences.pomodorosUntilLongBreak,
              enableSounds: user.preferences.enableSounds,
              enableNotifications: user.preferences.enableNotifications,
              focusAudio: user.preferences.focusAudio,
              enableAI: user.preferences.enableAI,
              aiAggressiveness: user.preferences.aiAggressiveness,
              aiSuggestTaskDurations: user.preferences.aiSuggestTaskDurations,
              aiSuggestPriorities: user.preferences.aiSuggestPriorities,
              aiSuggestScheduling: user.preferences.aiSuggestScheduling,
              aiWeeklyReports: user.preferences.aiWeeklyReports,
              morningEnergy: String(user.preferences.morningEnergy),
              afternoonEnergy: String(user.preferences.afternoonEnergy),
              eveningEnergy: String(user.preferences.eveningEnergy),
              shareAnalytics: user.preferences.shareAnalytics,
              showActivityStatus: user.preferences.showActivityStatus,
              taskRemindersEmail: user.preferences.taskRemindersEmail,
              weeklyDigestEmail: user.preferences.weeklyDigestEmail,
              marketingEmail: user.preferences.marketingEmail,
              completedTasksRetention: user.preferences.completedTasksRetention,
              timeSessionsRetention: user.preferences.timeSessionsRetention,
            }
          : null,
      };
    } catch (error) {
      // Re-throw known exceptions
      if (error instanceof NotFoundException) {
        throw error;
      }
      // Log unexpected errors with details for debugging
      console.error(
        '[UsersService.getFullProfile] Error loading profile for:',
        email,
        error,
      );
      throw new BadRequestException(
        `Failed to load profile data: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  async updateProfile(email: string, updateProfileDto: UpdateProfileDto) {
    // Use UserRepository to find user
    const userEntity = await this.userRepository.findByEmail(email);

    if (!userEntity) {
      throw new NotFoundException('User not found');
    }

    const userProps = userEntity.props;

    // Check if username is being updated and if it's unique
    if (updateProfileDto.username) {
      if (updateProfileDto.username !== userProps.username) {
        // Check 30-day cooldown
        if (userProps.lastUsernameChangeAt) {
          const daysSinceLastChange = Math.floor(
            (Date.now() - new Date(userProps.lastUsernameChangeAt).getTime()) /
              (1000 * 60 * 60 * 24),
          );
          if (daysSinceLastChange < 30) {
            throw new BadRequestException(
              `You can change your username again in ${30 - daysSinceLastChange} days`,
            );
          }
        }

        // Only select id to check existence (keep Prisma for username uniqueness check)
        const existingUser = await this.prisma.user.findUnique({
          where: { username: updateProfileDto.username },
          select: { id: true },
        });

        if (existingUser) {
          throw new BadRequestException('Username already taken');
        }
      }
    }

    // Prepare update data
    const updateData: any = {
      name: updateProfileDto.name,
      phone: updateProfileDto.phone,
      jobTitle: updateProfileDto.jobTitle,
      department: updateProfileDto.department,
      bio: updateProfileDto.bio,
      timezone: updateProfileDto.timezone,
      locale: updateProfileDto.locale,
      image: updateProfileDto.image,
    };

    // If username is being changed, update it and track the change time
    if (
      updateProfileDto.username &&
      updateProfileDto.username !== userProps.username
    ) {
      updateData.username = updateProfileDto.username;
      updateData.lastUsernameChangeAt = new Date();
    }

    // Update using UserRepository
    await this.userRepository.updateProps(userEntity, updateData);
    const updatedUser = await this.userRepository.findByEmail(email);

    if (!updatedUser) {
      throw new NotFoundException('User not found after update');
    }

    return {
      success: true,
      user: {
        id: updatedUser.id,
        name: updatedUser.props.name,
        email: updatedUser.props.email,
        username: updatedUser.props.username,
        phone: updatedUser.props.phone,
        jobTitle: updatedUser.props.jobTitle,
        department: updatedUser.props.department,
        bio: updatedUser.props.bio,
        timezone: updatedUser.props.timezone,
        locale: updatedUser.props.locale,
        image: updatedUser.props.image,
      },
    };
  }

  /**
   * Update user preferences (AI and privacy settings)
   */
  async updatePreferences(email: string, dto: UpdatePreferencesDto) {
    // Use UserRepository to find user
    const userEntity = await this.userRepository.findByEmail(email);

    if (!userEntity) {
      throw new NotFoundException('User not found');
    }

    // Upsert preferences using Prisma (specific upsert operation)
    const preferences = await this.prisma.userPreferences.upsert({
      where: { userId: userEntity.id },
      create: {
        userId: userEntity.id,
        ...dto,
      },
      update: {
        ...dto,
      },
    });

    return {
      success: true,
      preferences: {
        theme: preferences.theme,
        defaultView: preferences.defaultView,
        startOfWeek: preferences.startOfWeek,
        timerMode: preferences.timerMode,
        pomodoroDuration: preferences.pomodoroDuration,
        shortBreakDuration: preferences.shortBreakDuration,
        longBreakDuration: preferences.longBreakDuration,
        pomodorosUntilLongBreak: preferences.pomodorosUntilLongBreak,
        enableSounds: preferences.enableSounds,
        enableNotifications: preferences.enableNotifications,
        ritualMorningReminder: preferences.ritualMorningReminder,
        ritualEveningReminder: preferences.ritualEveningReminder,
        ritualMorningTime: preferences.ritualMorningTime,
        ritualEveningTime: preferences.ritualEveningTime,
        focusAudio: preferences.focusAudio,
        enableAI: preferences.enableAI,
        aiAggressiveness: preferences.aiAggressiveness,
        aiSuggestTaskDurations: preferences.aiSuggestTaskDurations,
        aiSuggestPriorities: preferences.aiSuggestPriorities,
        aiSuggestScheduling: preferences.aiSuggestScheduling,
        aiWeeklyReports: preferences.aiWeeklyReports,
        morningEnergy: preferences.morningEnergy,
        afternoonEnergy: preferences.afternoonEnergy,
        eveningEnergy: preferences.eveningEnergy,
        shareAnalytics: preferences.shareAnalytics,
        showActivityStatus: preferences.showActivityStatus,
        taskRemindersEmail: preferences.taskRemindersEmail,
        weeklyDigestEmail: preferences.weeklyDigestEmail,
        marketingEmail: preferences.marketingEmail,
        completedTasksRetention: preferences.completedTasksRetention,
        timeSessionsRetention: preferences.timeSessionsRetention,
      },
    };
  }

  /**
   * Get user integrations
   */
  async getIntegrations(email: string) {
    // Use select with include for integrations only
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        integrations: {
          select: {
            id: true,
            provider: true,
            isActive: true,
            providerEmail: true,
            lastSyncAt: true,
            createdAt: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user.integrations.map((integration) => ({
      id: integration.id,
      provider: integration.provider,
      isActive: integration.isActive,
      providerEmail: integration.providerEmail,
      lastSyncAt: integration.lastSyncAt,
      createdAt: integration.createdAt,
    }));
  }

  /**
   * Connect or update a user integration (Google Calendar, etc.)
   */
  async connectIntegration(
    email: string,
    provider: any,
    data: {
      providerEmail?: string;
      accessToken?: string;
      refreshToken?: string;
      settings?: Record<string, any>;
    } = {},
  ) {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const integration = await this.prisma.userIntegration.upsert({
      where: {
        userId_provider: {
          userId: user.id,
          provider,
        },
      },
      update: {
        isActive: true,
        providerEmail: data.providerEmail || user.email,
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        settings: data.settings || {},
        lastSyncAt: new Date(),
      },
      create: {
        userId: user.id,
        provider,
        isActive: true,
        providerEmail: data.providerEmail || user.email,
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        settings: data.settings || {},
        lastSyncAt: new Date(),
      },
    });

    return {
      success: true,
      message: `${provider} connected successfully`,
      integration: {
        id: integration.id,
        provider: integration.provider,
        isActive: integration.isActive,
        providerEmail: integration.providerEmail,
        lastSyncAt: integration.lastSyncAt,
      },
    };
  }

  /**
   * Disconnect a user integration
   */
  async disconnectIntegration(email: string, provider: any) {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    await this.prisma.userIntegration.deleteMany({
      where: {
        userId: user.id,
        provider,
      },
    });

    return {
      success: true,
      message: `${provider} disconnected successfully`,
    };
  }

  /**
   * Delete user account and all associated data (audit B1).
   *
   * Seguro por diseño: nunca destruye datos de terceros, corta el cobro de
   * Stripe y limpia los ficheros que quedarían huérfanos (las cascadas
   * borran filas, no archivos).
   */
  async deleteAccount(email: string) {
    const userEntity = await this.userRepository.findByEmail(email);

    if (!userEntity) {
      throw new NotFoundException('User not found');
    }
    const userId = userEntity.id;

    // 1) Un owner con miembros no puede arrasar su workspace: exige
    // transferir la propiedad (o expulsar a los miembros) primero.
    // Nota: workspaces soft-deleted con miembros también se destruyen con la
    // cascada — decisión de producto consciente: borrar/restore/permanent-
    // delete son owner-only, así que nadie más puede revivirlos.
    const sharedWorkspaces = await this.prisma.workspace.findMany({
      where: {
        ownerId: userId,
        deletedAt: null,
        members: { some: { userId: { not: userId } } },
      },
      select: {
        id: true,
        name: true,
        // Conteo SOLO de terceros: la member row del propia owner no cuenta.
        _count: {
          select: { members: { where: { userId: { not: userId } } } },
        },
      },
    });
    if (sharedWorkspaces.length > 0) {
      throw new ConflictException({
        statusCode: HttpStatus.CONFLICT,
        code: 'WORKSPACE_OWNERSHIP_TRANSFER_REQUIRED',
        message:
          'Tienes espacios de trabajo con otros miembros. Transfiere la propiedad o elimina los espacios antes de borrar tu cuenta.',
        workspaces: sharedWorkspaces.map((w) => ({
          id: w.id,
          name: w.name,
          members: w._count.members,
        })),
      });
    }

    // 2) Cortar el cobro: la suscripción Stripe activa se cancela YA (sin
    // reembolso; la cuenta desaparece). Un fallo real de Stripe aborta el
    // borrado para que el usuario reintente con el cobro intacto.
    await this.cancelStripeSubscription(userId);

    // 3) Ficheros que quedarían huérfanos: las cascadas borran las filas de
    // attachments, no los binarios en disk; tampoco el avatar local.
    await this.deleteOwnedAttachmentFiles(userId);
    await this.deleteLocalAvatar(userEntity.props?.image);

    // 4) Hard delete con las cascadas existentes (solo datos propios: los
    // workspaces compartidos ya fueron bloqueados en el paso 1).
    await this.userRepository.delete(userId);

    return { success: true, message: 'Account deleted successfully' };
  }

  private async deleteLocalAvatar(image?: string | null): Promise<void> {
    if (!image?.startsWith('/uploads/')) {
      return; // URL externa (S3/R2/Google): nada local que borrar
    }
    try {
      await unlink(
        join(
          process.cwd(),
          'uploads',
          basename(image.replace('/uploads/', '')),
        ),
      );
    } catch {
      // Avatar ya ausente: no bloquea el borrado.
    }
  }

  private async cancelStripeSubscription(userId: string): Promise<void> {
    const subscription = await this.prisma.subscription.findUnique({
      where: { userId },
      select: { stripeSubscriptionId: true, status: true },
    });
    if (!subscription?.stripeSubscriptionId) {
      return;
    }
    if (!BILLABLE_STATUSES.includes(subscription.status)) {
      return; // CANCELED/INCOMPLETE: nada activo que cortar
    }
    try {
      await this.stripeService
        .getClient()
        .subscriptions.cancel(subscription.stripeSubscriptionId);
    } catch (error) {
      if (
        error instanceof HttpException &&
        error.getStatus() === HttpStatus.SERVICE_UNAVAILABLE
      ) {
        // Stripe sin STRIPE_SECRET_KEY: no hay cobro que cancelar.
        this.logger.warn(
          'Stripe no configurado: se omite la cancelación de suscripción en el borrado de cuenta.',
        );
        return;
      }
      throw new ServiceUnavailableException(
        'No se pudo cancelar la suscripción de Stripe; tu cuenta NO fue borrada. Reintenta en unos minutos.',
      );
    }
  }

  private async deleteOwnedAttachmentFiles(userId: string): Promise<void> {
    // (1) Filas de adjuntos SUBIDOS por el usuario sobreviven a su borrado
    // (uploadedBy es SetNull): se eliminan aquí para que ninguna quede
    // apuntando a un archivo que ya no existe — incluso las de tareas ajenas
    // donde el usuario fue assignee (AttachmentGuard lo permite).
    await this.prisma.attachment.deleteMany({
      where: { uploadedById: userId },
    });

    // (2) Las filas de adjuntos en tareas PROPIAS mueren con la cascada
    // Task→Attachment; sus binarios hay que borrarlos a mano.
    const attachments = await this.prisma.attachment.findMany({
      where: { task: { ownerId: userId } },
      select: { url: true },
    });
    const uploadsDir = join(process.cwd(), 'uploads');
    for (const { url } of attachments) {
      // url también puede ser un enlace S3/R2 externo: solo hay local que
      // borrar bajo /uploads/, con basename para no salir del directorio.
      if (!url?.startsWith('/uploads/')) {
        continue;
      }
      try {
        await unlink(join(uploadsDir, basename(url.replace('/uploads/', ''))));
      } catch {
        // Archivo ya ausente: el borrado de cuenta no debe bloquearse por él.
      }
    }
  }

  /**
   * Export user data (GDPR compliance)
   */
  async exportData(email: string) {
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: {
        preferences: true,
        subscription: true,
        integrations: true,
        workspaces: {
          include: {
            workspace: true,
          },
        },
        ownedTasks: {
          take: 1000, // Limit for performance
        },
        activities: {
          take: 1000,
        },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    // Return data in a structured format
    return {
      profile: {
        id: user.id,
        email: user.email,
        name: user.name,
        phone: user.phone,
        jobTitle: user.jobTitle,
        department: user.department,
        bio: user.bio,
        timezone: user.timezone,
        locale: user.locale,
        createdAt: user.createdAt,
      },
      preferences: user.preferences,
      subscription: user.subscription,
      integrations: user.integrations,
      workspaces: user.workspaces.map((wm) => ({
        name: wm.workspace.name,
        role: wm.role,
        joinedAt: wm.joinedAt,
      })),
      tasks: user.ownedTasks,
      activities: user.activities,
      exportedAt: new Date().toISOString(),
    };
  }

  /**
   * Update user avatar URL
   *
   * @param email - User email
   * @param avatarUrl - New avatar URL
   * @returns Updated user
   * @throws {NotFoundException} If user not found
   */
  async updateAvatar(email: string, avatarUrl: string): Promise<void> {
    const user = await this.userRepository.findByEmail(email);

    if (!user) {
      throw new NotFoundException('User not found');
    }

    await this.userRepository.updateProps(user, { image: avatarUrl });
  }

  /**
   * Remove user avatar
   *
   * @param email - User email
   * @returns void
   * @throws {NotFoundException} If user not found
   */
  async removeAvatar(email: string): Promise<void> {
    const user = await this.userRepository.findByEmail(email);

    if (!user) {
      throw new NotFoundException('User not found');
    }

    await this.userRepository.updateProps(user, { image: null });
  }
}
