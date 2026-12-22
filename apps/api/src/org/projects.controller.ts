import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth-user';
import { AllowExtension, CurrentUser, ReqMeta, RequestMeta, RequirePermissions } from '../common/decorators';
import { AppError } from '../common/http';
import { orderBy, paged, paging } from '../common/pagination';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { MembersDto, ProjectDto, ProjectQuery } from './org.dto';

@ApiTags('Projects') @ApiBearerAuth()
@Controller('projects')
export class ProjectsController {
  constructor(private readonly prisma: PrismaService, private readonly scope: ScopeService, private readonly audit: AuditService) {}

  private visibility(user: AuthUser): Prisma.ProjectWhereInput {
    if (user.scope === 'ORGANIZATION') return { companyId: { in: user.companyIds } };
    if (user.scope === 'COMPANY') return { companyId: user.companyId };
    const member = { members: { some: { userId: user.id } } };
    if (user.scope === 'DEPARTMENT') return { companyId: user.companyId, OR: [{ departmentId: user.departmentId ?? '-' }, member] };
    return { companyId: user.companyId, ...member };
  }

  @Get() @AllowExtension() @RequirePermissions('projects.view')
  async list(@CurrentUser() user: AuthUser, @Query() q: ProjectQuery) {
    if (q.companyId) this.scope.assertCompany(user, q.companyId);
    const where: Prisma.ProjectWhereInput = {
      deletedAt: null, AND: [this.visibility(user), q.mine === 'true' ? { members: { some: { userId: user.id } } } : {}],
      ...(q.companyId ? { companyId: q.companyId } : {}), status: q.status,
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { code: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const { skip, take } = paging(q);
    const [rows, total] = await Promise.all([
      this.prisma.project.findMany({ where, skip, take, orderBy: orderBy(q, ['name', 'code', 'createdAt', 'status'] as const, { createdAt: 'desc' }), include: { company: { select: { id: true, name: true } }, department: { select: { id: true, name: true } }, _count: { select: { members: true } } } }),
      this.prisma.project.count({ where }),
    ]);
    return paged(rows, total, q);
  }

  @Get(':id') @RequirePermissions('projects.view')
  async get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    await this.scope.assertProject(user, id);
    const project = await this.prisma.project.findUniqueOrThrow({ where: { id }, include: { company: { select: { id: true, name: true } }, department: { select: { id: true, name: true } }, members: { include: { user: { select: { id: true, fullName: true, jobTitle: true, email: true } } } } } });
    const [downloads, generations, assets, licenses, favorites, usage] = await Promise.all([
      this.prisma.downloadRequest.count({ where: { projectId: id } }),
      this.prisma.generationJob.count({ where: { projectId: id } }),
      this.prisma.asset.count({ where: { projectId: id, deletedAt: null } }),
      this.prisma.assetLicense.count({ where: { projectId: id } }),
      this.prisma.favorite.count({ where: { projectId: id, userId: user.id } }),
      this.prisma.usageRecord.aggregate({ where: { projectId: id, success: true }, _sum: { credits: true } }),
    ]);
    return { ...project, stats: { downloads, generations, assets, licenses, myCollectionItems: favorites, creditsUsed: usage._sum.credits ?? 0 } };
  }

  private async validate(user: AuthUser, dto: ProjectDto) {
    this.scope.assertCompany(user, dto.companyId);
    if (user.scope === 'SELF') throw new AppError(403, 'FORBIDDEN', 'Insufficient scope');
    if (user.scope === 'DEPARTMENT' && dto.departmentId !== user.departmentId) throw new AppError(403, 'FORBIDDEN', 'You can only manage projects of your own department');
    if (dto.departmentId && !(await this.prisma.department.count({ where: { id: dto.departmentId, companyId: dto.companyId, deletedAt: null } }))) throw new AppError(400, 'VALIDATION_ERROR', 'The department does not belong to the selected company');
    if (dto.startDate && dto.endDate && new Date(dto.endDate) < new Date(dto.startDate)) throw new AppError(400, 'VALIDATION_ERROR', 'End date must be after start date');
  }

  /** Project members must belong to the project's company — projects never cross legal entities. */
  private async validMembers(companyId: string, userIds: string[]) {
    const users = await this.prisma.user.findMany({ where: { id: { in: userIds }, companyId, deletedAt: null }, select: { id: true } });
    if (users.length !== new Set(userIds).size) throw new AppError(400, 'VALIDATION_ERROR', 'All project members must be employees of the project\'s company');
    return users.map((u) => u.id);
  }

  @Post() @RequirePermissions('projects.manage')
  async create(@CurrentUser() user: AuthUser, @Body() dto: ProjectDto, @ReqMeta() meta: RequestMeta) {
    await this.validate(user, dto);
    const { memberIds, ...data } = dto;
    const members = await this.validMembers(dto.companyId, [...new Set([...(memberIds ?? []), ...(user.companyId === dto.companyId ? [user.id] : [])])]);
    const project = await this.prisma.project.create({ data: { ...data, startDate: dto.startDate ? new Date(dto.startDate) : undefined, endDate: dto.endDate ? new Date(dto.endDate) : undefined, createdById: user.id, members: { create: members.map((userId) => ({ userId, role: userId === user.id ? 'lead' : 'member' })) } } });
    await this.audit.log({ action: 'project.created', actor: user, companyId: project.companyId, targetType: 'Project', targetId: project.id, changes: dto, meta });
    return project;
  }

  @Patch(':id') @RequirePermissions('projects.manage')
  async update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: ProjectDto, @ReqMeta() meta: RequestMeta) {
    const before = await this.scope.assertProject(user, id);
    if (dto.companyId !== before.companyId) throw new AppError(400, 'VALIDATION_ERROR', 'A project cannot be moved to another company');
    await this.validate(user, dto);
    const { memberIds: _m, companyId: _c, ...data } = dto;
    const project = await this.prisma.project.update({ where: { id }, data: { ...data, startDate: dto.startDate ? new Date(dto.startDate) : undefined, endDate: dto.endDate ? new Date(dto.endDate) : undefined } });
    await this.audit.log({ action: 'project.updated', actor: user, companyId: project.companyId, targetType: 'Project', targetId: id, changes: dto, meta });
    return project;
  }

