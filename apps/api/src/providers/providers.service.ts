import { Injectable, Logger } from '@nestjs/common';
import { ConnectionMode, Prisma, Provider, ProviderConnection } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { CryptoService } from '../common/crypto.service';
import { RequestMeta } from '../common/decorators';
import { AppError } from '../common/http';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { loadEnv } from '../config/env';
import { NotificationsService } from '../notifications/notifications.service';
import { EnvatoElementsAdapter } from './adapters/envato-elements.adapter';
import { FreepikStockAdapter } from './adapters/freepik-stock.adapter';
import { MagnificAiAdapter } from './adapters/magnific-ai.adapter';
import { MagnificClient } from './adapters/magnific.client';
import { MockAiAdapter, MockStockAdapter } from './adapters/mock.adapters';
import { AdapterContext, CreditRules, ModelInfo, ProviderAdapter, ProviderError } from './provider.types';

export interface ResolvedProvider {
  provider: Provider;
  connection: ProviderConnection;
  adapter: ProviderAdapter;
  ctx: AdapterContext;
  /** Models the caller may use (after connection entitlements and access-grant restrictions). */
  models: ModelInfo[];
}

const USABLE = ['CONNECTED', 'MANUAL_WORKFLOW'];
const HTTP_FOR: Record<string, number> = { INVALID_CREDENTIALS: 502, INSUFFICIENT_PERMISSIONS: 502, RATE_LIMITED: 429, DISCONNECTED: 502, PROVIDER_ERROR: 502, UNSUPPORTED: 400, NOT_FOUND: 404, BAD_REQUEST: 400, EXPIRED: 502 };

@Injectable()
export class ProvidersService {
  private readonly env = loadEnv();
  private readonly logger = new Logger('Providers');
  /** Test seam: replace the HTTP implementation used by live adapters. */
  fetchImpl?: typeof fetch;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── registry ──

  private clientFactory(label: string) {
    return (ctx: AdapterContext) =>
      new MagnificClient({ apiKey: ctx.credentials.apiKey ?? '', baseUrl: ctx.baseUrl ?? this.env.MAGNIFIC_API_BASE_URL, timeoutMs: this.env.PROVIDER_HTTP_TIMEOUT_MS, legacyHeader: ctx.credentials.legacyHeader === 'true', providerLabel: label, fetchImpl: this.fetchImpl });
  }

  /** Returns the adapter for a provider in the given mode. This is the single place where providers are wired in. */
  adapterFor(providerKey: string, mode: ConnectionMode): ProviderAdapter {
    if (mode === 'MOCK') {
      if (!this.env.ALLOW_MOCK_PROVIDERS) throw new AppError(409, 'MOCK_DISABLED', 'Mock providers are disabled in this environment (ALLOW_MOCK_PROVIDERS=false).');
      return providerKey === 'magnific' ? new MockAiAdapter(providerKey) : new MockStockAdapter(providerKey, this.env.API_PUBLIC_URL);
    }
    switch (providerKey) {
      case 'envato_elements': return new EnvatoElementsAdapter();
      case 'freepik': return new FreepikStockAdapter(this.clientFactory('freepik'));
      case 'magnific': return new MagnificAiAdapter(this.clientFactory('magnific'));
      default: throw new AppError(400, 'UNKNOWN_PROVIDER', `No adapter is registered for provider "${providerKey}"`);
    }
  }

  context(connection: ProviderConnection): AdapterContext {
    const credentials = connection.credentialsEnc ? (JSON.parse(this.crypto.decrypt(connection.credentialsEnc)) as Record<string, string>) : {};
    return { credentials, creditRules: (connection.creditRules ?? {}) as CreditRules };
  }

  /** Strips secrets. API keys are write-only: they can be replaced but never read back. */
  present(connection: ProviderConnection & { provider?: Provider }) {
    const { credentialsEnc, ...rest } = connection;
    return { ...rest, hasCredentials: !!credentialsEnc, credentialsKeyVersion: credentialsEnc ? this.crypto.keyVersionOf(credentialsEnc) : null };
  }

  // ── runtime resolution & entitlement ──

