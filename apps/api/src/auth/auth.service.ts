import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { User } from '@prisma/client';
import * as argon2 from 'argon2';
import { authenticator } from 'otplib';
import * as QRCode from 'qrcode';
import { randomUUID } from 'crypto';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { CryptoService } from '../common/crypto.service';
import { RequestMeta } from '../common/decorators';
import { PrincipalService } from '../common/guards';
import { AppError } from '../common/http';
import { PrismaService } from '../common/prisma.service';
import { loadEnv } from '../config/env';

/** Where a session lives. Extension sessions reach only the routes marked @AllowExtension(). */
export type SessionClient = 'web' | 'extension';

export interface SessionTokens {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
}

const ARGON: argon2.Options = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };

@Injectable()
export class AuthService {
  private readonly env = loadEnv();
  /** Dummy hash so that unknown e-mails cost the same time as wrong passwords (no user enumeration by timing). */
  private readonly dummyHash = argon2.hash('timing-equalisation-only', ARGON);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly principals: PrincipalService,
  ) {
    authenticator.options = { window: 1 };
  }

  hashPassword(password: string) {
    return argon2.hash(password, ARGON);
  }

  async login(email: string, password: string, meta: RequestMeta, client: SessionClient = 'web'): Promise<{ twoFactorRequired: true; challengeToken: string } | SessionTokens> {
    const user = await this.prisma.user.findFirst({ where: { email: email.toLowerCase().trim(), deletedAt: null } });
    const fail = async (reason: string) => {
      if (user) await this.audit.log({ action: 'auth.login_failed', organizationId: user.organizationId, companyId: user.companyId, actorEmail: user.email, targetType: 'User', targetId: user.id, result: 'FAILURE', changes: { reason }, meta });
      return new UnauthorizedException('Invalid email or password');
    };
    if (!user || !user.passwordHash) {
      await argon2.verify(await this.dummyHash, password).catch(() => false);
      throw await fail('unknown_user');
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new AppError(423, 'ACCOUNT_LOCKED', 'Account is temporarily locked after repeated failed sign-in attempts. Try again later.');
    }
    const valid = await argon2.verify(user.passwordHash, password).catch(() => false);
    if (!valid) {
      const failed = user.failedLoginCount + 1;
      const lock = failed >= this.env.MAX_FAILED_LOGINS;
      await this.prisma.user.update({
        where: { id: user.id },
        data: { failedLoginCount: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + this.env.LOCKOUT_MINUTES * 60_000) : null },
      });
      if (lock) await this.audit.log({ action: 'security.account_locked', organizationId: user.organizationId, companyId: user.companyId, targetType: 'User', targetId: user.id, result: 'DENIED', meta });
      throw await fail('bad_password');
    }
    this.assertActive(user);
    if (user.twoFactorEnabled) {
      const challengeToken = await this.jwt.signAsync({ sub: user.id, typ: '2fa', client }, { expiresIn: 300 });
      return { twoFactorRequired: true, challengeToken };
    }
    return this.startSession(user, meta, 'password', client);
  }

  async verifyTwoFactor(challengeToken: string, code: string, meta: RequestMeta, client: SessionClient = 'web'): Promise<SessionTokens> {
    let payload: { sub: string; typ: string; client?: string };
    try {
      payload = await this.jwt.verifyAsync(challengeToken);
    } catch {
      throw new UnauthorizedException('Two-factor challenge expired. Sign in again.');
    }
    if (payload.typ !== '2fa' || (payload.client ?? 'web') !== client) throw new UnauthorizedException('Invalid challenge');
    const user = await this.prisma.user.findFirst({ where: { id: payload.sub, deletedAt: null } });
    if (!user || !user.twoFactorEnabled || !user.twoFactorSecretEnc) throw new UnauthorizedException('Invalid challenge');
    this.assertActive(user);
    if (user.lockedUntil && user.lockedUntil > new Date()) throw new AppError(423, 'ACCOUNT_LOCKED', 'Account is temporarily locked.');

    let ok = /^\d{6}$/.test(code) && authenticator.check(code, this.crypto.decrypt(user.twoFactorSecretEnc));
    if (!ok) {
      const hash = this.crypto.sha256(code.trim().toLowerCase());
      if (user.recoveryCodeHashes.includes(hash)) {
        ok = true;
        await this.prisma.user.update({ where: { id: user.id }, data: { recoveryCodeHashes: user.recoveryCodeHashes.filter((h) => h !== hash) } });
        await this.audit.log({ action: 'auth.recovery_code_used', organizationId: user.organizationId, companyId: user.companyId, targetType: 'User', targetId: user.id, meta });
      }
    }
    if (!ok) {
      const failed = user.failedLoginCount + 1;
      const lock = failed >= this.env.MAX_FAILED_LOGINS;
      await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: lock ? 0 : failed, lockedUntil: lock ? new Date(Date.now() + this.env.LOCKOUT_MINUTES * 60_000) : null } });
      await this.audit.log({ action: 'auth.2fa_failed', organizationId: user.organizationId, companyId: user.companyId, targetType: 'User', targetId: user.id, result: 'FAILURE', meta });
      throw new UnauthorizedException('Invalid verification code');
    }
    return this.startSession(user, meta, 'password+totp', client);
  }

  /** Issues a session for an identity already verified by the OIDC provider. */
  async loginWithOidc(user: User, meta: RequestMeta) {
    this.assertActive(user);
    return this.startSession(user, meta, 'oidc');
  }

  private assertActive(user: User) {
    if (user.status !== 'ACTIVE') throw new ForbiddenException(user.status === 'SUSPENDED' ? 'Account is suspended. Contact your administrator.' : 'Account is not active.');
  }

  private async startSession(user: User, meta: RequestMeta, method: string, client: SessionClient = 'web'): Promise<SessionTokens> {
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await this.audit.log({ action: 'auth.login', organizationId: user.organizationId, companyId: user.companyId, actorEmail: user.email, targetType: 'User', targetId: user.id, changes: { method, client }, meta });
    return this.issueTokens(user, randomUUID(), meta, client);
  }

  private async issueTokens(user: Pick<User, 'id' | 'tokenVersion'>, familyId: string, meta: RequestMeta, client: SessionClient = 'web'): Promise<SessionTokens & { refreshId: string }> {
    const accessToken = await this.jwt.signAsync({ sub: user.id, tv: user.tokenVersion, typ: 'access', client }, { expiresIn: this.env.JWT_ACCESS_TTL_SECONDS });
    const refreshToken = this.crypto.randomToken(48);
    const refreshTokenExpiresAt = new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
    const row = await this.prisma.refreshToken.create({
      data: { userId: user.id, familyId, client, tokenHash: this.crypto.sha256(refreshToken), expiresAt: refreshTokenExpiresAt, ip: meta.ip, userAgent: meta.userAgent?.slice(0, 300) },
    });
    return { accessToken, accessTokenExpiresIn: this.env.JWT_ACCESS_TTL_SECONDS, refreshToken, refreshTokenExpiresAt, refreshId: row.id };
  }

  /** Refresh-token rotation with reuse detection: presenting an already-rotated token revokes the whole family. */
  async refresh(refreshToken: string | undefined, meta: RequestMeta, client: SessionClient = 'web'): Promise<SessionTokens> {
    if (!refreshToken) throw new UnauthorizedException('No session');
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: this.crypto.sha256(refreshToken) }, include: { user: true } });
    if (!row || row.client !== client) throw new UnauthorizedException('Session expired');
    if (row.revokedAt) {
      await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log({ action: 'security.refresh_token_reuse', organizationId: row.user.organizationId, companyId: row.user.companyId, targetType: 'User', targetId: row.userId, result: 'DENIED', meta });
      throw new UnauthorizedException('Session was revoked');
    }
    if (row.expiresAt < new Date() || row.user.status !== 'ACTIVE' || row.user.deletedAt) throw new UnauthorizedException('Session expired');
    // Atomic claim: only one concurrent refresh can rotate a given token.
    const claimed = await this.prisma.refreshToken.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (claimed.count !== 1) throw new UnauthorizedException('Session was revoked');
    const tokens = await this.issueTokens(row.user, row.familyId, meta, client);
    await this.prisma.refreshToken.update({ where: { id: row.id }, data: { replacedById: tokens.refreshId } });
    return tokens;
  }

  async logout(refreshToken: string | undefined) {
    if (!refreshToken) return;
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: this.crypto.sha256(refreshToken) } });
    if (row) await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  /** Immediately invalidates every access and refresh token of a user. */
  async revokeAllSessions(userId: string) {
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: userId }, data: { tokenVersion: { increment: 1 } } }),
      this.prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
  }

  async me(user: AuthUser) {
    const row = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: {
        id: true, employeeId: true, fullName: true, email: true, jobTitle: true, locale: true, theme: true, twoFactorEnabled: true, mustChangePassword: true, lastLoginAt: true,
        organization: { select: { id: true, name: true } },
      },
    });
    const { organization, ...profile } = row;
    // `company` is read by installed browser extensions (1.0.x); it now names the organization.
    return { ...profile, company: organization, isAdmin: user.isAdmin, scope: user.scope, permissions: [...user.permissions].sort() };
  }

  async changePassword(user: AuthUser, currentPassword: string | undefined, newPassword: string, meta: RequestMeta) {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (row.passwordHash) {
      if (!currentPassword || !(await argon2.verify(row.passwordHash, currentPassword).catch(() => false))) throw new AppError(400, 'INVALID_PASSWORD', 'Current password is incorrect');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await this.hashPassword(newPassword), mustChangePassword: false } });
    await this.revokeAllSessions(user.id);
    await this.audit.log({ action: 'auth.password_changed', actor: user, targetType: 'User', targetId: user.id, meta });
    const fresh = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    return this.issueTokens(fresh, randomUUID(), meta);
  }

  async setupTwoFactor(user: AuthUser) {
    const secret = authenticator.generateSecret();
    await this.prisma.user.update({ where: { id: user.id }, data: { twoFactorSecretEnc: this.crypto.encrypt(secret), twoFactorEnabled: false } });
    const otpauthUrl = authenticator.keyuri(user.email, 'IST Creative Hub', secret);
    return { secret, otpauthUrl, qrDataUrl: await QRCode.toDataURL(otpauthUrl) };
  }

  async enableTwoFactor(user: AuthUser, code: string, meta: RequestMeta) {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!row.twoFactorSecretEnc) throw new AppError(400, 'TWO_FACTOR_NOT_SETUP', 'Start two-factor setup first');
    if (!authenticator.check(code, this.crypto.decrypt(row.twoFactorSecretEnc))) throw new AppError(400, 'INVALID_CODE', 'Invalid verification code');
    const recoveryCodes = Array.from({ length: 8 }, () => this.crypto.randomToken(8).toLowerCase().replace(/[^a-z0-9]/g, 'x').slice(0, 10));
    await this.prisma.user.update({ where: { id: user.id }, data: { twoFactorEnabled: true, recoveryCodeHashes: recoveryCodes.map((c) => this.crypto.sha256(c)) } });
    await this.audit.log({ action: 'auth.2fa_enabled', actor: user, targetType: 'User', targetId: user.id, meta });
    return { recoveryCodes };
  }

  async disableTwoFactor(user: AuthUser, password: string, code: string, meta: RequestMeta) {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!row.twoFactorEnabled || !row.twoFactorSecretEnc) throw new AppError(400, 'TWO_FACTOR_NOT_ENABLED', 'Two-factor authentication is not enabled');
    const passwordOk = row.passwordHash ? await argon2.verify(row.passwordHash, password).catch(() => false) : true;
    if (!passwordOk || !authenticator.check(code, this.crypto.decrypt(row.twoFactorSecretEnc))) throw new AppError(400, 'INVALID_CODE', 'Password or verification code is incorrect');
    await this.prisma.user.update({ where: { id: user.id }, data: { twoFactorEnabled: false, twoFactorSecretEnc: null, recoveryCodeHashes: [] } });
    await this.audit.log({ action: 'auth.2fa_disabled', actor: user, targetType: 'User', targetId: user.id, meta });
  }

  loadPrincipal(userId: string) {
    return this.principals.load(userId);
  }
}
