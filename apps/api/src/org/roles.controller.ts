import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta, RequireAnyPermission, RequirePermissions } from '../common/decorators';
import { AppError } from '../common/http';
import { PrismaService } from '../common/prisma.service';
import { RoleDto } from './org.dto';

@ApiTags('Roles & permissions') @ApiBearerAuth()
@Controller()
export class RolesController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get('permissions') @RequireAnyPermission('roles.manage', 'employees.manage', 'employees.view')
  permissions() {
    return this.prisma.permission.findMany({ orderBy: [{ category: 'asc' }, { name: 'asc' }] });
  }

  /** Roles with their permission keys — together with /permissions this is the permission matrix. */
  @Get('roles') @RequireAnyPermission('roles.manage', 'employees.manage', 'employees.view')
  async list(@CurrentUser() user: AuthUser) {
    const roles = await this.prisma.role.findMany({ where: { organizationId: user.organizationId }, orderBy: [{ isSystem: 'desc' }, { name: 'asc' }], include: { permissions: { include: { permission: { select: { key: true } } } }, _count: { select: { users: true } } } });
    return roles.map((r) => ({ id: r.id, key: r.key, name: r.name, description: r.description, scope: r.scope, isSystem: r.isSystem, userCount: r._count.users, permissions: r.permissions.map((p) => p.permission.key).sort() }));
  }

  private async permissionIds(user: AuthUser, keys: string[]) {
    const rows = await this.prisma.permission.findMany({ where: { key: { in: keys } } });
    if (rows.length !== new Set(keys).size) throw new AppError(400, 'VALIDATION_ERROR', 'Unknown permission key');
    const escalated = keys.filter((k) => !user.permissions.has(k));
    if (escalated.length) throw new AppError(403, 'ROLE_ESCALATION', `You cannot grant permissions you do not hold: ${escalated.join(', ')}`);
    return rows.map((r) => r.id);
  }

  @Post('roles') @RequirePermissions('roles.manage')
  async create(@CurrentUser() user: AuthUser, @Body() dto: RoleDto, @ReqMeta() meta: RequestMeta) {
    if (user.scope !== 'ORGANIZATION') throw new AppError(403, 'FORBIDDEN', 'Organization-level scope required');
    const ids = await this.permissionIds(user, dto.permissions);
    const key = dto.key ?? dto.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 50);
    const role = await this.prisma.role.create({ data: { organizationId: user.organizationId, key, name: dto.name, description: dto.description, scope: dto.scope, permissions: { create: ids.map((permissionId) => ({ permissionId })) } } });
    await this.audit.log({ action: 'role.created', actor: user, companyId: null, targetType: 'Role', targetId: role.id, changes: dto, meta });
    return role;
  }

  @Put('roles/:id') @RequirePermissions('roles.manage')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: RoleDto, @ReqMeta() meta: RequestMeta) {
    if (user.scope !== 'ORGANIZATION') throw new AppError(403, 'FORBIDDEN', 'Organization-level scope required');
    const role = await this.prisma.role.findFirst({ where: { id, organizationId: user.organizationId }, include: { permissions: { include: { permission: true } } } });
    if (!role) throw new AppError(404, 'NOT_FOUND', 'Role not found');
    if (role.key === 'super_admin') throw new AppError(409, 'ROLE_PROTECTED', 'The Super Administrator role cannot be modified');
    const ids = await this.permissionIds(user, dto.permissions);
    await this.prisma.$transaction([
      this.prisma.rolePermission.deleteMany({ where: { roleId: id } }),
      this.prisma.rolePermission.createMany({ data: ids.map((permissionId) => ({ roleId: id, permissionId })) }),
      this.prisma.role.update({ where: { id }, data: { name: dto.name, description: dto.description, scope: dto.scope } }),
    ]);
    await this.audit.log({ action: 'role.updated', actor: user, companyId: null, targetType: 'Role', targetId: id, changes: { before: { scope: role.scope, permissions: role.permissions.map((p) => p.permission.key) }, after: dto }, meta });
    return { id };
  }

  @Delete('roles/:id') @HttpCode(204) @RequirePermissions('roles.manage')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    if (user.scope !== 'ORGANIZATION') throw new AppError(403, 'FORBIDDEN', 'Organization-level scope required');
    const role = await this.prisma.role.findFirst({ where: { id, organizationId: user.organizationId }, include: { _count: { select: { users: true } } } });
    if (!role) throw new AppError(404, 'NOT_FOUND', 'Role not found');
    if (role.isSystem) throw new AppError(409, 'ROLE_PROTECTED', 'Predefined roles cannot be deleted');
    if (role._count.users) throw new AppError(409, 'ROLE_IN_USE', 'Reassign the employees holding this role first');
    await this.prisma.role.delete({ where: { id } });
    await this.audit.log({ action: 'role.deleted', actor: user, companyId: null, targetType: 'Role', targetId: id, changes: { key: role.key }, meta });
  }
}
