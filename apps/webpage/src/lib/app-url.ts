/**
 * Base URL of the Ordo web app for marketing CTAs (login/register).
 *
 * Production: `NEXT_PUBLIC_APP_URL=https://ordotodo.app` (build arg in
 * apps/webpage/Dockerfile, set by .github/workflows/deploy-marketing.yml).
 * The app's middleware redirects `/login` and `/register` to the visitor's
 * locale. When the variable is missing (local dev without .env) the CTAs fall
 * back to the internal `/contact` page instead of linking to a foreign site.
 */
export const APP_URL = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/$/, '');

/**
 * Base URL of the Ordo backend API, WITHOUT the /api/v1 suffix.
 *
 * `NEXT_PUBLIC_API_URL` is deployed WITH the suffix (deploy-marketing.yml:
 * `https://api.ordotodo.app/api/v1` — apps/webpage/src/lib/api.ts consumes it
 * that way), so the suffix is stripped here; callers of API_URL append
 * `/api/v1/...` explicitly (see auth-context).
 */
function deriveApiUrl(): string {
  const configured = (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/$/, '');
  if (configured) return configured.replace(/\/api\/v1$/, '');
  if (!APP_URL) return '';
  try {
    const parsed = new URL(APP_URL);
    if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
      return `${parsed.protocol}//${parsed.hostname}:3101`;
    }
    const bareHost = parsed.hostname.replace(/^www\./, '');
    const apiHost = bareHost.startsWith('api.') ? bareHost : `api.${bareHost}`;
    return `${parsed.protocol}//${apiHost}`;
  } catch {
    return '';
  }
}

export const API_URL = deriveApiUrl();

export function appLink(path: '/login' | '/register'): string {
  if (APP_URL) return `${APP_URL}${path}`;
  return '/contact';
}