  @Put(':id/members') @RequirePermissions('projects.manage')
  async members(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: MembersDto, @ReqMeta() meta: RequestMeta) {
    const project = await this.scope.assertProject(user, id);
    if (user.scope === 'SELF') throw new AppError(403, 'FORBIDDEN', 'Insufficient scope');
    const ids = await this.validMembers(project.companyId, dto.userIds);
    await this.prisma.$transaction([
      this.prisma.projectMember.deleteMany({ where: { projectId: id, userId: { notIn: ids } } }),
      this.prisma.projectMember.createMany({ data: ids.map((userId) => ({ projectId: id, userId })), skipDuplicates: true }),
    ]);
    await this.audit.log({ action: 'project.members_updated', actor: user, companyId: project.companyId, targetType: 'Project', targetId: id, changes: dto, meta });
    return this.get(user, id);
  }

  @Delete(':id') @HttpCode(204) @RequirePermissions('projects.manage')
  async remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @ReqMeta() meta: RequestMeta) {
    const project = await this.scope.assertProject(user, id);
    if (user.scope === 'SELF') throw new AppError(403, 'FORBIDDEN', 'Insufficient scope');
    await this.prisma.project.update({ where: { id }, data: { deletedAt: new Date(), status: 'ARCHIVED', code: `${project.code}-del-${Date.now().toString(36)}` } });
    await this.audit.log({ action: 'project.archived', actor: user, companyId: project.companyId, targetType: 'Project', targetId: id, meta });
  }
}