  /** Finds the enabled, healthy connection a user's company may use (company-specific first, then organization-wide). */
  async findConnection(organizationId: string, companyId: string, providerKey: string) {
    const provider = await this.prisma.provider.findUnique({ where: { key: providerKey } });
    if (!provider || !provider.isActive) throw new AppError(404, 'UNKNOWN_PROVIDER', 'Provider not found');
    const connections = await this.prisma.providerConnection.findMany({ where: { organizationId, providerId: provider.id, enabled: true, OR: [{ companyId }, { companyId: null }] }, orderBy: { createdAt: 'asc' } });
    const connection = connections.find((c) => c.companyId === companyId && USABLE.includes(c.status)) ?? connections.find((c) => USABLE.includes(c.status));
    return { provider, connection: connection ?? null, anyConfigured: connections.length > 0 };
  }

  /** Resolves effective provider access for a user: user grant > department grant > company grant. */
  async accessFor(user: Pick<AuthUser, 'id' | 'companyId' | 'departmentId'>, providerId: string): Promise<{ allowed: boolean; allowedModels: string[] }> {
    const grants = await this.prisma.providerAccess.findMany({
      where: { providerId, OR: [{ userId: user.id }, ...(user.departmentId ? [{ departmentId: user.departmentId, userId: null }] : []), { companyId: user.companyId, departmentId: null, userId: null }] },
    });
    const pick = grants.find((g) => g.userId === user.id) ?? grants.find((g) => g.departmentId && !g.userId) ?? grants.find((g) => g.companyId && !g.departmentId && !g.userId);
    return { allowed: pick?.allowed ?? false, allowedModels: pick?.allowedModels ?? [] };
  }

  /**
   * Full entitlement check used by search, downloads and AI jobs:
   * role permission → company/department/employee access grant → enabled healthy connection → policy acknowledgement.
   */
  async resolve(user: AuthUser, providerKey: string, opts: { requireAck?: boolean } = {}): Promise<ResolvedProvider> {
    if (!user.permissions.has(`providers.${providerKey}.access`)) throw new AppError(403, 'PROVIDER_NOT_PERMITTED', 'Your role does not include access to this provider');
    const { provider, connection, anyConfigured } = await this.findConnection(user.organizationId, user.companyId, providerKey);
    const access = await this.accessFor(user, provider.id);
    if (!access.allowed) throw new AppError(403, 'PROVIDER_ACCESS_NOT_GRANTED', `${provider.name} has not been enabled for you, your department or your company`);
    if (!connection) throw new AppError(409, 'PROVIDER_NOT_CONNECTED', anyConfigured ? `${provider.name} is configured but currently not connected. Contact IT.` : `${provider.name} has not been set up yet`);
    if (opts.requireAck !== false) {
      const pending = await this.pendingPolicies(user.id, provider.id);
      if (pending.length) throw new AppError(428, 'POLICY_ACK_REQUIRED', `You must acknowledge the ${provider.name} usage policy before continuing`, { providerKey, policies: pending.map((p) => ({ id: p.id, title: p.title, version: p.version })) });
    }
    const adapter = this.adapterFor(providerKey, connection.mode);
    const enabled = ((connection.entitlements ?? {}) as { enabledModels?: string[] }).enabledModels;
    const models = adapter.models().filter((m) => (enabled ? enabled.includes(m.key) : m.docsVerified) && (!access.allowedModels.length || access.allowedModels.includes(m.key)));
    return { provider, connection, adapter, ctx: this.context(connection), models };
  }

  pendingPolicies(userId: string, providerId: string) {
    return this.prisma.providerPolicy.findMany({ where: { providerId, isActive: true, acknowledgments: { none: { userId } } }, orderBy: { version: 'desc' } });
  }

