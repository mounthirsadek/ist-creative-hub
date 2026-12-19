import { RoleScope } from '@prisma/client';

/** Authenticated principal attached to every request after the JWT guard runs. */
export interface AuthUser {
  id: string;
  organizationId: string;
  companyId: string;
  departmentId: string | null;
  email: string;
  fullName: string;
  roleKeys: string[];
  permissions: Set<string>;
  /** Widest data scope granted by any of the user's roles. */
  scope: RoleScope;
  /** Companies the user may see: all companies of the organization for ORGANIZATION scope, else own company. */
  companyIds: string[];
}
