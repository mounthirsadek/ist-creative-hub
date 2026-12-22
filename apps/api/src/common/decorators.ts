import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import { PermissionKey } from './permissions';

export const IS_PUBLIC = 'isPublic';
/** Marks a route as not requiring authentication. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const EXTENSION_ALLOWED = 'extensionAllowed';
/** Opens a route to browser-extension sessions. Every other route refuses them, whatever the employee's role. */
export const AllowExtension = () => SetMetadata(EXTENSION_ALLOWED, true);

export const PERMISSIONS_KEY = 'requiredPermissions';
/** All listed permissions are required. Enforced by PermissionsGuard on the backend. */
export const RequirePermissions = (...keys: PermissionKey[]) => SetMetadata(PERMISSIONS_KEY, keys);

export const ANY_PERMISSIONS_KEY = 'anyPermissions';
/** At least one of the listed permissions is required. */
export const RequireAnyPermission = (...keys: PermissionKey[]) => SetMetadata(ANY_PERMISSIONS_KEY, keys);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().user);

export interface RequestMeta {
  requestId: string;
  ip?: string;
  userAgent?: string;
}
export const ReqMeta = createParamDecorator((_: unknown, ctx: ExecutionContext): RequestMeta => {
  const req = ctx.switchToHttp().getRequest();
  return { requestId: req.requestId, ip: req.ip, userAgent: req.headers['user-agent'] };
});
