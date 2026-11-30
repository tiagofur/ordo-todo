import { Test, TestingModule } from '@nestjs/testing';
import { CollaborationGateway } from './collaboration.gateway';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { TokenBlacklistService } from '../auth/token-blacklist.service';
import { Socket, Server } from 'socket.io';

describe('CollaborationGateway', () => {
  let gateway: CollaborationGateway;
  let jwtService: jest.Mocked<JwtService>;
  let configService: jest.Mocked<ConfigService>;
  let tokenBlacklistService: { isBlacklisted: jest.Mock };
  let prisma: {
    user: { findUnique: jest.Mock };
    task: { findUnique: jest.Mock; findFirst: jest.Mock };
  };

  const mockServer = {
    to: jest.fn().mockReturnThis(),
    emit: jest.fn(),
  } as unknown as Server;

  const createMockSocket = (userId?: string, token?: string): Socket => {
    const mockEmit = jest.fn();
    const mockToReturn = { emit: mockEmit };
    return {
      id: 'socket-123',
      data: { userId },
      handshake: {
        auth: { token },
        headers: {},
      },
      join: jest.fn(),
      leave: jest.fn(),
      emit: jest.fn(),
      disconnect: jest.fn(),
      to: jest.fn().mockReturnValue(mockToReturn),
      broadcast: {
        to: jest.fn().mockReturnValue({ emit: jest.fn() }),
        emit: jest.fn(),
      },
    } as unknown as Socket;
  };

  beforeEach(async () => {
    const mockJwtService = {
      verifyAsync: jest.fn(),
    };

    const mockConfigService = {
      get: jest.fn((key: string) => {
        if (key === 'CORS_ORIGINS') return 'http://localhost:3000';
        return undefined;
      }),
    };

    const mockPrismaService = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE' }),
      },
      workspace: {
        findFirst: jest.fn().mockResolvedValue({ id: 'workspace-1' }),
      },
      task: {
        findUnique: jest.fn(),
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'task-1', workspaceId: 'workspace-1' }),
      },
    };
    prisma = mockPrismaService;

    tokenBlacklistService = {
      isBlacklisted: jest.fn().mockResolvedValue(false),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CollaborationGateway,
        { provide: JwtService, useValue: mockJwtService },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: PrismaService, useValue: mockPrismaService },
        {
          provide: TokenBlacklistService,
          useValue: tokenBlacklistService,
        },
      ],
    }).compile();

    gateway = module.get<CollaborationGateway>(CollaborationGateway);
    jwtService = module.get<JwtService>(JwtService) as jest.Mocked<JwtService>;
    configService = module.get<ConfigService>(
      ConfigService,
    ) as jest.Mocked<ConfigService>;
    gateway.server = mockServer;
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(gateway).toBeDefined();
  });

  describe('handleConnection', () => {
    it('should authenticate user with valid access token', async () => {
      const mockSocket = createMockSocket(undefined, 'valid-token');
      jwtService.verifyAsync.mockResolvedValue({
        sub: 'user-123',
        email: 'test@example.com',
        tokenType: 'access',
      });

      await gateway.handleConnection(mockSocket);

      expect(jwtService.verifyAsync).toHaveBeenCalledWith('valid-token');
      expect(mockSocket.data.userId).toBe('user-123');
      expect(mockSocket.disconnect).not.toHaveBeenCalled();
    });

    it('should disconnect socket without token', async () => {
      const mockSocket = createMockSocket(undefined, undefined);

      await gateway.handleConnection(mockSocket);

      expect(mockSocket.disconnect).toHaveBeenCalled();
    });

    it('should disconnect socket with invalid token', async () => {
      const mockSocket = createMockSocket(undefined, 'invalid-token');
      jwtService.verifyAsync.mockRejectedValue(new Error('Invalid'));

      await gateway.handleConnection(mockSocket);

      expect(mockSocket.disconnect).toHaveBeenCalled();
    });

    it('should disconnect socket with non-access tokenType (refresh)', async () => {
      const mockSocket = createMockSocket(undefined, 'refresh-token');
      jwtService.verifyAsync.mockResolvedValue({
        sub: 'user-123',
        tokenType: 'refresh',
      });

      await gateway.handleConnection(mockSocket);

      expect(mockSocket.disconnect).toHaveBeenCalled();
      expect(mockSocket.data.userId).toBeUndefined();
    });

    it('should disconnect socket with calendar_feed token lacking tokenType', async () => {
      const mockSocket = createMockSocket(undefined, 'calendar-feed-token');
      jwtService.verifyAsync.mockResolvedValue({
        sub: 'user-123',
        type: 'calendar_feed',
      });

      await gateway.handleConnection(mockSocket);

      expect(mockSocket.disconnect).toHaveBeenCalled();
      expect(mockSocket.data.userId).toBeUndefined();
    });

    it('should disconnect socket with blacklisted token', async () => {
      const mockSocket = createMockSocket(undefined, 'revoked-token');
      jwtService.verifyAsync.mockResolvedValue({
        sub: 'user-123',
        tokenType: 'access',
      });
      tokenBlacklistService.isBlacklisted.mockResolvedValueOnce(true);

      await gateway.handleConnection(mockSocket);

      expect(mockSocket.disconnect).toHaveBeenCalled();
      expect(mockSocket.data.userId).toBeUndefined();
    });

    it('should disconnect socket for unknown or BLOCKED user', async () => {
      const missingSocket = createMockSocket(undefined, 'valid-token');
      jwtService.verifyAsync.mockResolvedValue({
        sub: 'missing-user',
        tokenType: 'access',
      });
      prisma.user.findUnique.mockResolvedValueOnce(null);

      await gateway.handleConnection(missingSocket);
      expect(missingSocket.disconnect).toHaveBeenCalled();

      const blockedSocket = createMockSocket(undefined, 'valid-token');
      prisma.user.findUnique.mockResolvedValueOnce({ status: 'BLOCKED' });

      await gateway.handleConnection(blockedSocket);
      expect(blockedSocket.disconnect).toHaveBeenCalled();
    });
  });

  describe('handleDisconnect', () => {
    it('should handle user disconnection', () => {
      const mockSocket = createMockSocket('user-123');

      // Should not throw
      expect(() => gateway.handleDisconnect(mockSocket)).not.toThrow();
    });
  });

  describe('handleJoinWorkspace', () => {
    it('should join user to workspace room', async () => {
      const mockSocket = createMockSocket('user-123');
      const data = { workspaceId: 'ws-456' };

      await gateway.handleJoinWorkspace(mockSocket, data);

      expect(mockSocket.join).toHaveBeenCalledWith('workspace:ws-456');
    });
  });

  describe('handleLeaveWorkspace', () => {
    it('should leave workspace room', () => {
      const mockSocket = createMockSocket('user-123');
      const data = { workspaceId: 'ws-456' };

      gateway.handleLeaveWorkspace(mockSocket, data);

      expect(mockSocket.leave).toHaveBeenCalledWith('workspace:ws-456');
    });

    it('should ignore a missing payload instead of throwing', () => {
      const mockSocket = createMockSocket('user-123');

      expect(() =>
        gateway.handleLeaveWorkspace(mockSocket, undefined as never),
      ).not.toThrow();
      expect(mockSocket.leave).not.toHaveBeenCalled();
    });
  });

  describe('handleJoinTask', () => {
    it('should join user to task room', async () => {
      const mockSocket = createMockSocket('user-123');
      const data = { taskId: 'task-789', workspaceId: 'ws-123' };

      await gateway.handleJoinTask(mockSocket, data);

      expect(mockSocket.join).toHaveBeenCalledWith('task:task-789');
    });
  });

  describe('handleLeaveTask', () => {
    it('should leave task room', () => {
      const mockSocket = createMockSocket('user-123');
      const data = { taskId: 'task-789' };

      gateway.handleLeaveTask(mockSocket, data);

      expect(mockSocket.leave).toHaveBeenCalledWith('task:task-789');
    });

    it('should ignore a missing payload instead of throwing', () => {
      const mockSocket = createMockSocket('user-123');

      expect(() =>
        gateway.handleLeaveTask(mockSocket, undefined as never),
      ).not.toThrow();
      expect(mockSocket.leave).not.toHaveBeenCalled();
    });
  });

  describe('handleTaskUpdate', () => {
    it('should broadcast task update to room', async () => {
      const mockSocket = createMockSocket('user-123');
      mockSocket.data.currentTaskId = 'task-789';
      const data = {
        taskId: 'task-789',
        changes: { status: 'COMPLETED' },
      };

      await gateway.handleTaskUpdate(mockSocket, data);

      // Should broadcast to task room using client.to()
      expect(mockSocket.to).toHaveBeenCalledWith('task:task-789');
    });

    it('should refuse broadcast when membership was revoked since join', async () => {
      const mockSocket = createMockSocket('user-123');
      mockSocket.data.currentTaskId = 'task-789';
      prisma.task.findFirst.mockResolvedValueOnce(null);

      await gateway.handleTaskUpdate(mockSocket, {
        taskId: 'task-789',
        changes: { status: 'COMPLETED' },
      });

      expect(mockSocket.emit).toHaveBeenCalledWith(
        'error',
        expect.objectContaining({ message: 'Unauthorized access to task' }),
      );
      expect(mockSocket.to).not.toHaveBeenCalled();
    });

    it('should reject non-object changes payloads', async () => {
      const mockSocket = createMockSocket('user-123');
      mockSocket.data.currentTaskId = 'task-789';

      await gateway.handleTaskUpdate(mockSocket, {
        taskId: 'task-789',
        changes: 'COMPLETED',
      });

      expect(mockSocket.emit).toHaveBeenCalledWith(
        'error',
        expect.objectContaining({ message: 'Invalid changes payload' }),
      );
      expect(mockSocket.to).not.toHaveBeenCalled();
    });
  });

  describe('broadcastTaskChange', () => {
    it('should emit event to task room', () => {
      gateway.broadcastTaskChange('task-123', { status: 'DONE' }, 'user-123');

      expect(mockServer.to).toHaveBeenCalledWith('task:task-123');
      expect(mockServer.emit).toHaveBeenCalledWith(
        'task-updated',
        expect.objectContaining({
          taskId: 'task-123',
          changes: { status: 'DONE' },
        }),
      );
    });
  });
});
