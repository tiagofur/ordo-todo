import type { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

/**
 * Issuer/base público del authorization server y del protected resource
 * (RFC 8414 / OAuth protected-resource metadata).
 *
 * `#394`: en producción el issuer NO se deduce del header `Host` — un proxy
 * o un Host manipulado cambiaban la metadata servida. Prioridad:
 * 1. `OAUTH_PUBLIC_URL` (override explícito)
 * 2. `API_URL` (ya inyectada en producción como `https://api.ordotodo.app`;
 *    se limpia un eventual sufijo `/api/v1` y barras finales)
 * 3. Fallback al origen del request (dev local sin env).
 */
export function resolveOAuthPublicUrl(
  req: Request,
  config?: Pick<ConfigService, 'get'>,
): string {
  const raw =
    config?.get<string>('OAUTH_PUBLIC_URL') || config?.get<string>('API_URL');
  if (raw && raw.trim()) {
    return raw
      .trim()
      .replace(/\/+$/, '')
      .replace(/\/api\/v1$/i, '');
  }
  const proto = req.protocol ?? 'https';
  const host = req.get?.('host') ?? '';
  return `${proto}://${host}`;
}
