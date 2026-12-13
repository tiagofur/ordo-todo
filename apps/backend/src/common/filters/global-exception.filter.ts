import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { DomainError } from '@ordo-todo/core';

const DOMAIN_RULES: Array<[RegExp, HttpStatus]> = [
  [/not found|não encontrad|no encontrad/i, HttpStatus.NOT_FOUND],
  [
    /^unauthorized$|not a member|forbidden|permission|not allowed|do not own|access denied/i,
    HttpStatus.FORBIDDEN,
  ],
  [/already exists|duplicate/i, HttpStatus.CONFLICT],
  [
    /is required|are required|^no active|must |cannot |can't |invalid|is not |already|between|exceed|negative|empty|não pode|too (long|short|many)/i,
    HttpStatus.BAD_REQUEST,
  ],
];

/**
 * Status HTTP para un error de dominio, o null si no lo es. Solo se aplica a
 * `Error` "plano" y a subclases DomainError: los errores de programación
 * (TypeError, RangeError…) siguen siendo 500 aunque su mensaje contenga
 * palabras como "Cannot".
 */
function domainStatus(exception: Error): HttpStatus | null {
  const isDomain = exception instanceof DomainError;
  if (exception.constructor !== Error && !isDomain) return null;
  if (isDomain && exception.code === 'INVALID_CREDENTIALS') {
    return HttpStatus.UNAUTHORIZED;
  }
  for (const [re, status] of DOMAIN_RULES) {
    if (re.test(exception.message)) return status;
  }
  return null;
}

/** Texto estándar para un status (p. ej. 400 → "Bad Request"). */
function statusText(status: number): string {
  const key = HttpStatus[status];
  if (!key) return 'Error';
  return key
    .split('_')
    .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
    .join(' ');
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();
    const res = ctx.getResponse();

    // A guard or interceptor may have already answered (e.g. the OAuth
    // authorize redirect to login): replying again throws
    // ERR_HTTP_HEADERS_SENT and masks the real response with a 500.
    // Still log it — post-commit errors are rare and the log is the
    // only trace left.
    if (res?.headersSent) {
      this.logger.warn(
        `Exception after response committed: ${exception instanceof Error ? exception.message : exception}`,
        exception instanceof Error ? exception.stack : undefined,
      );
      return;
    }

    let httpStatus = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let error = 'Internal Server Error';
    let code: string | undefined;
    let extra: Record<string, unknown> | undefined;

    // Handle HttpException
    if (exception instanceof HttpException) {
      httpStatus = exception.getStatus();
      error = statusText(httpStatus);
      const response = exception.getResponse();
      if (typeof response === 'string') {
        message = response;
      } else if (typeof response === 'object' && response !== null) {
        const responseObj = response as Record<string, unknown>;
        message = (responseObj.message as string) || message;
        // Sin `error` explícito, usar el texto del status (antes un 400 con
        // cuerpo objeto salía etiquetado "Internal Server Error").
        error = (responseObj.error as string) || statusText(httpStatus);
        // Preserve machine-readable codes (ODD 019 INVITE_*, etc.) so the
        // frontend can map them to precise messages.
        if (typeof responseObj.code === 'string') {
          code = responseObj.code;
        }
        // Preserve any other machine-readable fields the exception carries
        // (ODD 012 PLAN_LIMIT_REACHED: plan, resource, limit, upgradeUrl) —
        // without this they never reach the client.
        const handled = new Set([
          'statusCode',
          'message',
          'error',
          'code',
          'timestamp',
          'path',
        ]);
        for (const [key, value] of Object.entries(responseObj)) {
          if (!handled.has(key) && value !== undefined) {
            (extra ??= {})[key] = value;
          }
        }
      }
    }
    // Handle Prisma Exceptions
    else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      switch (exception.code) {
        case 'P2002':
          httpStatus = HttpStatus.CONFLICT;
          message = 'Duplicate entry';
          error = 'Conflict';
          break;
        case 'P2025':
          httpStatus = HttpStatus.NOT_FOUND;
          message = 'Record not found';
          error = 'Not Found';
          break;
        case 'P2003':
          httpStatus = HttpStatus.BAD_REQUEST;
          message = 'Foreign key constraint failed';
          error = 'Bad Request';
          break;
        case 'P2014':
          httpStatus = HttpStatus.BAD_REQUEST;
          message = 'Invalid relation';
          error = 'Bad Request';
          break;
        case 'P2023':
          httpStatus = HttpStatus.BAD_REQUEST;
          message = 'Invalid identifier format';
          error = 'Bad Request';
          break;
        default:
          // Nunca exponer el mensaje de Prisma: incluye rutas del servidor
          // y la consulta. El detalle queda en el log.
          httpStatus = HttpStatus.BAD_REQUEST;
          message = 'Invalid request';
          error = 'Bad Request';
      }
    }
    // Argumentos con tipo inválido que llegan a Prisma (p. ej. un id numérico
    // en el body o un enum desconocido): es un error del cliente, no un 500.
    else if (exception instanceof Prisma.PrismaClientValidationError) {
      httpStatus = HttpStatus.BAD_REQUEST;
      message = 'Invalid request data';
      error = 'Bad Request';
    }
    // Errores de dominio de @ordo-todo/core (lanzados como Error/DomainError
    // con mensajes como "Task not found"): mapearlos a 4xx en vez de 500.
    else if (exception instanceof Error && domainStatus(exception) !== null) {
      httpStatus = domainStatus(exception)!;
      message = exception.message;
      error = statusText(httpStatus);
    }
    // Handle Generic Errors
    else if (exception instanceof Error) {
      message = exception.message;
      // Don't expose internal error details in production for generic errors,
      // but for now we keep it for debugging or check NODE_ENV
      if (process.env.NODE_ENV === 'production') {
        message = 'Internal server error';
      }
    }

    const responseBody = {
      statusCode: httpStatus,
      timestamp: new Date().toISOString(),
      path: httpAdapter.getRequestUrl(ctx.getRequest()),
      message,
      error,
      ...(code ? { code } : {}),
      ...(extra ?? {}),
    };

    // Log the error
    if (Number(httpStatus) >= 500) {
      this.logger.error(
        `Status: ${httpStatus} Error: ${JSON.stringify(responseBody)}`,
        exception instanceof Error ? exception.stack : '',
      );
    } else {
      this.logger.warn(
        `Status: ${httpStatus} Error: ${JSON.stringify(responseBody)}`,
      );
      // Log stack trace for debugging in development even for non-500 errors
      if (process.env.NODE_ENV !== 'production' && exception instanceof Error) {
        this.logger.debug(exception.stack);
      }
    }

    httpAdapter.reply(ctx.getResponse(), responseBody, httpStatus);
  }
}