  /**
   * Runs an adapter call, translating provider failures into structured API errors, recording them for the
   * "failed API requests" metric and downgrading the connection status when the failure is connection-level.
   */
  async call<T>(user: AuthUser, r: Pick<ResolvedProvider, 'provider' | 'connection'>, operation: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (!(err instanceof ProviderError)) throw err;
      await this.recordFailure(user, r, operation, err);
      throw new AppError(HTTP_FOR[err.status] ?? 502, `PROVIDER_${err.status}`, err.message, { provider: r.provider.key, retryAfterSeconds: err.retryAfterSeconds });
    }
  }

  async recordFailure(user: Pick<AuthUser, 'id' | 'organizationId' | 'companyId' | 'departmentId'>, r: Pick<ResolvedProvider, 'provider' | 'connection'>, operation: string, err: ProviderError) {
    await this.prisma.usageRecord.create({
      data: { organizationId: user.organizationId, companyId: user.companyId, departmentId: user.departmentId, userId: user.id, providerKey: r.provider.key, type: 'PROVIDER_API_CALL', success: false, isMock: r.connection.mode === 'MOCK', metadata: { operation, status: err.status, httpStatus: err.httpStatus ?? null, message: err.message.slice(0, 300) } },
    });
    if (['INVALID_CREDENTIALS', 'INSUFFICIENT_PERMISSIONS', 'EXPIRED'].includes(err.status)) {
      await this.prisma.providerConnection.update({ where: { id: r.connection.id }, data: { status: err.status as any, lastError: err.message.slice(0, 500) } });
      await this.notifications.notifyPermission(user.organizationId, 'integrations.manage', {
        type: 'provider.connection_failure', severity: 'error', title: `${r.provider.name} connection failure`, body: err.message, link: '/integrations',
        dedupeKey: `conn-fail:${r.connection.id}:${new Date().toISOString().slice(0, 13)}`, email: true, channel: true,
      });
    } else if (err.status === 'RATE_LIMITED') {
      await this.prisma.providerConnection.update({ where: { id: r.connection.id }, data: { lastError: `Rate limited at ${new Date().toISOString()}` } });
    }
  }

  // ── administration (connection wizard) ──

  async loadConnection(user: AuthUser, id: string) {
    const connection = await this.prisma.providerConnection.findFirst({ where: { id, organizationId: user.organizationId }, include: { provider: true } });
    if (!connection) throw new AppError(404, 'NOT_FOUND', 'Connection not found');
    if (connection.companyId) this.scope.assertManageCompany(user, connection.companyId);
    else if (user.scope !== 'ORGANIZATION') throw new AppError(404, 'NOT_FOUND', 'Connection not found');
    return connection;
  }

  async create(user: AuthUser, dto: { providerKey: string; name: string; mode: ConnectionMode; accountType?: string; companyId?: string | null }, meta: RequestMeta) {
    const provider = await this.prisma.provider.findUnique({ where: { key: dto.providerKey } });
    if (!provider) throw new AppError(404, 'UNKNOWN_PROVIDER', 'Provider not found');
    if (dto.companyId) this.scope.assertManageCompany(user, dto.companyId);
    else if (user.scope !== 'ORGANIZATION') throw new AppError(403, 'FORBIDDEN', 'Only organization-level administrators can create organization-wide connections');
    if (provider.integrationType === 'MANUAL' && dto.mode === 'LIVE') throw new AppError(400, 'VALIDATION_ERROR', `${provider.name} has no API; use the MANUAL workflow`);
    if (provider.integrationType === 'API' && dto.mode === 'MANUAL') throw new AppError(400, 'VALIDATION_ERROR', `${provider.name} is an API provider; use LIVE (or MOCK for testing)`);
    this.adapterFor(provider.key, dto.mode); // validates mock availability
    const connection = await this.prisma.providerConnection.create({
      data: { organizationId: user.organizationId, providerId: provider.id, companyId: dto.companyId ?? null, name: dto.name, mode: dto.mode, accountType: dto.accountType, createdById: user.id, wizardStep: dto.mode === 'LIVE' ? 3 : 4, status: 'CONFIGURATION_REQUIRED' },
      include: { provider: true },
    });
    await this.audit.log({ action: 'integration.created', actor: user, companyId: connection.companyId, targetType: 'ProviderConnection', targetId: connection.id, changes: dto, meta });
    return this.present(connection);
  }

  async setCredentials(user: AuthUser, id: string, credentials: { apiKey: string; legacyHeader?: boolean }, meta: RequestMeta) {
    const connection = await this.loadConnection(user, id);
    if (connection.mode !== 'LIVE') throw new AppError(400, 'VALIDATION_ERROR', 'Credentials only apply to LIVE API connections');
    const apiKey = credentials.apiKey.trim();
    const updated = await this.prisma.providerConnection.update({
      where: { id },
      data: { credentialsEnc: this.crypto.encrypt(JSON.stringify({ apiKey, legacyHeader: String(!!credentials.legacyHeader) })), credentialsHint: `••••${apiKey.slice(-4)}`, status: 'CONFIGURATION_REQUIRED', enabled: false, wizardStep: Math.max(connection.wizardStep, 4), lastError: null },
      include: { provider: true },
    });
    await this.audit.log({ action: 'integration.credentials_updated', actor: user, companyId: connection.companyId, targetType: 'ProviderConnection', targetId: id, changes: { hint: updated.credentialsHint }, meta });
    return this.present(updated);
  }

  /** Steps 4-5: verifies the connection against the provider and stores the discovered capability map. */
  async verify(user: AuthUser, id: string, meta: RequestMeta) {
    const connection = await this.loadConnection(user, id);
    const adapter = this.adapterFor(connection.provider.key, connection.mode);
    const result = await adapter.verifyConnection(this.context(connection));
    const ok = USABLE.includes(result.status);
    const updated = await this.prisma.providerConnection.update({
      where: { id },
      data: { status: result.status, capabilities: result.capabilities as unknown as Prisma.InputJsonValue, lastVerifiedAt: new Date(), lastError: ok ? null : result.message.slice(0, 500), wizardStep: ok ? Math.max(connection.wizardStep, 6) : connection.wizardStep, enabled: ok ? connection.enabled : false },
      include: { provider: true },
    });
    await this.audit.log({ action: 'integration.verified', actor: user, companyId: connection.companyId, targetType: 'ProviderConnection', targetId: id, changes: { status: result.status }, result: ok ? 'SUCCESS' : 'FAILURE', meta });
    return { connection: this.present(updated), message: result.message, models: adapter.models(), isMock: adapter.isMock };
  }

  async configure(user: AuthUser, id: string, dto: { name?: string; accountType?: string; entitlements?: Record<string, unknown>; creditRules?: CreditRules; limits?: Record<string, unknown>; disclosedToProvider?: boolean; wizardStep?: number }, meta: RequestMeta) {
    const connection = await this.loadConnection(user, id);
    const adapter = this.adapterFor(connection.provider.key, connection.mode);
    const known = new Set(adapter.models().map((m) => m.key));
    const enabledModels = dto.entitlements?.enabledModels as string[] | undefined;
    if (enabledModels?.some((m) => !known.has(m))) throw new AppError(400, 'VALIDATION_ERROR', 'entitlements.enabledModels contains an unknown model');
    for (const [k, v] of [...Object.entries(dto.creditRules?.models ?? {}), ...Object.entries(dto.creditRules?.download ?? {})]) {
      if (!Number.isInteger(v) || v < 0 || v > 1_000_000) throw new AppError(400, 'VALIDATION_ERROR', `Invalid credit rule for "${k}"`);
    }
    const updated = await this.prisma.providerConnection.update({
      where: { id },
      data: {
        name: dto.name, accountType: dto.accountType, disclosedToProvider: dto.disclosedToProvider,
        entitlements: dto.entitlements as Prisma.InputJsonValue | undefined, creditRules: dto.creditRules as Prisma.InputJsonValue | undefined, limits: dto.limits as Prisma.InputJsonValue | undefined,
        wizardStep: dto.wizardStep ? Math.max(connection.wizardStep, Math.min(dto.wizardStep, 10)) : undefined,
      },
      include: { provider: true },
    });
    await this.audit.log({ action: 'integration.configured', actor: user, companyId: connection.companyId, targetType: 'ProviderConnection', targetId: id, changes: dto, meta });
    return this.present(updated);
  }

  async setEnabled(user: AuthUser, id: string, enabled: boolean, meta: RequestMeta) {
    const connection = await this.loadConnection(user, id);
    if (enabled) {
      if (!USABLE.includes(connection.status)) throw new AppError(409, 'NOT_VERIFIED', 'Verify the connection successfully before enabling it');
      if (connection.mode === 'LIVE' && !connection.disclosedToProvider) {
        throw new AppError(409, 'DISCLOSURE_REQUIRED', 'Confirm that this internal application and its intended use have been disclosed to / are authorised by the provider before enabling a live integration');
      }
    }
    const updated = await this.prisma.providerConnection.update({ where: { id }, data: { enabled, wizardStep: enabled ? 10 : connection.wizardStep }, include: { provider: true } });
    await this.audit.log({ action: enabled ? 'integration.enabled' : 'integration.disabled', actor: user, companyId: connection.companyId, targetType: 'ProviderConnection', targetId: id, meta });
    return this.present(updated);
  }

  /** Manual reconciliation: records the balance shown in the provider dashboard (the API does not expose it). */
  async recordManualBalance(user: AuthUser, id: string, balance: number, note: string | undefined, meta: RequestMeta) {
    const connection = await this.loadConnection(user, id);
    const updated = await this.prisma.providerConnection.update({ where: { id }, data: { manualBalance: balance, manualBalanceAt: new Date() }, include: { provider: true } });
    await this.audit.log({ action: 'integration.balance_reconciled', actor: user, companyId: connection.companyId, targetType: 'ProviderConnection', targetId: id, changes: { previous: connection.manualBalance, balance, note }, meta });
    return this.present(updated);
  }

  async remove(user: AuthUser, id: string, meta: RequestMeta) {
    const connection = await this.loadConnection(user, id);
    await this.prisma.providerConnection.delete({ where: { id } });
    await this.audit.log({ action: 'integration.deleted', actor: user, companyId: connection.companyId, targetType: 'ProviderConnection', targetId: id, changes: { provider: connection.provider.key, name: connection.name }, meta });
  }

  /** Re-encrypts all stored provider credentials with the newest encryption key (key rotation). */
  async reencryptCredentials(user: AuthUser, meta: RequestMeta) {
    const rows = await this.prisma.providerConnection.findMany({ where: { organizationId: user.organizationId, credentialsEnc: { not: null } } });
    let rotated = 0;
    for (const row of rows) {
      if (this.crypto.keyVersionOf(row.credentialsEnc!) === this.crypto.currentKeyVersion) continue;
      await this.prisma.providerConnection.update({ where: { id: row.id }, data: { credentialsEnc: this.crypto.encrypt(this.crypto.decrypt(row.credentialsEnc!)) } });
      rotated++;
    }
    await this.audit.log({ action: 'security.credentials_reencrypted', actor: user, companyId: null, changes: { rotated, keyVersion: this.crypto.currentKeyVersion }, meta });
    return { rotated, keyVersion: this.crypto.currentKeyVersion };
  }

  /** Scheduler: periodically re-verifies live connections so the dashboard shows a truthful status. */
  async healthCheckAll() {
    const rows = await this.prisma.providerConnection.findMany({ where: { enabled: true, mode: 'LIVE' }, include: { provider: true } });
    for (const row of rows) {
      try {
        const result = await this.adapterFor(row.provider.key, row.mode).verifyConnection(this.context(row));
        if (result.status === row.status) {
          await this.prisma.providerConnection.update({ where: { id: row.id }, data: { lastVerifiedAt: new Date() } });
          continue;
        }
        await this.prisma.providerConnection.update({ where: { id: row.id }, data: { status: result.status, lastVerifiedAt: new Date(), lastError: USABLE.includes(result.status) ? null : result.message.slice(0, 500) } });
        if (!USABLE.includes(result.status)) {
          await this.notifications.notifyPermission(row.organizationId, 'integrations.manage', { type: 'provider.connection_failure', severity: 'error', title: `${row.provider.name} connection: ${result.status}`, body: result.message, link: '/integrations', dedupeKey: `conn-health:${row.id}:${result.status}:${new Date().toISOString().slice(0, 10)}`, email: true, channel: true });
        }
      } catch (err) {
        this.logger.error(`Health check failed for connection ${row.id}: ${(err as Error).message}`);
      }
    }
  }
}
