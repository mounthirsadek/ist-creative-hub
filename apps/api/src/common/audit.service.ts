import { Injectable, Logger } from '@nestjs/common';
import { AuditResult, Prisma } from '@prisma/client';
import { AuthUser } from './auth-user';
import { RequestMeta } from './decorators';
import { PrismaService } from './prisma.service';

export interface AuditEntry {
  action: string;
  actor?: AuthUser | null;
  actorEmail?: string;
  organizationId?: string;
  companyId?: string | null;
  targetType?: string;
  targetId?: string;
  changes?: unknown;
  result?: AuditResult;
  meta?: RequestMeta;
}

const SECRET_KEYS = /pass(word)?|secret|token|api[-_]?key|credential|authorization|cookie|recovery/i;

/** Recursively masks secret-looking keys so that secrets never reach the audit trail. */
export function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined || depth > 6) return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'function' || typeof value === 'symbol') return undefined;
  if (typeof value === 'object') {
    // Decimal, Buffer and similar value objects serialise themselves; without this they are not valid JSON for the audit row.
    if (typeof (value as { toJSON?: unknown }).toJSON === 'function') return redact((value as { toJSON: () => unknown }).toJSON(), depth + 1);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = SECRET_KEYS.test(k) ? '[REDACTED]' : redact(v, depth + 1);
    return out;
  }
  return value;
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');
  constructor(private readonly prisma: PrismaService) {}

  /** Writes an audit record. Never throws: an audit failure must not break the business operation, but it is logged loudly. */
  async log(entry: AuditEntry, tx?: Prisma.TransactionClient) {
    const organizationId = entry.organizationId ?? entry.actor?.organizationId;
    if (!organizationId) return;
    try {
      await (tx ?? this.prisma).auditLog.create({
        data: {
          organizationId,
          companyId: entry.companyId === undefined ? entry.actor?.companyId : entry.companyId,
          actorId: entry.actor?.id,
          actorEmail: entry.actor?.email ?? entry.actorEmail,
          action: entry.action,
          targetType: entry.targetType,
          targetId: entry.targetId,
          changes: entry.changes === undefined ? undefined : (redact(entry.changes) as Prisma.InputJsonValue),
          result: entry.result ?? 'SUCCESS',
          requestId: entry.meta?.requestId,
          ip: entry.meta?.ip,
          userAgent: entry.meta?.userAgent?.slice(0, 300),
        },
      });
    } catch (err) {
      this.logger.error(`Failed to write audit log for ${entry.action}: ${(err as Error).message}`);
    }
  }
}
