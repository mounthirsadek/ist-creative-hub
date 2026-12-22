import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ANY_PERMISSIONS_KEY, EXTENSION_ALLOWED, IS_PUBLIC, PERMISSIONS_KEY } from './decorators';
import { AuthUser } from './auth-user';
import { PrismaService } from './prisma.service';
import { SCOPE_RANK } from './permissions';
import { AuditService } from './audit.service';
import { RoleScope } from '@prisma/client';

@Injectable()
export class PrincipalService {
  constructor(private readonly prisma: PrismaService) {}

  /** Loads the live principal from the database. Returns null when the account may not use the application. */
  async load(userId: string, tokenVersion?: number): Promise<AuthUser | null> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      include: { roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } } },
    });
    if (!user || user.status !== 'ACTIVE') return null;
    if (tokenVersion !== undefined && user.tokenVersion !== tokenVersion) return null;
    const permissions = new Set<string>();
    let scope: RoleScope = 'SELF';
    for (const ur of user.roles) {
      if (SCOPE_RANK[ur.role.scope] > SCOPE_RANK[scope]) scope = ur.role.scope;
      for (const rp of ur.role.permissions) permissions.add(rp.permission.key);
    }
    const companyIds =
      scope === 'ORGANIZATION'
        ? (await this.prisma.company.findMany({ where: { organizationId: user.organizationId, deletedAt: null }, select: { id: true } })).map((c) => c.id)
        : [user.companyId];
    return {
      id: user.id,
      organizationId: user.organizationId,
      companyId: user.companyId,
      departmentId: user.departmentId,
      email: user.email,
      fullName: user.fullName,
      roleKeys: user.roles.map((r) => r.role.key),
      permissions,
      scope,
      companyIds,
    };
  }
}

/**
 * Validates the short-lived access token AND re-checks the account on every request,
 * so suspension / deactivation / role changes take effect immediately.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly principals: PrincipalService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Authentication required');
    let payload: { sub: string; tv: number; typ?: string; client?: string };
    try {
      payload = await this.jwt.verifyAsync(header.slice(7));
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
    if (payload.typ !== 'access') throw new UnauthorizedException('Invalid token type');
    if (payload.client === 'extension' && !this.reflector.getAllAndOverride<boolean>(EXTENSION_ALLOWED, [ctx.getHandler(), ctx.getClass()])) {
      throw new ForbiddenException('This action is not available from the browser extension. Open IST Creative Hub instead.');
    }
    const principal = await this.principals.load(payload.sub, payload.tv);
    if (!principal) throw new UnauthorizedException('Account is not active or the session was revoked');
    req.user = principal;
    return true;
  }
}

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const all = this.reflector.getAllAndMerge<string[]>(PERMISSIONS_KEY, targets) ?? [];
    const any = this.reflector.getAllAndOverride<string[]>(ANY_PERMISSIONS_KEY, targets) ?? [];
    if (!all.length && !any.length) return true;
    const req = ctx.switchToHttp().getRequest();
    const user: AuthUser | undefined = req.user;
    if (!user) throw new UnauthorizedException('Authentication required');
    const ok = all.every((p) => user.permissions.has(p)) && (!any.length || any.some((p) => user.permissions.has(p)));
    if (!ok) {
      await this.audit.log({
        action: 'security.permission_denied',
        actor: user,
        result: 'DENIED',
        changes: { method: req.method, path: req.route?.path ?? req.path, required: all, anyOf: any },
        meta: { requestId: req.requestId, ip: req.ip, userAgent: req.headers['user-agent'] },
      });
      throw new ForbiddenException('You do not have permission to perform this action');
    }
    return true;
  }
}
