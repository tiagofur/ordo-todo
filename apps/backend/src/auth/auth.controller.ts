import {
  Controller,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  Get,
  UseGuards,
  UseFilters,
  Req,
  Res,
  UnauthorizedException,
  Logger,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ConfigService } from '@nestjs/config';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
} from '@nestjs/swagger';
import type { Response, Request, CookieOptions } from 'express';
import { AuthService } from './auth.service';
import { CsrfService } from './csrf.service';
import { apiOriginFromCallback, isSafeApiNextTarget } from './oauth-next.util';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { LogoutDto } from './dto/logout.dto';
import { CheckUsernameDto } from './dto/check-username.dto';
import { Public } from '../common/decorators/public.decorator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { AuthGuard } from '@nestjs/passport';
import {
  GitHubOAuthPlatformGuard,
  GoogleOAuthPlatformGuard,
} from './guards/oauth-platform.guard';
import { OAuthCallbackExceptionFilter } from './filters/oauth-callback-exception.filter';
import { SessionsService } from './sessions.service';
import * as crypto from 'crypto';

const ACCESS_COOKIE_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 1 day
const REFRESH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

@ApiTags('Auth')
@ApiBearerAuth()
@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly authService: AuthService,
    private readonly csrfService: CsrfService,
    private readonly configService: ConfigService,
    private readonly sessionsService: SessionsService,
  ) {}

  /**
   * Registra la sesión del dispositivo al emitir tokens (login/register).
   * Refresh rota la sesión en AuthService; OAuth la crea en su primera
   * rotación. Best-effort: un fallo aquí no rompe el login.
   */
  private async recordSession(
    req: Request | undefined,
    userId: string,
    refreshToken: string,
  ): Promise<void> {
    try {
      const ctx = this.extractRequestContext(req);
      const ua = ctx?.userAgent ?? 'unknown';
      await this.sessionsService.createSession({
        userId,
        refreshToken,
        deviceInfo: {
          deviceName: ua === 'unknown' ? 'Unknown device' : ua.slice(0, 120),
          deviceType: /Mobi|Android|iPhone|iPad/i.test(ua) ? 'mobile' : 'web',
          os: 'unknown',
        },
        ip: ctx?.ip ?? 'unknown',
      });
    } catch (err: any) {
      this.logger.warn(`Session record skipped: ${err?.message}`);
    }
  }

  private extractRequestContext(
    req?: Request,
  ): { ip?: string; userAgent?: string } | undefined {
    if (!req) return undefined;
    const forwardedFor = req.headers?.['x-forwarded-for'];
    const ip =
      (Array.isArray(forwardedFor)
        ? forwardedFor[0]
        : forwardedFor?.split(',')[0]?.trim()) ||
      req.ip ||
      req.socket?.remoteAddress ||
      'unknown';
    const userAgent =
      (typeof req.headers?.['user-agent'] === 'string'
        ? req.headers['user-agent']
        : undefined) || 'unknown';
    return { ip, userAgent };
  }

  /**
   * Public: which registration gate applies right now (ODD 019).
   * The signup form uses it to show/hide the invite-code field.
   */
  @Public()
  @Get('registration-mode')
  @ApiOperation({ summary: 'Get registration mode (invite-only | open)' })
  getRegistrationMode() {
    return {
      mode:
        this.configService.get<string>('REGISTRATION_MODE') ?? 'invite-only',
    };
  }

  /**
   * Register a new user account
   * Creates user, default workspace, and sets JWT tokens as httpOnly cookies
   */
  @Public()
  @Throttle({ default: { limit: 3, ttl: 3600000 } }) // 3 attempts/hour
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Register a new user',
    description:
      'Creates a new user account with default workspace and sets JWT access and refresh tokens as httpOnly cookies',
  })
  @ApiResponse({
    status: 201,
    description: 'User registered successfully',
    schema: {
      example: {
        user: {
          id: 'clx1234567890',
          email: 'user@example.com',
          username: 'johndoe',
          name: 'John Doe',
        },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid input data (validation failed)',
  })
  @ApiResponse({ status: 409, description: 'Email or username already exists' })
  async register(
    @Body() registerDto: RegisterDto,
    @Res({ passthrough: true }) res?: Response,
    @Req() req?: Request,
  ) {
    const reqCtx = this.extractRequestContext(req);
    const { accessToken, refreshToken, user } = reqCtx
      ? await this.authService.register(registerDto, reqCtx)
      : await this.authService.register(registerDto);

    // Limpia cookies huérfanas de despliegues anteriores (host-only en el
    // dominio de la API): si no, hacen sombra a las cookies de dominio.
    this.clearLegacyHostCookies(res);

    // Set httpOnly cookies for security (XSS protection)
    res?.cookie?.(
      'access_token',
      accessToken,
      this.authCookieOptions(ACCESS_COOKIE_MAX_AGE_MS),
    );

    res?.cookie?.(
      'refresh_token',
      refreshToken,
      this.authCookieOptions(REFRESH_COOKIE_MAX_AGE_MS),
    );

    await this.recordSession(req, user.id, refreshToken);

    return { user, accessToken, refreshToken };
  }

  /**
   * Authenticate user and return JWT tokens
   * Validates credentials and returns access + refresh tokens as httpOnly cookies
   */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60000 } }) // 5 attempts/minute
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Login user',
    description:
      'Authenticates user with email/password and sets JWT access and refresh tokens as httpOnly cookies',
  })
  @ApiResponse({
    status: 200,
    description: 'Login successful',
    schema: {
      example: {
        user: {
          id: 'clx1234567890',
          email: 'user@example.com',
          username: 'johndoe',
          name: 'John Doe',
        },
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Invalid input data' })
  @ApiResponse({ status: 401, description: 'Invalid email or password' })
  async login(
    @Body() loginDto: LoginDto,
    @Res({ passthrough: true }) res?: Response,
    @Req() req?: Request,
  ) {
    const reqCtx = this.extractRequestContext(req);
    const { accessToken, refreshToken, user } = reqCtx
      ? await this.authService.login(loginDto, reqCtx)
      : await this.authService.login(loginDto);

    // Limpia cookies huérfanas de despliegues anteriores (host-only en el
    // dominio de la API): si no, hacen sombra a las cookies de dominio.
    this.clearLegacyHostCookies(res);

    // Set httpOnly cookies for security (XSS protection)
    res?.cookie?.(
      'access_token',
      accessToken,
      this.authCookieOptions(ACCESS_COOKIE_MAX_AGE_MS),
    );

    res?.cookie?.(
      'refresh_token',
      refreshToken,
      this.authCookieOptions(REFRESH_COOKIE_MAX_AGE_MS),
    );

    await this.recordSession(req, user.id, refreshToken);

    return { user, accessToken, refreshToken };
  }

  /**
   * Logout user and blacklist JWT token
   *
   * Adds the current access token to the blacklist to prevent reuse.
   * Clears httpOnly cookies.
   */
  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Logout user',
    description:
      'Blacklists the JWT access token, clears httpOnly cookies, and prevents further use.',
  })
  @ApiResponse({ status: 200, description: 'Logout successful' })
  async logout(
    @CurrentUser() user: any,
    @Req() req?: Request,
    @Res({ passthrough: true }) res?: Response,
    @Body() body?: LogoutDto,
  ) {
    let token = req?.headers?.['authorization']?.replace('Bearer ', '');

    if (!token && req?.cookies && req?.cookies['access_token']) {
      token = req.cookies['access_token'];
    }

    const refreshToken = body?.refreshToken || req?.cookies?.['refresh_token'];

    if (token || refreshToken) {
      try {
        await this.authService.logout(token, refreshToken);
      } catch (err: any) {
        this.logger.warn(
          `Logout token blacklist skipped/failed: ${err?.message}`,
        );
      }
    }

    // Always clear httpOnly cookies regardless of token validity
    res?.clearCookie?.('access_token', this.clearAuthCookieOptions());
    res?.clearCookie?.('refresh_token', this.clearAuthCookieOptions());
    // Y la variante host-only que pudiera quedar de despliegues anteriores
    res?.clearCookie?.('access_token', { path: '/' });
    res?.clearCookie?.('refresh_token', { path: '/' });

    return { message: 'Logout successful' };
  }

  /**
   * Refresh JWT access token using refresh token
   * Implements token rotation for security
   * Refresh token is extracted from httpOnly cookie
   */
  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Refresh access token',
    description:
      'Refreshes JWT access token using a valid refresh token from httpOnly cookie. Implements token rotation for security.',
  })
  @ApiResponse({
    status: 200,
    description: 'Token refreshed successfully',
    schema: {
      example: {
        user: {
          id: 'clx1234567890',
          email: 'user@example.com',
          username: 'johndoe',
          name: 'John Doe',
        },
      },
    },
  })
  @ApiResponse({ status: 401, description: 'Invalid or expired refresh token' })
  async refresh(
    @Body() refreshTokenDto?: RefreshTokenDto,
    @Req() req?: Request,
    @Res({ passthrough: true }) res?: Response,
  ) {
    // Refresh candidates, in order: body (mobile/API clients) then the httpOnly
    // cookie. A stale host-only cookie from an earlier deployment can shadow
    // a newer token, so a `cookie ?? body` pick is not enough — try each.
    const candidates = [
      ...new Set(
        [refreshTokenDto?.refreshToken, req?.cookies?.refresh_token].filter(
          (t): t is string => typeof t === 'string' && t.length > 0,
        ),
      ),
    ];

    if (candidates.length === 0) {
      throw new UnauthorizedException('Refresh token not found');
    }

    const outcome: {
      accessToken: string;
      refreshToken: string;
      user: Awaited<ReturnType<AuthService['refresh']>>['user'] | undefined;
    } = { accessToken: '', refreshToken: '', user: undefined };
    let lastError: unknown;
    for (const candidate of candidates) {
      try {
        const result = await this.authService.refresh(candidate);
        outcome.accessToken = result.accessToken;
        outcome.refreshToken = result.refreshToken;
        outcome.user = result.user;
        break;
      } catch (error) {
        // Solo tiene sentido probar el siguiente candidato con un 401 (token
        // inválido); cualquier otro error (p. ej. BD caída) se propaga tal cual.
        if (!(error instanceof UnauthorizedException)) throw error;
        lastError = error;
      }
    }

    if (!outcome.accessToken) {
      if (lastError instanceof UnauthorizedException) throw lastError;
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    const accessToken = outcome.accessToken;
    const newRefreshToken = outcome.refreshToken;
    const user = outcome.user;

    // Limpia cookies huérfanas de despliegues anteriores (host-only en el
    // dominio de la API): si no, hacen sombra a las cookies de dominio.
    this.clearLegacyHostCookies(res);

    // Set httpOnly cookies for new tokens
    res?.cookie?.(
      'access_token',
      accessToken,
      this.authCookieOptions(ACCESS_COOKIE_MAX_AGE_MS),
    );

    res?.cookie?.(
      'refresh_token',
      newRefreshToken,
      this.authCookieOptions(REFRESH_COOKIE_MAX_AGE_MS),
    );

    return { user, accessToken, refreshToken: newRefreshToken };
  }

  /**
   * Check if a username is available for registration
   * Validates username format and uniqueness
   */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 3600000 } }) // 10 checks/hour
  @Post('check-username')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Check username availability',
    description:
      'Checks if a username is available for registration. Validates format and checks for duplicates.',
  })
  @ApiResponse({
    status: 200,
    description: 'Username availability check result',
    schema: {
      example: {
        available: true,
        message: 'Username is available',
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Username not available',
    schema: {
      example: { available: false, message: 'Username is already taken' },
    },
  })
  async checkUsername(@Body() checkUsernameDto: CheckUsernameDto) {
    return this.authService.checkUsernameAvailability(
      checkUsernameDto.username,
    );
  }

  /**
   * Get CSRF token for client-side forms
   *
   * Returns a random CSRF token that must be included in state-changing requests.
   * This prevents cross-site request forgery attacks.
   *
   * @see {@link https://owasp.org/www-community/attacks/csrf | OWASP CSRF Prevention}
   */
  @Public()
  @Get('csrf-token')
  @ApiOperation({
    summary: 'Get CSRF token',
    description:
      'Returns a CSRF token for client-side forms to prevent cross-site request forgery attacks.',
  })
  @ApiResponse({
    status: 200,
    description: 'CSRF token generated',
    schema: {
      example: {
        csrfToken: 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6',
      },
    },
  })
  getCsrfToken() {
    const csrfToken = this.csrfService.generateToken();
    return { csrfToken };
  }

  /**
   * Google OAuth login
   * Redirects to Google OAuth consent screen
   */
  @Public()
  @Get('google')
  @UseGuards(GoogleOAuthPlatformGuard)
  @ApiOperation({
    summary: 'Google OAuth login',
    description: 'Redirects to Google OAuth consent screen',
  })
  async googleAuth() {}

  /**
   * Google OAuth callback
   *
   * SECURITY: Uses httpOnly cookies instead of URL params/fragments for token storage.
   * This prevents XSS attacks from accessing tokens and ensures tokens aren't logged.
   *
   * @see {@link https://owasp.org/www-community/HttpOnly | OWASP HttpOnly}
   */
  @Public()
  @Get('google/callback')
  @UseGuards(AuthGuard('google'))
  @UseFilters(OAuthCallbackExceptionFilter)
  @ApiOperation({
    summary: 'Google OAuth callback',
    description:
      'Handles OAuth callback from Google and sets JWT tokens via httpOnly cookies (secure)',
  })
  async googleAuthCallback(@Req() req, @Res() res: Response) {
    const { accessToken, refreshToken, user } = req.user;

    // Native shells (desktop/mobile) round-trip `platform` through the
    // provider's `state` and expect the ordo:// deep link redirect.
    const state: string | undefined = this.consumeOAuthState(req, res);
    const isNative = state === 'desktop' || state === 'mobile';

    if (isNative) {
      // For desktop, redirect to deep link with tokens
      const params = new URLSearchParams({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
      return res.redirect(`ordo://auth/callback?${params.toString()}`);
    }

    // SECURITY: Set tokens in httpOnly cookies (not accessible via JavaScript)
    res.cookie('access_token', accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax', // 'lax' for OAuth redirects, 'strict' blocks cross-site redirects
      maxAge: 24 * 60 * 60 * 1000, // 1 day
      path: '/',
    });

    res.cookie('refresh_token', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      path: '/',
    });

    // Back to the post-login target when the flow started with ?next=
    // (connector approve via social login), else the dashboard.
    return res.redirect(
      this.socialCallbackTarget(
        state,
        this.configService.get<string>('GOOGLE_CALLBACK_URL') ?? '',
      ),
    );
  }

  /**
   * GitHub OAuth login
   * Redirects to GitHub OAuth consent screen
   */
  @Public()
  @Get('github')
  @UseGuards(GitHubOAuthPlatformGuard)
  @ApiOperation({
    summary: 'GitHub OAuth login',
    description: 'Redirects to GitHub OAuth consent screen',
  })
  async githubAuth() {}

  /**
   * GitHub OAuth callback
   *
   * SECURITY: Uses httpOnly cookies instead of URL params/fragments for token storage.
   * This prevents XSS attacks from accessing tokens and ensures tokens aren't logged.
   *
   * @see {@link https://owasp.org/www-community/HttpOnly | OWASP HttpOnly}
   */
  @Public()
  @Get('github/callback')
  @UseGuards(AuthGuard('github'))
  @UseFilters(OAuthCallbackExceptionFilter)
  @ApiOperation({
    summary: 'GitHub OAuth callback',
    description:
      'Handles OAuth callback from GitHub and sets JWT tokens via httpOnly cookies (secure)',
  })
  async githubAuthCallback(@Req() req, @Res() res: Response) {
    const { accessToken, refreshToken, user } = req.user;

    // Native shells (desktop/mobile) round-trip `platform` through the
    // provider's `state` and expect the ordo:// deep link redirect.
    const state: string | undefined = this.consumeOAuthState(req, res);
    const isNative = state === 'desktop' || state === 'mobile';

    if (isNative) {
      // For desktop, redirect to deep link with tokens
      const params = new URLSearchParams({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
      return res.redirect(`ordo://auth/callback?${params.toString()}`);
    }

    // SECURITY: Set tokens in httpOnly cookies (not accessible via JavaScript)
    res.cookie('access_token', accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax', // 'lax' for OAuth redirects, 'strict' blocks cross-site redirects
      maxAge: 24 * 60 * 60 * 1000, // 1 day
      path: '/',
    });

    res.cookie('refresh_token', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      path: '/',
    });

    // Back to the post-login target when the flow started with ?next=
    // (connector approve via social login), else the dashboard.
    return res.redirect(
      this.socialCallbackTarget(
        state,
        this.configService.get<string>('GITHUB_CALLBACK_URL') ?? '',
      ),
    );
  }

  /**
   * Change user password
   */
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Change password',
    description: 'Updates the password of the currently authenticated user',
  })
  @ApiResponse({
    status: 200,
    description: 'Password changed successfully',
  })
  @ApiResponse({ status: 400, description: 'Invalid current or new password' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async changePassword(
    @CurrentUser() user: any,
    @Body() changePasswordDto: ChangePasswordDto,
  ) {
    return this.authService.changePassword(user.id, changePasswordDto);
  }

  /**
   * Request password reset instructions
   */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 3600000 } }) // 5 attempts/hour
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Request password reset',
    description:
      'Sends password reset instructions to the provided email if the account exists',
  })
  @ApiResponse({
    status: 200,
    description:
      'Reset request processed (generic message to prevent enumeration)',
  })
  async forgotPassword(@Body('email') email: string) {
    this.logger.log(`Password reset requested for email: ${email}`);
    return this.authService.forgotPassword(email);
  }

  /**
   * Reset password with reset token
   */
  @Public()
  @Throttle({ default: { limit: 5, ttl: 900000 } }) // 5 attempts per 15 min
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reset password',
    description: 'Resets user password using a valid signed reset token',
  })
  @ApiResponse({
    status: 200,
    description: 'Password reset successfully',
  })
  @ApiResponse({ status: 400, description: 'Invalid or expired token' })
  async resetPassword(@Body() resetPasswordDto: ResetPasswordDto) {
    return this.authService.resetPassword(resetPasswordDto);
  }

  /**
   * Where a social callback lands. Decodes the `web:<base64url(next)>`
   * state (set by the platform guard from a validated `?next=`), revalidates
   * it against the allowlist and rebuilds it on OUR API origin — the state
   * is attacker-forgeable (no store verification), so anything unexpected
   * falls back to the dashboard. Never redirects a raw state value.
   */
  /**
   * Verifica el nonce del state OAuth contra la cookie httpOnly sembrada
   * al iniciar el flujo (double-submit) y devuelve el payload sin nonce
   * ('desktop' | 'mobile' | 'web:<b64>' | undefined). Sin match: 401 —
   * cierra el login CSRF (code+state del atacante sin cookie de la víctima).
   */
  private consumeOAuthState(req: any, res: Response): string | undefined {
    const raw = req.query?.state;
    const cookieNonce = req.cookies?.['oauth_state_nonce'];
    res.clearCookie('oauth_state_nonce', { path: '/' });

    if (typeof raw !== 'string') {
      throw new UnauthorizedException('Invalid OAuth state');
    }
    const idx = raw.lastIndexOf('.');
    const payload = idx >= 0 ? raw.slice(0, idx) : undefined;
    const nonce = idx >= 0 ? raw.slice(idx + 1) : undefined;

    if (
      !nonce ||
      typeof cookieNonce !== 'string' ||
      nonce.length !== cookieNonce.length ||
      !crypto.timingSafeEqual(Buffer.from(nonce), Buffer.from(cookieNonce))
    ) {
      throw new UnauthorizedException('Invalid OAuth state');
    }

    return payload === 'none' ? undefined : payload;
  }

  private socialCallbackTarget(state: unknown, callbackUrl: string): string {
    const dashboard = `${process.env.FRONTEND_URL || 'http://localhost:3100'}/dashboard`;
    if (typeof state !== 'string' || !state.startsWith('web:')) {
      return dashboard;
    }
    let next: string;
    try {
      next = Buffer.from(state.slice(4), 'base64url').toString('utf8');
    } catch {
      return dashboard;
    }
    if (!isSafeApiNextTarget(next)) {
      return dashboard;
    }
    const origin = apiOriginFromCallback(callbackUrl);
    if (!origin) {
      return dashboard;
    }
    return `${origin}${next}`;
  }

  /**
   * Opciones de las cookies de sesión. `COOKIE_DOMAIN` (p. ej. `ordotodo.app`)
   * hace que la web servida en el dominio raíz pueda leer las cookies que emite
   * la API desde un subdominio (api.ordotodo.app); sin él, la cookie queda
   * ligada solo al host de la API (válido en local, donde ambos son localhost).
   *
   * `sameSite: 'lax'` (OWASP para cookies de sesión): las cookies viajan en la
   * navegación normal con clic —p. ej. landing → app en pestaña nueva—, así el
   * middleware de la app ve la sesión y redirige al dashboard. Con 'strict' no
   * se enviaban en ninguna navegación cross-site y el login se mostraba aunque
   * hubiera sesión. Lo mismo vale para el flujo OAuth de conectores (ChatGPT,
   * Claude…): llega al API con un GET top-level cross-site y el authorize
   * necesita ver la sesión. `lax` sigue bloqueando CSRF en POST/fetch
   * cross-site. Mismo criterio que el callback de Google/GitHub más arriba.
   */
  private authCookieOptions(maxAge: number): CookieOptions {
    const domain = this.configService.get<string>('COOKIE_DOMAIN');
    return {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge,
      path: '/',
      ...(domain ? { domain } : {}),
    };
  }

  /**
   * Borra la variante host-only de las cookies de sesión (las emitidas antes
   * de COOKIE_DOMAIN, que solo valían para el host de la API y pueden hacer
   * sombra a las de dominio).
   */
  private clearLegacyHostCookies(res?: Response): void {
    res?.clearCookie?.('access_token', { path: '/' });
    res?.clearCookie?.('refresh_token', { path: '/' });
  }

  private clearAuthCookieOptions(): CookieOptions {
    const domain = this.configService.get<string>('COOKIE_DOMAIN');
    return { path: '/', ...(domain ? { domain } : {}) };
  }
}
