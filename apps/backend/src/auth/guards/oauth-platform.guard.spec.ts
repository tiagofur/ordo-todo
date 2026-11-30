import { ExecutionContext } from '@nestjs/common';
import {
  GitHubOAuthPlatformGuard,
  GoogleOAuthPlatformGuard,
} from './oauth-platform.guard';

describe('OAuthPlatformGuard', () => {
  const createContext = (query: Record<string, unknown>) => {
    const cookie = jest.fn();
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({ query }),
        getResponse: () => ({ cookie }),
      }),
    } as unknown as ExecutionContext;
    return { context, cookie };
  };

  const nonceOf = (state: string) => state.slice(state.lastIndexOf('.') + 1);

  it('propagates platform=desktop with a nonce bound to an httpOnly cookie (google)', () => {
    const guard = new GoogleOAuthPlatformGuard();
    const { context, cookie } = createContext({ platform: 'desktop' });
    const opts = guard.getAuthenticateOptions(context) as { state: string };
    expect(opts.state).toMatch(/^desktop\./);
    expect(cookie).toHaveBeenCalledWith(
      'oauth_state_nonce',
      nonceOf(opts.state),
      expect.objectContaining({ httpOnly: true, sameSite: 'lax' }),
    );
  });

  it('propagates platform=desktop with a nonce (github)', () => {
    const guard = new GitHubOAuthPlatformGuard();
    const { context, cookie } = createContext({ platform: 'desktop' });
    const opts = guard.getAuthenticateOptions(context) as { state: string };
    expect(opts.state).toMatch(/^desktop\./);
    expect(cookie).toHaveBeenCalledWith(
      'oauth_state_nonce',
      nonceOf(opts.state),
      expect.objectContaining({ httpOnly: true }),
    );
  });

  it('propagates platform=mobile with a nonce (google)', () => {
    const guard = new GoogleOAuthPlatformGuard();
    const { context } = createContext({ platform: 'mobile' });
    expect(
      (guard.getAuthenticateOptions(context) as { state: string }).state,
    ).toMatch(/^mobile\./);
  });

  it('propagates platform=mobile with a nonce (github)', () => {
    const guard = new GitHubOAuthPlatformGuard();
    const { context } = createContext({ platform: 'mobile' });
    expect(
      (guard.getAuthenticateOptions(context) as { state: string }).state,
    ).toMatch(/^mobile\./);
  });

  it('seeds a nonce even without platform query', () => {
    const google = new GoogleOAuthPlatformGuard();
    const github = new GitHubOAuthPlatformGuard();
    const g = createContext({});
    const gh = createContext({});
    expect(
      (google.getAuthenticateOptions(g.context) as { state: string }).state,
    ).toMatch(/^none\./);
    expect(
      (github.getAuthenticateOptions(gh.context) as { state: string }).state,
    ).toMatch(/^none\./);
    expect(g.cookie).toHaveBeenCalled();
    expect(gh.cookie).toHaveBeenCalled();
  });

  it('carries a validated ?next= as web:<base64url> plus nonce', () => {
    const guard = new GoogleOAuthPlatformGuard();
    const next = '/api/v1/oauth/authorize?client_id=x';
    const { context, cookie } = createContext({ next });
    const opts = guard.getAuthenticateOptions(context) as { state: string };
    expect(opts.state).toMatch(/^web:/);
    const payload = opts.state.slice(4, opts.state.lastIndexOf('.'));
    expect(Buffer.from(payload, 'base64url').toString('utf8')).toBe(next);
    expect(cookie).toHaveBeenCalledWith(
      'oauth_state_nonce',
      nonceOf(opts.state),
      expect.objectContaining({ httpOnly: true }),
    );
  });

  it('drops an unsafe ?next= instead of carrying it', () => {
    const guard = new GitHubOAuthPlatformGuard();
    const evil = createContext({ next: 'https://evil.test/phish' });
    const dash = createContext({ next: '/dashboard' });
    expect(
      (guard.getAuthenticateOptions(evil.context) as { state: string }).state,
    ).toMatch(/^none\./);
    expect(
      (guard.getAuthenticateOptions(dash.context) as { state: string }).state,
    ).toMatch(/^none\./);
  });

  it('prefers platform over next when both are present', () => {
    const guard = new GoogleOAuthPlatformGuard();
    const { context } = createContext({
      platform: 'desktop',
      next: '/api/v1/x',
    });
    expect(
      (guard.getAuthenticateOptions(context) as { state: string }).state,
    ).toMatch(/^desktop\./);
  });

  it('ignores unknown platform values', () => {
    const guard = new GoogleOAuthPlatformGuard();
    const evil = createContext({ platform: 'evil' });
    const array = createContext({ platform: ['desktop'] as unknown });
    expect(
      (guard.getAuthenticateOptions(evil.context) as { state: string }).state,
    ).toMatch(/^none\./);
    expect(
      (guard.getAuthenticateOptions(array.context) as { state: string }).state,
    ).toMatch(/^none\./);
  });

  it('does not reseed the nonce on the callback (code/state present)', () => {
    const guard = new GoogleOAuthPlatformGuard();
    const withCode = createContext({ code: 'abc', state: 'desktop.xyz' });
    const withState = createContext({ state: 'desktop.xyz' });
    expect(guard.getAuthenticateOptions(withCode.context)).toBeUndefined();
    expect(guard.getAuthenticateOptions(withState.context)).toBeUndefined();
    expect(withCode.cookie).not.toHaveBeenCalled();
    expect(withState.cookie).not.toHaveBeenCalled();
  });
});
