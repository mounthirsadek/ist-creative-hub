import { Body, Controller, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Request, Response } from 'express';
import { AuthUser } from '../common/auth-user';
import { AllowExtension, CurrentUser, Public, ReqMeta, RequestMeta } from '../common/decorators';
import { AppError } from '../common/http';
import { loadEnv } from '../config/env';
import { ChangePasswordDto, DisableTwoFactorDto, ExtensionTokenDto, LoginDto, TotpCodeDto, TwoFactorVerifyDto } from './auth.dto';
import { AuthService, SessionTokens } from './auth.service';
import { OidcService } from './oidc.service';

const REFRESH_COOKIE = 'ich_rt';
const OIDC_COOKIE = 'ich_oidc';
const authLimit = () => ({ default: { limit: loadEnv().AUTH_RATE_LIMIT_PER_MINUTE, ttl: 60_000 } });

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  private readonly env = loadEnv();
  constructor(private readonly auth: AuthService, private readonly oidc: OidcService) {}

  private cookieOptions(expires?: Date) {
    return { httpOnly: true, secure: this.env.COOKIE_SECURE, sameSite: 'strict' as const, path: '/api/v1/auth', domain: this.env.COOKIE_DOMAIN, expires };
  }

  /** The refresh token only ever travels in an httpOnly, SameSite=Strict cookie scoped to /api/v1/auth. */
  private respond(res: Response, tokens: SessionTokens) {
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, this.cookieOptions(tokens.refreshTokenExpiresAt));
    return { accessToken: tokens.accessToken, expiresIn: tokens.accessTokenExpiresIn };
  }

  /** CSRF defence for cookie-authenticated endpoints: custom header (not sendable cross-site without CORS preflight) + Origin check. */
  private assertCsrf(req: Request) {
    const origin = req.headers.origin;
    const allowed = this.env.WEB_ORIGIN.split(',').map((o) => o.trim());
    if (req.headers['x-requested-with'] !== 'ich-web' || (origin && !allowed.includes(origin))) {
      throw new AppError(403, 'CSRF_CHECK_FAILED', 'Request origin could not be verified');
    }
  }

  @Public() @Post('login') @HttpCode(200) @Throttle(authLimit())
  @ApiOperation({ summary: 'Sign in with work e-mail and password' })
  async login(@Body() dto: LoginDto, @ReqMeta() meta: RequestMeta, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.login(dto.email, dto.password, meta);
    if ('twoFactorRequired' in result) return result;
    return this.respond(res, result);
  }

  @Public() @Post('2fa/verify') @HttpCode(200) @Throttle(authLimit())
  @ApiOperation({ summary: 'Complete sign-in with a TOTP or recovery code' })
  async verify(@Body() dto: TwoFactorVerifyDto, @ReqMeta() meta: RequestMeta, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.verifyTwoFactor(dto.challengeToken, dto.code, meta));
  }

  @Public() @Post('refresh') @HttpCode(200) @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @ApiOperation({ summary: 'Rotate the refresh token and obtain a new access token' })
  async refresh(@Req() req: Request, @ReqMeta() meta: RequestMeta, @Res({ passthrough: true }) res: Response) {
    this.assertCsrf(req);
    try {
      return this.respond(res, await this.auth.refresh(req.cookies?.[REFRESH_COOKIE], meta));
    } catch (err) {
      res.clearCookie(REFRESH_COOKIE, this.cookieOptions());
      throw err;
    }
  }

  @Public() @Post('logout') @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.assertCsrf(req);
    await this.auth.logout(req.cookies?.[REFRESH_COOKIE]);
    res.clearCookie(REFRESH_COOKIE, this.cookieOptions());
  }

  // ── Browser extension ──
  // The extension has no access to the web app's cookie. It gets its own session, returned in the body because it is stored in
  // the extension's private storage, and limited to the routes marked @AllowExtension().

  private extensionTokens(t: SessionTokens) {
    return { accessToken: t.accessToken, expiresIn: t.accessTokenExpiresIn, refreshToken: t.refreshToken };
  }

  @Public() @Post('extension/login') @HttpCode(200) @Throttle(authLimit())
  @ApiOperation({ summary: 'Browser extension: sign in with work e-mail and password (limited session)' })
  async extensionLogin(@Body() dto: LoginDto, @ReqMeta() meta: RequestMeta) {
    const result = await this.auth.login(dto.email, dto.password, meta, 'extension');
    return 'twoFactorRequired' in result ? result : this.extensionTokens(result);
  }

  @Public() @Post('extension/2fa') @HttpCode(200) @Throttle(authLimit())
  async extensionVerify(@Body() dto: TwoFactorVerifyDto, @ReqMeta() meta: RequestMeta) {
    return this.extensionTokens(await this.auth.verifyTwoFactor(dto.challengeToken, dto.code, meta, 'extension'));
  }

  @Public() @Post('extension/refresh') @HttpCode(200) @Throttle({ default: { limit: 60, ttl: 60_000 } })
  async extensionRefresh(@Body() dto: ExtensionTokenDto, @ReqMeta() meta: RequestMeta) {
    return this.extensionTokens(await this.auth.refresh(dto.refreshToken, meta, 'extension'));
  }

  @Public() @Post('extension/logout') @HttpCode(204)
  async extensionLogout(@Body() dto: ExtensionTokenDto) {
    await this.auth.logout(dto.refreshToken);
  }

  @ApiBearerAuth() @Get('me') @AllowExtension()
  @ApiOperation({ summary: 'Current employee profile, roles, scope and effective permissions' })
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user);
  }

  @ApiBearerAuth() @Post('password/change') @HttpCode(200)
  async changePassword(@CurrentUser() user: AuthUser, @Body() dto: ChangePasswordDto, @ReqMeta() meta: RequestMeta, @Res({ passthrough: true }) res: Response) {
    return this.respond(res, await this.auth.changePassword(user, dto.currentPassword, dto.newPassword, meta));
  }

  @ApiBearerAuth() @Post('2fa/setup') @HttpCode(200)
  setup(@CurrentUser() user: AuthUser) {
    return this.auth.setupTwoFactor(user);
  }

  @ApiBearerAuth() @Post('2fa/enable') @HttpCode(200)
  enable(@CurrentUser() user: AuthUser, @Body() dto: TotpCodeDto, @ReqMeta() meta: RequestMeta) {
    return this.auth.enableTwoFactor(user, dto.code, meta);
  }

  @ApiBearerAuth() @Post('2fa/disable') @HttpCode(204)
  disable(@CurrentUser() user: AuthUser, @Body() dto: DisableTwoFactorDto, @ReqMeta() meta: RequestMeta) {
    return this.auth.disableTwoFactor(user, dto.password, dto.code, meta);
  }

  @Public() @Get('oidc/config')
  @ApiOperation({ summary: 'Whether corporate SSO is available' })
  oidcConfig() {
    return { enabled: this.oidc.enabled, providerName: this.env.OIDC_PROVIDER_NAME };
  }

  @Public() @Get('oidc/start') @Throttle(authLimit())
  async oidcStart(@Res() res: Response) {
    const { url, stateCookie } = await this.oidc.start();
    res.cookie(OIDC_COOKIE, stateCookie, { httpOnly: true, secure: this.env.COOKIE_SECURE, sameSite: 'lax', path: '/api/v1/auth/oidc', maxAge: 600_000 });
    res.redirect(url);
  }

  @Public() @Get('oidc/callback') @Throttle(authLimit())
  async oidcCallback(@Query('code') code: string, @Query('state') state: string, @Req() req: Request, @ReqMeta() meta: RequestMeta, @Res() res: Response) {
    const web = this.env.WEB_ORIGIN.split(',')[0].trim();
    res.clearCookie(OIDC_COOKIE, { path: '/api/v1/auth/oidc' });
    try {
      if (!code || !state) throw new AppError(400, 'OIDC_BAD_CALLBACK', 'Missing authorization code');
      const user = await this.oidc.callback(code, state, req.cookies?.[OIDC_COOKIE]);
      const tokens = await this.auth.loginWithOidc(user, meta);
      res.cookie(REFRESH_COOKIE, tokens.refreshToken, this.cookieOptions(tokens.refreshTokenExpiresAt));
      res.redirect(`${web}/auth/callback`);
    } catch (err) {
      const code = (err as any)?.code ?? 'OIDC_FAILED';
      res.redirect(`${web}/login?error=${encodeURIComponent(code)}`);
    }
  }
}
