import { resolveOAuthPublicUrl } from './oauth-issuer.util';

const makeReq = (host?: string, protocol = 'https') =>
  ({
    get: (name: string) => (name === 'host' ? host : undefined),
    protocol,
  }) as unknown as Parameters<typeof resolveOAuthPublicUrl>[0];

describe('resolveOAuthPublicUrl (#394)', () => {
  const makeConfig = (values: Record<string, string | undefined>) => ({
    get: jest.fn((key: string) => values[key]),
  });

  it('usa OAUTH_PUBLIC_URL anclado, ignorando el Host del request y API_URL', () => {
    const env = makeConfig({
      OAUTH_PUBLIC_URL: 'https://auth.ordotodo.app',
      API_URL: 'https://api.ordotodo.app',
    });

    expect(resolveOAuthPublicUrl(makeReq('evil.host.example'), env)).toBe(
      'https://auth.ordotodo.app',
    );
  });

  it('cae a API_URL si OAUTH_PUBLIC_URL no está configurada, quitando /api/v1 y barra final', () => {
    const env = makeConfig({
      API_URL: 'https://api.ordotodo.app/api/v1/',
    });

    expect(resolveOAuthPublicUrl(makeReq('evil.host.example'), env)).toBe(
      'https://api.ordotodo.app',
    );
  });

  it('normaliza la barra final de OAUTH_PUBLIC_URL', () => {
    const env = makeConfig({
      OAUTH_PUBLIC_URL: 'https://api.ordotodo.app/',
    });

    expect(resolveOAuthPublicUrl(makeReq('api.ordotodo.app'), env)).toBe(
      'https://api.ordotodo.app',
    );
  });

  it('sin env configurada cae al origen del request (dev local)', () => {
    const env = makeConfig({});

    expect(resolveOAuthPublicUrl(makeReq('localhost:3101', 'http'), env)).toBe(
      'http://localhost:3101',
    );
  });

  it('si OAUTH_PUBLIC_URL tiene solo espacios, cae a API_URL válida', () => {
    const env = makeConfig({
      OAUTH_PUBLIC_URL: '   ',
      API_URL: 'https://api.ordotodo.app',
    });

    expect(resolveOAuthPublicUrl(makeReq('evil.host.example'), env)).toBe(
      'https://api.ordotodo.app',
    );
  });

  it('env vacía o solo espacios también cae al request', () => {
    const env = makeConfig({ OAUTH_PUBLIC_URL: '   ', API_URL: '  ' });

    expect(resolveOAuthPublicUrl(makeReq('localhost:3101'), env)).toBe(
      'https://localhost:3101',
    );
  });
});
