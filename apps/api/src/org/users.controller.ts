import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Prisma, User } from '@prisma/client';
import { AuthService } from '../auth/auth.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { CryptoService } from '../common/crypto.service';
import { CurrentUser, ReqMeta, RequestMeta, RequireAnyPermission, RequirePermissions } from '../common/decorators';
import { AppError } from '../common/http';
import { orderBy, paged, paging } from '../common/pagination';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { CreditsService } from '../credits/credits.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateUserDto, ProfileDto, StatusDto, UpdateUserDto, UserQuery } from './org.dto';

const PUBLIC_USER = {
  id: true, employeeId: true, fullName: true, email: true, jobTitle: true, status: true, isAdmin: true, permissions: true, lastLoginAt: true,
  twoFactorEnabled: true, dailyDownloadLimit: true, monthlyDownloadLimit: true, createdAt: true, locale: true,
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
    const where: Prisma.UserWhereInput = {
      deletedAt: null, organizationId: user.organizationId, status: q.status,
      ...(q.q ? { OR: [{ fullName: { contains: q.q, mode: 'insensitive' } }, { email: { contains: q.q, mode: 'insensitive' } }, { employeeId: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const { skip, take } = paging(q);
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({ where, select: PUBLIC_USER, skip, take, orderBy: orderBy(q, ['fullName', 'email', 'employeeId', 'createdAt', 'lastLoginAt', 'status'] as const, { fullName: 'asc' }) }),
      this.prisma.user.count({ where }),
    ]);
    const showCredits = this.seesCredits(user);
    return paged(await Promise.all(rows.map(async (u) => ({ ...u, credits: showCredits ? await this.credits.summary(u.id) : null }))), total, q);
  }

  private seesCredits(user: AuthUser) {
    return user.permissions.has('credits.view') || user.permissions.has('credits.manage');
  }

  /** Lightweight directory for pickers (seats, approvers). Never exposes more than name / title. */
  @Get('directory')
  async directory(@CurrentUser() user: AuthUser, @Query('q') q?: string) {
    return this.prisma.user.findMany({
      where: { deletedAt: null, status: 'ACTIVE', organizationId: user.organizationId, ...(q ? { fullName: { contains: String(q).slice(0, 100), mode: 'insensitive' } } : {}) },
      select: { id: true, fullName: true, jobTitle: true }, orderBy: { fullName: 'asc' }, take: 50,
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
    const credits = this.seesCredits(user) ? await this.credits.summary(id) : null;
    const activity = user.permissions.has('audit.view') ? await this.prisma.auditLog.findMany({ where: { OR: [{ actorId: id }, { targetType: 'User', targetId: id }] }, orderBy: { createdAt: 'desc' }, take: 25 }) : [];
    return { ...row, credits, activity };
  }

  /** You may only manage accounts that hold no more access than your own. Administrators manage everyone. */
  private assertCanManage(actor: AuthUser, target: Pick<User, 'isAdmin' | 'permissions'>) {
    if (actor.isAdmin) return;
    if (target.isAdmin || target.permissions.some((p) => !actor.permissions.has(p))) throw new AppError(403, 'PERMISSION_ESCALATION', 'This account has wider access than yours. Ask an administrator.');
  }

  private assertCanGrant(actor: AuthUser, dto: Pick<UpdateUserDto, 'isAdmin' | 'permissions' | 'credits' | 'monthlyCredits'>) {
    if (dto.isAdmin && !actor.isAdmin) throw new AppError(403, 'PERMISSION_ESCALATION', 'Only administrators can create administrators');
    if (dto.permissions?.some((p) => !actor.permissions.has(p))) throw new AppError(403, 'PERMISSION_ESCALATION', 'You can only grant permissions you hold yourself');
    if ((dto.credits !== undefined || dto.monthlyCredits !== undefined) && !actor.permissions.has('credits.manage')) throw new AppError(403, 'FORBIDDEN', 'You do not have permission to manage credits');
  }

  private async nextEmployeeId(organizationId: string) {
    const rows = await this.prisma.user.findMany({ where: { organizationId, employeeId: { startsWith: 'EMP-' } }, select: { employeeId: true } });
    return `EMP-${String(Math.max(0, ...rows.map((r) => Number(r.employeeId.slice(4)) || 0)) + 1).padStart(3, '0')}`;
  }

  @Post() @RequirePermissions('employees.manage')
  @ApiOperation({ summary: 'Create a user account with its access and credits' })
  async create(@CurrentUser() actor: AuthUser, @Body() dto: CreateUserDto, @ReqMeta() meta: RequestMeta) {
    this.assertCanGrant(actor, dto);
    const { password, credits, monthlyCredits, permissions, ...data } = dto;
    const temporaryPassword = password ? undefined : `${this.crypto.randomToken(9)}aA1!`;
    const created = await this.prisma.user.create({
      data: {
        ...data, permissions: dto.isAdmin ? [] : [...new Set(permissions ?? [])], employeeId: data.employeeId ?? (await this.nextEmployeeId(actor.organizationId)), email: dto.email.toLowerCase().trim(),
        organizationId: actor.organizationId, companyId: actor.companyId, passwordHash: await this.auth.hashPassword(password ?? temporaryPassword!), mustChangePassword: !password,
      },
      select: PUBLIC_USER,
    });
    if (credits !== undefined || monthlyCredits !== undefined) await this.credits.setForUser(actor.organizationId, created.id, { available: credits, monthly: monthlyCredits }, actor.id);
    await this.audit.log({ action: 'employee.created', actor, targetType: 'User', targetId: created.id, changes: { ...data, permissions: created.permissions, credits, monthlyCredits }, meta });
    // The temporary password is shown exactly once to the administrator and must be changed at first sign-in.
    return { ...created, credits: this.seesCredits(actor) ? await this.credits.summary(created.id) : null, temporaryPassword };
  }

  @Patch(':id') @RequirePermissions('employees.manage')
  @ApiOperation({ summary: 'Change an account, its access or its credits' })
  async update(@CurrentUser() actor: AuthUser, @Param('id') id: string, @Body() dto: UpdateUserDto, @ReqMeta() meta: RequestMeta) {
    const before = await this.scope.loadUser(actor, id);
    this.assertCanManage(actor, before);
    this.assertCanGrant(actor, dto);
    const { credits, monthlyCredits, permissions, isAdmin, ...data } = dto;
    if (id === actor.id) {
      // Nobody changes their own access — this also keeps the last administrator from locking everyone out.
      if (isAdmin !== undefined || permissions) throw new AppError(403, 'FORBIDDEN', 'You cannot change your own access');
      if (!actor.isAdmin && [credits, monthlyCredits, data.dailyDownloadLimit, data.monthlyDownloadLimit].some((v) => v !== undefined)) throw new AppError(403, 'FORBIDDEN', 'You cannot change your own credits or limits');
    }
    const admin = isAdmin ?? before.isAdmin;
    const access = { isAdmin: admin, permissions: admin ? [] : [...new Set(permissions ?? before.permissions)] };
    const accessChanged = access.isAdmin !== before.isAdmin || access.permissions.length !== before.permissions.length || access.permissions.some((p) => !before.permissions.includes(p));
    await this.prisma.user.update({ where: { id }, data: { ...data, ...access, email: data.email?.toLowerCase().trim() } });
    let creditsBefore: object | undefined;
    if (credits !== undefined || monthlyCredits !== undefined) {
      creditsBefore = await this.credits.setForUser(actor.organizationId, id, { available: credits, monthly: monthlyCredits }, actor.id);
      await this.audit.log({ action: 'credits.set', actor, targetType: 'User', targetId: id, changes: { before: creditsBefore, after: { available: credits, monthly: monthlyCredits } }, meta });
    }
    const was = { isAdmin: before.isAdmin, permissions: before.permissions, jobTitle: before.jobTitle, email: before.email, fullName: before.fullName, dailyDownloadLimit: before.dailyDownloadLimit, monthlyDownloadLimit: before.monthlyDownloadLimit };
    await this.audit.log({ action: accessChanged ? 'employee.access_changed' : 'employee.updated', actor, targetType: 'User', targetId: id, changes: { before: was, after: dto }, meta });
    return this.get(actor, id);
  }

  @Post(':id/status') @HttpCode(200) @RequirePermissions('employees.manage')
  @ApiOperation({ summary: 'Suspend, deactivate or reactivate an employee. Suspension revokes all sessions immediately.' })
  async status(@CurrentUser() actor: AuthUser, @Param('id') id: string, @Body() dto: StatusDto, @ReqMeta() meta: RequestMeta) {
    const target = await this.scope.loadUser(actor, id);
    if (id === actor.id) throw new AppError(403, 'FORBIDDEN', 'You cannot change your own account status');
    this.assertCanManage(actor, target);
    await this.prisma.user.update({ where: { id }, data: { status: dto.status, lockedUntil: null, failedLoginCount: 0 } });
    if (dto.status !== 'ACTIVE') {
      // Immediate revocation: bump the token version (invalidates access tokens) and revoke refresh tokens.
      await this.auth.revokeAllSessions(id);
      if (dto.status === 'DEACTIVATED') await this.prisma.subscriptionSeat.updateMany({ where: { userId: id, releasedAt: null }, data: { releasedAt: new Date() } });
      await this.notifications.notifyPermission(actor.organizationId, 'employees.manage', { type: 'account.suspended', severity: 'warning', title: `Employee account ${dto.status.toLowerCase()}`, body: `${target.fullName} (${target.email})${dto.reason ? ` — ${dto.reason}` : ''}`, link: `/employees?id=${id}` }, { excludeUserId: actor.id });
    }
    await this.audit.log({ action: `employee.${dto.status.toLowerCase()}`, actor, targetType: 'User', targetId: id, changes: { from: target.status, to: dto.status, reason: dto.reason }, meta });
    return this.get(actor, id);
  }

  @Post(':id/reset-password') @HttpCode(200) @RequirePermissions('employees.manage')
  async resetPassword(@CurrentUser() actor: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    const target = await this.scope.loadUser(actor, id);
    if (id === actor.id) throw new AppError(403, 'FORBIDDEN', 'Use "Change password" for your own account');
    this.assertCanManage(actor, target);
    const temporaryPassword = `${this.crypto.randomToken(9)}aA1!`;
    await this.prisma.user.update({ where: { id }, data: { passwordHash: await this.auth.hashPassword(temporaryPassword), mustChangePassword: true, lockedUntil: null, failedLoginCount: 0 } });
    await this.auth.revokeAllSessions(id);
    await this.audit.log({ action: 'employee.password_reset', actor, targetType: 'User', targetId: id, meta });
    return { temporaryPassword };
  }

  @Post(':id/reset-2fa') @HttpCode(204) @RequirePermissions('employees.manage')
  async resetTwoFactor(@CurrentUser() actor: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    const target = await this.scope.loadUser(actor, id);
    if (id === actor.id) throw new AppError(403, 'FORBIDDEN', 'Not allowed');
    this.assertCanManage(actor, target);
    await this.prisma.user.update({ where: { id }, data: { twoFactorEnabled: false, twoFactorSecretEnc: null, recoveryCodeHashes: [] } });
    await this.auth.revokeAllSessions(id);
    await this.audit.log({ action: 'employee.2fa_reset', actor, targetType: 'User', targetId: id, meta });
  }
}
