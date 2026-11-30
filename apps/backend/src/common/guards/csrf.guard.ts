import {
  Injectable,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { CsrfService } from '../../auth/csrf.service';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Enforces the CSRF tokens issued by `CsrfService` (`GET /auth/csrf-token`).
 *
 * The check applies only where CSRF is a real threat: state-changing HTTP
 * requests authenticated by ambient credentials (cookies). Requests that
 * carry an explicit `Authorization` header (Bearer PAT/OAuth/token, used by
 * mobile, extension, MCP and e2e) are not ambient-authenticated, so CSRF
 * does not apply to them. `@Public` routes (which includes all pre-auth
 * `/auth/*` flows such as login/register/refresh/logout/reset) and safe
 * methods are skipped, while authenticated cookie mutations under `/auth/*`
 * (e.g. `POST /auth/change-password`, `POST /auth/security/jwt-secret/rotate`)
 * remain CSRF-protected.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly csrfService: CsrfService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') {
      return true;
    }

    const request = context.switchToHttp().getRequest();

    if (!request || SAFE_METHODS.has(request.method)) {
      return true;
    }

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const authorization: string | undefined =
      request.headers?.authorization ?? request.headers?.Authorization;
    if (typeof authorization === 'string' && authorization.length > 0) {
      return true;
    }

    const token: unknown = request.headers?.['x-csrf-token'];
    if (typeof token !== 'string' || !this.csrfService.validateToken(token)) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'CSRF_TOKEN_INVALID',
        message: 'Missing or invalid CSRF token',
      });
    }

    return true;
  }
}
