import { ExecutionContext, Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import * as crypto from 'crypto';
import { isSafeApiNextTarget } from '../oauth-next.util';

/**
 * Base para los guards de OAuth que propagan la plataforma destino en el
 * parámetro `state` del authorize request. passport-oauth2 envía ese `state`
 * al proveedor y el proveedor lo devuelve en el callback, donde el controller
 * decide el redirect (`ordo://auth/callback` para desktop/mobile, dashboard
 * web para web). Sin esto, `?platform=desktop` se pierde en el round-trip y
 * el redirect deep link es inalcanzable.
 *
 * El `state` también transporta el `next` post-login (`?next=/api/...`,
 * validado con la allowlist): formato `web:<base64url(next)>` — el
 * callback lo decodifica, revalida y redirige ahí en vez de a /dashboard.
 * Así el flujo de un conector (authorize → login social → authorize)
 * se completa sin reintento manual.
 *
 * Login CSRF: el state lleva además un nonce aleatorio atado a una cookie
 * httpOnly de corta vida (`oauth_state_nonce`, double-submit). El callback
 * lo verifica contra la cookie (AuthController.consumeOAuthState): un
 * code+state fabricados por un atacante no tienen la cookie de la víctima
 * y se rechazan. Que un atacante fabrique un `state` ajeno tampoco abre
 * open-redirect: el callback solo redirige a paths `/api/...` sobre nuestro
 * propio origen.
 */
const KNOWN_PLATFORMS = new Set(['desktop', 'mobile', 'web']);

function platformAuthenticateOptions(context: ExecutionContext) {
  const request = context.switchToHttp().getRequest();
  // En el callback (code/state ya presentes) no regenerar el nonce.
  if (request?.query?.code || request?.query?.state) {
    return undefined;
  }

  const response = context.switchToHttp().getResponse();
  const nonce = crypto.randomUUID();
  response?.cookie?.('oauth_state_nonce', nonce, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 10 * 60 * 1000,
    path: '/',
  });

  const platform = request?.query?.platform;
  // Allowlist: unknown values are ignored so arbitrary input never
  // round-trips through the provider's `state`.
  if (typeof platform === 'string' && KNOWN_PLATFORMS.has(platform)) {
    return { state: `${platform}.${nonce}` };
  }
  const next = request?.query?.next;
  if (isSafeApiNextTarget(next)) {
    const encoded = Buffer.from(next, 'utf8').toString('base64url');
    return { state: `web:${encoded}.${nonce}` };
  }
  return { state: `none.${nonce}` };
}

@Injectable()
export class GoogleOAuthPlatformGuard extends AuthGuard('google') {
  getAuthenticateOptions(context: ExecutionContext) {
    return platformAuthenticateOptions(context);
  }
}

@Injectable()
export class GitHubOAuthPlatformGuard extends AuthGuard('github') {
  getAuthenticateOptions(context: ExecutionContext) {
    return platformAuthenticateOptions(context);
  }
}
