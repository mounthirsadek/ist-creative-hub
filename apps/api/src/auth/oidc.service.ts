import { Injectable, Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { AppError } from '../common/http';
import { PrismaService } from '../common/prisma.service';
import { loadEnv } from '../config/env';

interface Discovery {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

/**
 * Standards-based OpenID Connect (authorization code + PKCE). One configuration covers
 * Microsoft Entra ID, Google Workspace and any other compliant corporate IdP:
 *   Entra:  OIDC_ISSUER=https://login.microsoftonline.com/<tenant-id>/v2.0
 *   Google: OIDC_ISSUER=https://accounts.google.com
 * Accounts are NOT auto-provisioned: the e-mail must match an existing ACTIVE employee.
 */
@Injectable()
export class OidcService {
  private readonly env = loadEnv();
  private readonly logger = new Logger('OIDC');
  private discovery?: { doc: Discovery; at: number };
  private jwks?: ReturnType<typeof createRemoteJWKSet>;

  constructor(private readonly jwt: JwtService, private readonly prisma: PrismaService) {}

  get enabled() {
    return this.env.OIDC_ENABLED && !!this.env.OIDC_ISSUER && !!this.env.OIDC_CLIENT_ID;
  }

  get redirectUri() {
    return `${this.env.API_PUBLIC_URL}/api/v1/auth/oidc/callback`;
  }

  private async discover(): Promise<Discovery> {
    if (this.discovery && Date.now() - this.discovery.at < 3_600_000) return this.discovery.doc;
    const res = await fetch(`${this.env.OIDC_ISSUER!.replace(/\/$/, '')}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new AppError(502, 'OIDC_DISCOVERY_FAILED', 'Unable to reach the identity provider');
    const doc = (await res.json()) as Discovery;
    this.discovery = { doc, at: Date.now() };
    this.jwks = createRemoteJWKSet(new URL(doc.jwks_uri));
    return doc;
  }

  /** Returns the IdP authorization URL and a signed, short-lived state cookie value. */
  async start(): Promise<{ url: string; stateCookie: string }> {
    if (!this.enabled) throw new AppError(404, 'OIDC_DISABLED', 'Single sign-on is not configured');
    const doc = await this.discover();
    const state = randomBytes(24).toString('base64url');
    const nonce = randomBytes(24).toString('base64url');
    const verifier = randomBytes(48).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: this.env.OIDC_CLIENT_ID!,
      redirect_uri: this.redirectUri,
      scope: this.env.OIDC_SCOPES,
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    const stateCookie = await this.jwt.signAsync({ typ: 'oidc', state, nonce, verifier }, { expiresIn: 600 });
    return { url: `${doc.authorization_endpoint}?${params}`, stateCookie };
  }

  /** Completes the code exchange, validates the ID token and maps it to an existing employee. */
  async callback(code: string, state: string, stateCookie: string | undefined) {
    if (!this.enabled) throw new AppError(404, 'OIDC_DISABLED', 'Single sign-on is not configured');
    if (!stateCookie) throw new AppError(400, 'OIDC_STATE_MISSING', 'Sign-in session expired. Try again.');
    let saved: { typ: string; state: string; nonce: string; verifier: string };
    try {
      saved = await this.jwt.verifyAsync(stateCookie);
    } catch {
      throw new AppError(400, 'OIDC_STATE_INVALID', 'Sign-in session expired. Try again.');
    }
    if (saved.typ !== 'oidc' || saved.state !== state) throw new AppError(400, 'OIDC_STATE_MISMATCH', 'Sign-in state mismatch');

    const doc = await this.discover();
    const body = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri, client_id: this.env.OIDC_CLIENT_ID!, code_verifier: saved.verifier });
    if (this.env.OIDC_CLIENT_SECRET) body.set('client_secret', this.env.OIDC_CLIENT_SECRET);
    const res = await fetch(doc.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      this.logger.warn(`Token exchange failed with status ${res.status}`);
      throw new AppError(401, 'OIDC_EXCHANGE_FAILED', 'Identity provider rejected the sign-in');
    }
    const tokens = (await res.json()) as { id_token?: string };
    if (!tokens.id_token) throw new AppError(401, 'OIDC_NO_ID_TOKEN', 'Identity provider did not return an ID token');
    const { payload } = await jwtVerify(tokens.id_token, this.jwks!, { issuer: doc.issuer, audience: this.env.OIDC_CLIENT_ID });
    if (payload.nonce !== saved.nonce) throw new AppError(401, 'OIDC_NONCE_MISMATCH', 'Sign-in could not be verified');

    const email = String(payload.email ?? payload.preferred_username ?? '').toLowerCase();
    if (!email || payload.email_verified === false) throw new AppError(403, 'OIDC_EMAIL_UNVERIFIED', 'The identity provider did not supply a verified work e-mail');
    const allowed = this.env.OIDC_ALLOWED_EMAIL_DOMAINS.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
    if (allowed.length && !allowed.includes(email.split('@')[1])) throw new AppError(403, 'OIDC_DOMAIN_NOT_ALLOWED', 'This e-mail domain is not permitted');

    const sub = String(payload.sub);
    let user = await this.prisma.user.findFirst({ where: { oidcIssuer: doc.issuer, oidcSubject: sub, deletedAt: null } });
    if (!user) {
      user = await this.prisma.user.findFirst({ where: { email, deletedAt: null } });
      if (user && !user.oidcSubject) user = await this.prisma.user.update({ where: { id: user.id }, data: { oidcIssuer: doc.issuer, oidcSubject: sub } });
      else if (user) throw new AppError(403, 'OIDC_IDENTITY_CONFLICT', 'This employee is linked to a different SSO identity');
    }
    if (!user) throw new AppError(403, 'OIDC_NO_ACCOUNT', 'No employee account exists for this identity. Ask an administrator to create your account.');
    return user;
  }
}
