import { Injectable, NotFoundException } from '@nestjs/common';
import { AuthUser } from './auth-user';
import { PrismaService } from './prisma.service';

/**
 * Central data-isolation helper. Every list/read/write on shared data must go through one of these helpers, so that
 * "only my own records" versus "everyone's records" is decided in exactly one place.
 */
@Injectable()
export class ScopeService {
  constructor(private readonly prisma: PrismaService) {}

  /** Prisma `where` fragment: rows of the organization, or only the caller's own when their account has no wider access. */
  where(user: AuthUser, owner = 'userId'): Record<string, unknown> {
    return { companyId: { in: user.companyIds }, ...(user.scope === 'SELF' ? { [owner]: user.id } : {}) };
  }

  /** The caller's own records unless they hold `viewAllPermission`. */
  ownOr(user: AuthUser, viewAllPermission: string, owner = 'userId'): Record<string, unknown> {
    return { companyId: { in: user.companyIds }, ...(user.permissions.has(viewAllPermission) ? {} : { [owner]: user.id }) };
  }

  /** 404 (not 403) so that the existence of records the caller may not see is not disclosed. */
  assertRow(user: AuthUser, row: { companyId: string; userId?: string | null } | null | undefined) {
    if (!row || !user.companyIds.includes(row.companyId)) throw new NotFoundException('Resource not found');
    if (user.scope === 'SELF' && row.userId !== user.id) throw new NotFoundException('Resource not found');
  }

  /** Loads another account of the same organization. */
  async loadUser(user: AuthUser, targetId: string) {
    const target = await this.prisma.user.findFirst({ where: { id: targetId, organizationId: user.organizationId, deletedAt: null } });
    if (!target || (user.scope === 'SELF' && target.id !== user.id)) throw new NotFoundException('Employee not found');
    return target;
  }
}
