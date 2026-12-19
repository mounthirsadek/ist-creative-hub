import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthUser } from './auth-user';
import { PrismaService } from './prisma.service';

/**
 * Central tenant-isolation helper. Every list/read/write on tenant data must go through one of
 * these helpers so that company / department / self scoping is enforced in exactly one place.
 */
@Injectable()
export class ScopeService {
  constructor(private readonly prisma: PrismaService) {}

  /** Prisma `where` fragment for rows carrying companyId (+ optional departmentId / owner user column). */
  where(user: AuthUser, cols: { company?: string; department?: string; owner?: string } = {}): Record<string, unknown> {
    const company = cols.company ?? 'companyId';
    switch (user.scope) {
      case 'ORGANIZATION':
        return { [company]: { in: user.companyIds } };
      case 'COMPANY':
        return { [company]: user.companyId };
      case 'DEPARTMENT':
        if (cols.department && user.departmentId) return { [company]: user.companyId, [cols.department]: user.departmentId };
        if (cols.owner) return { [company]: user.companyId, [cols.owner]: user.id };
        return { [company]: user.companyId };
      default:
        return cols.owner ? { [company]: user.companyId, [cols.owner]: user.id } : { [company]: user.companyId };
    }
  }

  /** Scope fragment for a user's own records unless they hold `viewAllPermission`, then their role scope applies. */
  ownOrScoped(user: AuthUser, viewAllPermission: string, cols = { company: 'companyId', department: 'departmentId', owner: 'userId' }) {
    if (!user.permissions.has(viewAllPermission)) return { [cols.company]: user.companyId, [cols.owner]: user.id };
    return this.where(user, cols);
  }

  canAccessCompany(user: AuthUser, companyId: string) {
    return user.companyIds.includes(companyId);
  }

  assertCompany(user: AuthUser, companyId: string) {
    // 404 (not 403) so that the existence of other tenants' records is not disclosed.
    if (!this.canAccessCompany(user, companyId)) throw new NotFoundException('Resource not found');
  }

  /** Throws unless the row is inside the caller's data scope. */
  assertRow(user: AuthUser, row: { companyId: string; departmentId?: string | null; userId?: string | null } | null | undefined, opts: { ownerOnlyBelowCompany?: boolean } = {}) {
    if (!row || !this.canAccessCompany(user, row.companyId)) throw new NotFoundException('Resource not found');
    if (user.scope === 'DEPARTMENT' && row.departmentId !== undefined && row.departmentId !== user.departmentId && row.userId !== user.id) {
      throw new NotFoundException('Resource not found');
    }
    if (user.scope === 'SELF' && opts.ownerOnlyBelowCompany && row.userId !== user.id) throw new NotFoundException('Resource not found');
  }

  /** Verifies a management action on a company-level target is permitted for the caller's scope. */
  assertManageCompany(user: AuthUser, companyId: string) {
    this.assertCompany(user, companyId);
    if (user.scope !== 'ORGANIZATION' && user.scope !== 'COMPANY') throw new ForbiddenException('Company-level scope required');
  }

  async assertDepartment(user: AuthUser, departmentId: string) {
    const dep = await this.prisma.department.findFirst({ where: { id: departmentId, deletedAt: null } });
    if (!dep) throw new NotFoundException('Department not found');
    this.assertCompany(user, dep.companyId);
    if (user.scope === 'DEPARTMENT' && dep.id !== user.departmentId) throw new NotFoundException('Department not found');
    if (user.scope === 'SELF') throw new ForbiddenException('Insufficient scope');
    return dep;
  }

  /** Loads a target user ensuring it is inside the caller's scope. */
  async loadUser(user: AuthUser, targetId: string) {
    const target = await this.prisma.user.findFirst({ where: { id: targetId, deletedAt: null } });
    if (!target || !this.canAccessCompany(user, target.companyId)) throw new NotFoundException('Employee not found');
    if (user.scope === 'DEPARTMENT' && target.departmentId !== user.departmentId) throw new NotFoundException('Employee not found');
    if (user.scope === 'SELF' && target.id !== user.id) throw new NotFoundException('Employee not found');
    return target;
  }

  /** Ensures a project is visible to the user (member of it, or covered by scope). */
  async assertProject(user: AuthUser, projectId: string) {
    const project = await this.prisma.project.findFirst({ where: { id: projectId, deletedAt: null }, include: { members: { where: { userId: user.id } } } });
    if (!project || !this.canAccessCompany(user, project.companyId)) throw new NotFoundException('Project not found');
    const isMember = project.members.length > 0;
    if (user.scope === 'SELF' && !isMember) throw new NotFoundException('Project not found');
    if (user.scope === 'DEPARTMENT' && !isMember && project.departmentId !== user.departmentId) throw new NotFoundException('Project not found');
    return project;
  }
}
