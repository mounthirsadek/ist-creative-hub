import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Prisma, Role } from '@prisma/client';
import { AuthService } from '../auth/auth.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { CryptoService } from '../common/crypto.service';
import { CurrentUser, ReqMeta, RequestMeta, RequireAnyPermission, RequirePermissions } from '../common/decorators';
import { AppError } from '../common/http';
import { orderBy, paged, paging } from '../common/pagination';
import { SCOPE_RANK } from '../common/permissions';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { CreditsService } from '../credits/credits.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateUserDto, ProfileDto, StatusDto, UpdateUserDto, UserQuery } from './org.dto';

const PUBLIC_USER = {
  id: true, employeeId: true, fullName: true, email: true, jobTitle: true, status: true, companyId: true, departmentId: true, managerId: true, lastLoginAt: true,
  twoFactorEnabled: true, dailyDownloadLimit: true, monthlyDownloadLimit: true, createdAt: true, locale: true,
  company: { select: { id: true, name: true } }, department: { select: { id: true, name: true } }, manager: { select: { id: true, fullName: true } },
  roles: { select: { role: { select: { id: true, key: true, name: true, scope: true } } } },
} satisfies Prisma.UserSelect;

@ApiTags('Employees') @ApiBearerAuth()
@Controller('users')
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly crypto: CryptoService,
    private readonly credits: CreditsService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get() @RequireAnyPermission('employees.view', 'employees.manage')
  async list(@CurrentUser() user: AuthUser, @Query() q: UserQuery) {
    if (q.companyId) this.scope.assertCompany(user, q.companyId);
    const where: Prisma.UserWhereInput = {
      deletedAt: null, ...(this.scope.where(user, { department: 'departmentId', owner: 'id' }) as object),
      ...(q.companyId ? { companyId: q.companyId } : {}), ...(q.departmentId ? { departmentId: q.departmentId } : {}), status: q.status,
      ...(q.role ? { roles: { some: { role: { key: q.role } } } } : {}),
      ...(q.q ? { OR: [{ fullName: { contains: q.q, mode: 'insensitive' } }, { email: { contains: q.q, mode: 'insensitive' } }, { employeeId: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    if (user.scope === 'DEPARTMENT') where.departmentId = user.departmentId ?? '-';
    const { skip, take } = paging(q);
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({ where, select: PUBLIC_USER, skip, take, orderBy: orderBy(q, ['fullName', 'email', 'employeeId', 'createdAt', 'lastLoginAt', 'status'] as const, { fullName: 'asc' }) }),
      this.prisma.user.count({ where }),
    ]);
    return paged(rows.map((u) => ({ ...u, roles: u.roles.map((r) => r.role) })), total, q);
  }

  /** Lightweight directory for pickers (project members, managers). Never exposes more than name / title. */
  @Get('directory')
  async directory(@CurrentUser() user: AuthUser, @Query('q') q?: string, @Query('companyId') companyId?: string) {
    if (companyId) this.scope.assertCompany(user, companyId);
    return this.prisma.user.findMany({
      where: { deletedAt: null, status: 'ACTIVE', companyId: companyId ?? { in: user.companyIds }, ...(q ? { fullName: { contains: String(q).slice(0, 100), mode: 'insensitive' } } : {}) },
      select: { id: true, fullName: true, jobTitle: true, companyId: true, departmentId: true }, orderBy: { fullName: 'asc' }, take: 50,
    });
  }

  @Patch('me/profile')
  async profile(@CurrentUser() user: AuthUser, @Body() dto: ProfileDto) {
    await this.prisma.user.update({ where: { id: user.id }, data: dto });
    return this.auth.me(user);
  }

  @Get(':id') @RequireAnyPermission('employees.view', 'employees.manage')
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.scope.loadUser(user, id);
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id }, select: { ...PUBLIC_USER, seats: { where: { releasedAt: null }, select: { id: true, assignedAt: true, subscription: { select: { id: true, name: true, provider: { select: { key: true, name: true } } } } } } } });
    const providers = await this.prisma.provider.findMany({ where: { isActive: true } });
    const grants = await this.prisma.providerAccess.findMany({ where: { OR: [{ userId: id }, { departmentId: row.departmentId ?? '-', userId: null }, { companyId: row.companyId, departmentId: null, userId: null }] } });
    const providerAccess = providers.map((p) => {
      const g = grants.filter((x) => x.providerId === p.id);
      const pick = g.find((x) => x.userId) ?? g.find((x) => x.departmentId) ?? g.find((x) => x.companyId);
      return { providerKey: p.key, providerName: p.name, allowed: pick?.allowed ?? false, source: pick ? (pick.userId ? 'EMPLOYEE' : pick.departmentId ? 'DEPARTMENT' : 'COMPANY') : 'NONE', allowedModels: pick?.allowedModels ?? [] };
    });
    const credits = await this.credits.chainSummary({ organizationId: user.organizationId, companyId: row.companyId, departmentId: row.departmentId, userId: id });
    const activity = user.permissions.has('audit.view') ? await this.prisma.auditLog.findMany({ where: { OR: [{ actorId: id }, { targetType: 'User', targetId: id }] }, orderBy: { createdAt: 'desc' }, take: 25 }) : [];
    return { ...row, roles: row.roles.map((r) => r.role), providerAccess, credits, activity };
  }

  /** Prevents privilege escalation: you may only grant roles no broader than your own scope and permissions. */
  private async resolveRoles(actor: AuthUser, roleKeys: string[]): Promise<Role[]> {
    if (!roleKeys.length) throw new AppError(400, 'VALIDATION_ERROR', 'At least one role is required');
    const roles = await this.prisma.role.findMany({ where: { organizationId: actor.organizationId, key: { in: roleKeys } }, include: { permissions: { include: { permission: true } } } });
    if (roles.length !== new Set(roleKeys).size) throw new AppError(400, 'VALIDATION_ERROR', 'Unknown role');
    for (const role of roles) {
      if (SCOPE_RANK[role.scope] > SCOPE_RANK[actor.scope]) throw new AppError(403, 'ROLE_ESCALATION', `You cannot assign the role "${role.name}" because its data scope is wider than yours`);
      const missing = role.permissions.filter((p) => !actor.permissions.has(p.permission.key));
      if (missing.length) throw new AppError(403, 'ROLE_ESCALATION', `You cannot assign the role "${role.name}" because it grants permissions you do not hold`);
    }
    return roles;
  }

  private async assertPlacement(actor: AuthUser, companyId: string, departmentId?: string | null, managerId?: string | null) {
    this.scope.assertCompany(actor, companyId);
    if (actor.scope === 'DEPARTMENT' && departmentId !== actor.departmentId) throw new AppError(403, 'FORBIDDEN', 'You can only manage employees of your own department');
    if (actor.scope === 'SELF') throw new AppError(403, 'FORBIDDEN', 'Insufficient scope');
    if (departmentId) {
      const dep = await this.prisma.department.findFirst({ where: { id: departmentId, companyId, deletedAt: null } });
      if (!dep) throw new AppError(400, 'VALIDATION_ERROR', 'The department does not belong to the selected company');
    }
    if (managerId) {
      const m = await this.prisma.user.findFirst({ where: { id: managerId, deletedAt: null, companyId: { in: actor.companyIds } } });
      if (!m) throw new AppError(400, 'VALIDATION_ERROR', 'Manager not found');
    }
  }

  @Post() @RequirePermissions('employees.manage')
  async create(@CurrentUser() actor: AuthUser, @Body() dto: CreateUserDto, @ReqMeta() meta: RequestMeta) {
    await this.assertPlacement(actor, dto.companyId, dto.departmentId, dto.managerId);
    const roles = await this.resolveRoles(actor, dto.roleKeys);
    const { roleKeys: _r, password, ...data } = dto;
    const temporaryPassword = password ? undefined : `${this.crypto.randomToken(9)}aA1!`;
    const created = await this.prisma.user.create({
      data: {
        ...data, email: dto.email.toLowerCase().trim(), organizationId: actor.organizationId, passwordHash: await this.auth.hashPassword(password ?? temporaryPassword!), mustChangePassword: !password,
        roles: { create: roles.map((r) => ({ roleId: r.id, assignedById: actor.id })) },
      },
      select: PUBLIC_USER,
    });
    await this.audit.log({ action: 'employee.created', actor, companyId: created.companyId, targetType: 'User', targetId: created.id, changes: { ...data, roleKeys: dto.roleKeys }, meta });
    // The temporary password is shown exactly once to the administrator and must be changed at first sign-in.
    return { ...created, roles: created.roles.map((r) => r.role), temporaryPassword };
  }

  @Patch(':id') @RequirePermissions('employees.manage')
  async update(@CurrentUser() actor: AuthUser, @Param('id') id: string, @Body() dto: UpdateUserDto, @ReqMeta() meta: RequestMeta) {
    const before = await this.scope.loadUser(actor, id);
    if (actor.scope === 'SELF') throw new AppError(403, 'FORBIDDEN', 'Insufficient scope');
    const companyId = dto.companyId ?? before.companyId;
    const departmentId = dto.departmentId === undefined ? (dto.companyId && dto.companyId !== before.companyId ? null : before.departmentId) : dto.departmentId;
    await this.assertPlacement(actor, companyId, departmentId, dto.managerId);
    const { roleKeys, ...data } = dto;
    let rolesChanged = false;
    await this.prisma.$transaction(async (tx) => {
      if (roleKeys) {
        if (id === actor.id) throw new AppError(403, 'FORBIDDEN', 'You cannot change your own roles');
        const current = await tx.userRole.findMany({ where: { userId: id }, include: { role: true } });
        // The actor must be allowed to grant the new set AND to revoke what the target holds today.
        const roles = await this.resolveRoles(actor, roleKeys);
        await this.resolveRoles(actor, current.map((c) => c.role.key)).catch(() => { throw new AppError(403, 'ROLE_ESCALATION', 'You cannot modify the roles of an employee with wider access than yours'); });
        await tx.userRole.deleteMany({ where: { userId: id } });
        await tx.userRole.createMany({ data: roles.map((r) => ({ userId: id, roleId: r.id, assignedById: actor.id })) });
        rolesChanged = true;
      }
      await tx.user.update({ where: { id }, data: { ...data, email: data.email?.toLowerCase().trim(), departmentId, ...(companyId !== before.companyId ? { tokenVersion: { increment: 1 } } : {}) } });
    });
    await this.audit.log({ action: rolesChanged ? 'employee.roles_changed' : 'employee.updated', actor, companyId, targetType: 'User', targetId: id, changes: { before: { companyId: before.companyId, departmentId: before.departmentId, jobTitle: before.jobTitle, email: before.email }, after: dto }, meta });
    return this.get(actor, id);
  }

  @Post(':id/status') @HttpCode(200) @RequirePermissions('employees.manage')
  @ApiOperation({ summary: 'Suspend, deactivate or reactivate an employee. Suspension revokes all sessions immediately.' })
  async status(@CurrentUser() actor: AuthUser, @Param('id') id: string, @Body() dto: StatusDto, @ReqMeta() meta: RequestMeta) {
    const target = await this.scope.loadUser(actor, id);
    if (id === actor.id) throw new AppError(403, 'FORBIDDEN', 'You cannot change your own account status');
    if (actor.scope === 'SELF') throw new AppError(403, 'FORBIDDEN', 'Insufficient scope');
    await this.resolveRoles(actor, (await this.prisma.userRole.findMany({ where: { userId: id }, include: { role: true } })).map((r) => r.role.key)).catch(() => { throw new AppError(403, 'ROLE_ESCALATION', 'You cannot change the status of an employee with wider access than yours'); });
    await this.prisma.user.update({ where: { id }, data: { status: dto.status, lockedUntil: null, failedLoginCount: 0 } });
    if (dto.status !== 'ACTIVE') {
      // Immediate revocation: bump the token version (invalidates access tokens) and revoke refresh tokens.
      await this.auth.revokeAllSessions(id);
      if (dto.status === 'DEACTIVATED') await this.prisma.subscriptionSeat.updateMany({ where: { userId: id, releasedAt: null }, data: { releasedAt: new Date() } });
      await this.notifications.notifyPermission(actor.organizationId, 'employees.manage', { type: 'account.suspended', severity: 'warning', title: `Employee account ${dto.status.toLowerCase()}`, body: `${target.fullName} (${target.email})${dto.reason ? ` — ${dto.reason}` : ''}`, link: `/employees?id=${id}` }, { companyId: target.companyId, excludeUserId: actor.id });
    }
    await this.audit.log({ action: `employee.${dto.status.toLowerCase()}`, actor, companyId: target.companyId, targetType: 'User', targetId: id, changes: { from: target.status, to: dto.status, reason: dto.reason }, meta });
    return this.get(actor, id);
  }

  @Post(':id/reset-password') @HttpCode(200) @RequirePermissions('employees.manage')
  async resetPassword(@CurrentUser() actor: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    const target = await this.scope.loadUser(actor, id);
    if (actor.scope === 'SELF' || id === actor.id) throw new AppError(403, 'FORBIDDEN', 'Use "Change password" for your own account');
    await this.resolveRoles(actor, (await this.prisma.userRole.findMany({ where: { userId: id }, include: { role: true } })).map((r) => r.role.key)).catch(() => { throw new AppError(403, 'ROLE_ESCALATION', 'You cannot reset the password of an employee with wider access than yours'); });
    const temporaryPassword = `${this.crypto.randomToken(9)}aA1!`;
    await this.prisma.user.update({ where: { id }, data: { passwordHash: await this.auth.hashPassword(temporaryPassword), mustChangePassword: true, lockedUntil: null, failedLoginCount: 0 } });
    await this.auth.revokeAllSessions(id);
    await this.audit.log({ action: 'employee.password_reset', actor, companyId: target.companyId, targetType: 'User', targetId: id, meta });
    return { temporaryPassword };
  }

  @Post(':id/reset-2fa') @HttpCode(204) @RequirePermissions('employees.manage')
  async resetTwoFactor(@CurrentUser() actor: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    const target = await this.scope.loadUser(actor, id);
    if (actor.scope === 'SELF' || id === actor.id) throw new AppError(403, 'FORBIDDEN', 'Not allowed');
    await this.prisma.user.update({ where: { id }, data: { twoFactorEnabled: false, twoFactorSecretEnc: null, recoveryCodeHashes: [] } });
    await this.auth.revokeAllSessions(id);
    await this.audit.log({ action: 'employee.2fa_reset', actor, companyId: target.companyId, targetType: 'User', targetId: id, meta });
  }
}
