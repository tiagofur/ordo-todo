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
 * Base URL of the Ordo backend API.
 * Uses `NEXT_PUBLIC_API_URL` when configured; otherwise derives `https://api.<host>`
 * from `APP_URL` (e.g. `https://ordotodo.app` -> `https://api.ordotodo.app`).
 */
function deriveApiUrl(): string {
  const configured = (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/$/, '');
  if (configured) return configured;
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
