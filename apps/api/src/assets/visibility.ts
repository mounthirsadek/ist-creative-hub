import { Prisma } from '@prisma/client';
import { AuthUser } from '../common/auth-user';

/** Library files everyone may use, plus a person's own uploads and outputs. Accounts with wider access see everything. */
export function visibleAssets(user: AuthUser): Prisma.AssetWhereInput {
  return {
    deletedAt: null, companyId: { in: user.companyIds },
    ...(user.scope === 'SELF' ? { OR: [{ kind: { in: ['COMPANY_OWNED', 'BRAND_LOGO', 'INTERNAL_MATERIAL'] } }, { uploadedById: user.id }] } : {}),
  };
}
