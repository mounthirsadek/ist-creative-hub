import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, ReqMeta, RequestMeta, RequirePermissions } from '../common/decorators';
import { AppError } from '../common/http';
import { orderBy, paged, paging } from '../common/pagination';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { CompanyDto, DepartmentDto, DepartmentQuery } from './org.dto';
import { PageQuery } from '../common/pagination';

const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

@ApiTags('Companies') @ApiBearerAuth()
@Controller('companies')
export class CompaniesController {
  constructor(private readonly prisma: PrismaService, private readonly scope: ScopeService, private readonly audit: AuditService) {}

  /** Companies visible to the caller (their own, or every company for organization-scoped roles). */
  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() q: PageQuery) {
    const where = { id: { in: user.companyIds }, deletedAt: null, ...(q.q ? { name: { contains: q.q, mode: 'insensitive' as const } } : {}) };
    const { skip, take } = paging(q);
    const [rows, total] = await Promise.all([
      this.prisma.company.findMany({ where, skip, take, orderBy: orderBy(q, ['name', 'createdAt'] as const, { name: 'asc' }), include: { _count: { select: { departments: { where: { deletedAt: null } }, users: { where: { deletedAt: null } }, projects: { where: { deletedAt: null } } } } } }),
      this.prisma.company.count({ where }),
    ]);
    return paged(rows, total, q);
  }

  @Post() @RequirePermissions('companies.manage')
  async create(@CurrentUser() user: AuthUser, @Body() dto: CompanyDto, @ReqMeta() meta: RequestMeta) {
    if (user.scope !== 'ORGANIZATION') throw new AppError(403, 'FORBIDDEN', 'Organization-level scope required');
    const company = await this.prisma.company.create({ data: { ...dto, slug: dto.slug ?? slugify(dto.name), organizationId: user.organizationId } });
    await this.audit.log({ action: 'company.created', actor: user, companyId: company.id, targetType: 'Company', targetId: company.id, changes: dto, meta });
    return company;
  }

  @Patch(':id') @RequirePermissions('companies.manage')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: CompanyDto, @ReqMeta() meta: RequestMeta) {
    this.scope.assertManageCompany(user, id);
    const before = await this.prisma.company.findUniqueOrThrow({ where: { id } });
    const company = await this.prisma.company.update({ where: { id }, data: dto });
    await this.audit.log({ action: 'company.updated', actor: user, companyId: id, targetType: 'Company', targetId: id, changes: { before, after: dto }, meta });
    return company;
  }

  @Delete(':id') @HttpCode(204) @RequirePermissions('companies.manage')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    if (user.scope !== 'ORGANIZATION') throw new AppError(403, 'FORBIDDEN', 'Organization-level scope required');
    this.scope.assertCompany(user, id);
    if (await this.prisma.user.count({ where: { companyId: id, deletedAt: null, status: { in: ['ACTIVE', 'INVITED'] } } })) throw new AppError(409, 'COMPANY_IN_USE', 'Move or deactivate the company\'s active employees first');
    await this.prisma.company.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
    await this.audit.log({ action: 'company.deleted', actor: user, companyId: id, targetType: 'Company', targetId: id, meta });
  }
}

@ApiTags('Departments') @ApiBearerAuth()
@Controller('departments')
export class DepartmentsController {
  constructor(private readonly prisma: PrismaService, private readonly scope: ScopeService, private readonly audit: AuditService) {}

  @Get()
  async list(@CurrentUser() user: AuthUser, @Query() q: DepartmentQuery) {
    if (q.companyId) this.scope.assertCompany(user, q.companyId);
    const where = {
      deletedAt: null, companyId: q.companyId ?? { in: user.companyIds },
      ...(user.scope === 'DEPARTMENT' || user.scope === 'SELF' ? { id: user.departmentId ?? '-' } : {}),
      ...(q.q ? { name: { contains: q.q, mode: 'insensitive' as const } } : {}),
    };
    const { skip, take } = paging(q);
    const [rows, total] = await Promise.all([
      this.prisma.department.findMany({ where, skip, take, orderBy: [{ companyId: 'asc' }, { name: 'asc' }], include: { company: { select: { id: true, name: true } }, manager: { select: { id: true, fullName: true } }, _count: { select: { users: { where: { deletedAt: null } } } } } }),
      this.prisma.department.count({ where }),
    ]);
    return paged(rows, total, q);
  }

  private async assertManager(user: AuthUser, companyId: string, managerId?: string | null) {
    if (!managerId) return;
    const manager = await this.scope.loadUser(user, managerId);
    if (manager.companyId !== companyId) throw new AppError(400, 'VALIDATION_ERROR', 'The manager must belong to the same company');
  }

  @Post() @RequirePermissions('departments.manage')
  async create(@CurrentUser() user: AuthUser, @Body() dto: DepartmentDto, @ReqMeta() meta: RequestMeta) {
    this.scope.assertManageCompany(user, dto.companyId);
    await this.assertManager(user, dto.companyId, dto.managerId);
    const dep = await this.prisma.department.create({ data: dto });
    await this.audit.log({ action: 'department.created', actor: user, companyId: dep.companyId, targetType: 'Department', targetId: dep.id, changes: dto, meta });
    return dep;
  }

  @Patch(':id') @RequirePermissions('departments.manage')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: DepartmentDto, @ReqMeta() meta: RequestMeta) {
    const before = await this.scope.assertDepartment(user, id);
    this.scope.assertManageCompany(user, before.companyId);
    if (dto.companyId !== before.companyId) throw new AppError(400, 'VALIDATION_ERROR', 'A department cannot be moved to another company');
    await this.assertManager(user, before.companyId, dto.managerId);
    const dep = await this.prisma.department.update({ where: { id }, data: { name: dto.name, code: dto.code, managerId: dto.managerId } });
    await this.audit.log({ action: 'department.updated', actor: user, companyId: dep.companyId, targetType: 'Department', targetId: id, changes: { before, after: dto }, meta });
    return dep;
  }

  @Delete(':id') @HttpCode(204) @RequirePermissions('departments.manage')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    const dep = await this.scope.assertDepartment(user, id);
    this.scope.assertManageCompany(user, dep.companyId);
    if (await this.prisma.user.count({ where: { departmentId: id, deletedAt: null } })) throw new AppError(409, 'DEPARTMENT_IN_USE', 'Reassign the department\'s employees first');
    await this.prisma.department.update({ where: { id }, data: { deletedAt: new Date(), name: `${dep.name} (deleted ${Date.now()})` } });
    await this.audit.log({ action: 'department.deleted', actor: user, companyId: dep.companyId, targetType: 'Department', targetId: id, meta });
  }
}
