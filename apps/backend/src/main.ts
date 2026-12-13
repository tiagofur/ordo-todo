import { NestFactory, HttpAdapterHost } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { DefaultBodyPipe } from './common/pipes/default-body.pipe';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { WinstonModule } from 'nest-winston';
import helmet from 'helmet';
import compression from 'compression';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { loggerConfig } from './common/logger/logger.config';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import {
  CorrelationIdMiddleware,
  correlationIdMiddleware,
} from './common/middleware/correlation-id.middleware';
import cookieParser from 'cookie-parser';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: WinstonModule.createLogger(loggerConfig),
    // Required by Slack request verification (HMAC over the raw body).
    rawBody: true,
  });

  // Parse cookies
  app.use(cookieParser());

  const configService = app.get(ConfigService);
  const httpAdapter = app.get(HttpAdapterHost);
  const isProduction = configService.get<string>('NODE_ENV') === 'production';

  // Production sits behind Traefik (one hop) and the backend port is not
  // published, so trusting a single proxy is what lets rate limiting and audit
  // logs see the client IP instead of the proxy's.
  if (isProduction) {
    app.set('trust proxy', 1);
  }

  // CORS - MUST be configured before helmet and other middleware
  const corsOrigins = (configService.get<string>('CORS_ORIGINS') || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  app.enableCors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like mobile apps or curl requests)
      if (!origin) return callback(null, true);

      // Check if origin is in allowed list or is a local/Tauri origin
      // (Tauri 2 mobile serves the WebView from https://tauri.localhost)
      if (
        corsOrigins.indexOf(origin) !== -1 ||
        /^http:\/\/localhost(:\d+)?$/.test(origin) ||
        /^tauri:\/\//.test(origin) ||
        origin === 'http://tauri.localhost' ||
        origin === 'https://tauri.localhost'
      ) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS',
    allowedHeaders:
      'Content-Type, Accept, Authorization, x-csrf-token, X-Correlation-ID',
  });

  // Security headers
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' }, // Allow resource sharing for uploads
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"], // unsafe-inline needed for styled-components
          scriptSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'https:'],
          connectSrc: ["'self'", ...corsOrigins], // Allow CORS origins
          fontSrc: ["'self'"],
          objectSrc: ["'none'"],
          mediaSrc: ["'self'"],
          frameSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
        },
      },
      hsts: {
        maxAge: 31536000, // 1 year in seconds
        includeSubDomains: true,
        preload: true,
      },
      noSniff: true,
      xssFilter: true,
      referrerPolicy: { policy: 'no-referrer' },
      permittedCrossDomainPolicies: false,
      hidePoweredBy: true,
      ieNoOpen: true,
      frameguard: { action: 'deny' },
    }),
  );

  // Compression middleware (compress responses > 1KB)
  app.use(
    compression({
      threshold: 1024, // 1KB
    }),
  );

  // Apply correlation ID middleware (must be before all other middleware)
  app.use(correlationIdMiddleware);

  // Apply logging interceptor globally
  app.useGlobalInterceptors(new LoggingInterceptor());

  // ODD 030 T3: no static serving for uploads. Files are only served
  // through GET /attachments/:id/download (AttachmentGuard). The
  // ./uploads directory stays on disk as the storage backend; external
  // /uploads/* links intentionally stop working (that was the leak).

  // Global prefix. The public /v1 surface is mounted outside it so its
  // URLs stay version-pinned and stable: /v1/... instead of /api/v1/v1/....
  // MCP and its RFC 9728/8414 discovery endpoints also live at the origin
  // root: OAuth clients (Claude, ChatGPT, Cursor…) probe
  // /.well-known/* on the host itself and the connector URL is /mcp.
  app.setGlobalPrefix(configService.get<string>('API_PREFIX')!, {
    exclude: ['v1/{*path}', 'mcp', 'mcp/{*path}', '.well-known/{*path}'],
  });

  // Swagger API documentation
  const config = new DocumentBuilder()
    .setTitle('Ordo-Todo API')
    .setDescription(
      `# Ordo-Todo REST API

## Overview
Ordo-Todo is a comprehensive task management platform with AI-powered productivity features.

## Authentication
Most endpoints require a valid JWT token in the Authorization header:
\`\`\`
Authorization: Bearer <your-jwt-token>
\`\`\`

## Response Format
All responses follow this structure:
\`\`\`json
{
  "statusCode": 200,
  "timestamp": "2024-01-01T00:00:00.000Z",
  "path": "/api/v1/resource",
  "message": "Success"
}
\`\`\`

## Error Codes
- **200** - Success
- **201** - Created
- **400** - Bad Request
- **401** - Unauthorized
- **403** - Forbidden
- **404** - Not Found
- **409** - Conflict
- **500** - Internal Server Error

## Rate Limiting
API endpoints are rate-limited. Exceeding limits will result in 429 errors.`,
    )
    .setVersion('1.0')
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        name: 'JWT',
        description: 'Enter JWT token',
        in: 'header',
      },
      'JWT-auth',
    )
    .addTag('Auth', 'Authentication and user management')
    .addTag('Users', 'User profile and preferences')
    .addTag('Workspaces', 'Workspace management')
    .addTag('Workflows', 'Workflow and project phases')
    .addTag('Projects', 'Project management')
    .addTag('Tasks', 'Task CRUD and management')
    .addTag('Tags', 'Task tagging system')
    .addTag('Timers', 'Pomodoro timer and time tracking')
    .addTag('Analytics', 'Productivity analytics and reports')
    .addTag('AI', 'AI-powered features (chat, parsing, suggestions)')
    .addTag('Attachments', 'File uploads and management')
    .addTag('Comments', 'Task comments and discussions')
    .addTag('Notifications', 'User notifications')
    .addTag('Integrations', 'Third-party integrations')
    .addTag('Meetings', 'Meeting assistant and notes')
    .addTag('Gamification', 'Achievements and points')
    .addTag('Search', 'Semantic search')
    .addTag(
      'Public API v1',
      'Stable public API: bearer PAT auth, versioned at /v1',
    )
    .build();

  // The docs describe every internal endpoint, so they stay off in production.
  if (!isProduction) {
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api-docs', app, document, {
      swaggerOptions: {
        persistAuthorization: true,
        displayRequestDuration: true,
        docExpansion: 'none',
        filter: true,
        showRequestHeaders: true,
      },
      customSiteTitle: 'Ordo-Todo API Docs',
    });
  }

  // Global exception filter
  app.useGlobalFilters(new GlobalExceptionFilter(httpAdapter));

  // Global validation pipe
  app.useGlobalPipes(
    new DefaultBodyPipe(),
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  const port = configService.get<number>('PORT', 3101);
  await app.listen(port);

  const apiPrefix = configService.get<string>('API_PREFIX')!;
  console.log(`Application running on: http://localhost:${port}`);
  console.log(`API available at: http://localhost:${port}/${apiPrefix}`);
  if (!isProduction) {
    console.log(`API documentation at: http://localhost:${port}/api-docs`);
  }

  // Graceful shutdown: one shared handler (SIGTERM/SIGINT), idempotent so
  // a second signal while closing is a no-op, and the forced-exit timer is
  // cancelled when close() resolves instead of firing after a clean exit.
  const gracefulShutdownTimeout = 10000; // 10 seconds

  app.enableShutdownHooks();

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`${signal} signal received: closing HTTP server`);
    const forcedExit = setTimeout(() => {
      console.error('Forced shutdown after timeout');
      process.exit(1);
    }, gracefulShutdownTimeout);

    app
      .close()
      .then(() => {
        clearTimeout(forcedExit);
        console.log('HTTP server closed');
        process.exit(0);
      })
      .catch((error) => {
        clearTimeout(forcedExit);
        console.error('Error during shutdown:', error);
        process.exit(1);
      });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
bootstrap();
// Build: 2025-12-16 - rxjs dependency fix
