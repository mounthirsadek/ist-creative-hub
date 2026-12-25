import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApprovalRequest } from '@prisma/client';
import { IsInt, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { ApprovalOutcome, ApprovalsService } from '../approvals/approvals.service';
import { AuthUser } from '../common/auth-user';
import { CurrentUser, RequireAnyPermission } from '../common/decorators';
import { AppError } from '../common/http';
import { paged, PageQuery, paging } from '../common/pagination';
import { PrismaService } from '../common/prisma.service';
import { ScopeService } from '../common/scope.service';
import { CreditsService } from './credits.service';

class CreditRequestDto {
  @IsInt() @Min(1) @Max(1_000_000) amount: number;
  @IsString() @MinLength(5) @MaxLength(500) justification: string;
}

/** Balances are set on the user account itself (`POST /users`, `PATCH /users/:id`); this controller reads them. */
@ApiTags('Credits') @ApiBearerAuth()
@Controller('credits')
export class CreditsController {
  constructor(private readonly credits: CreditsService, private readonly prisma: PrismaService, private readonly scope: ScopeService, private readonly approvals: ApprovalsService) {
    this.approvals.registerHandler('CREDIT_ALLOCATION', (request, outcome, actor) => this.onCreditRequestDecided(request, outcome, actor));
  }

  @Get('me')
  @ApiOperation({ summary: 'My credits (an internal allocation, not the provider balance)' })
  me(@CurrentUser() user: AuthUser) {
    return this.credits.summary(user.id);
  }

  @Get('users/:userId/transactions') @RequireAnyPermission('credits.view', 'credits.manage')
  @ApiOperation({ summary: 'Credit history of a user account' })
  async transactions(@CurrentUser() user: AuthUser, @Param('userId') userId: string, @Query() q: PageQuery) {
    await this.scope.loadUser(user, userId);
    const where = { account: { ownerType: 'USER' as const, ownerId: userId } };
    const { skip, take } = paging(q);
    const [data, total] = await Promise.all([
      this.prisma.creditTransaction.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
      this.prisma.creditTransaction.count({ where }),
    ]);
    return paged(data, total, q);
  }

  @Post('requests')
  @ApiOperation({ summary: 'Ask for more credits — someone who manages credits decides' })
  async request(@CurrentUser() user: AuthUser, @Body() dto: CreditRequestDto) {
    const ctx = { organizationId: user.organizationId, companyId: user.companyId, userId: user.id, creditCost: dto.amount };
    const { required, rule } = await this.approvals.evaluate('CREDIT_ALLOCATION', ctx);
    if (!required) throw new AppError(409, 'RULE_MISCONFIGURED', 'Additional credits cannot be approved automatically. Ask an administrator to review the approval rules.');
    return this.approvals.create({
      type: 'CREDIT_ALLOCATION', ctx, rule, subjectType: 'User', subjectId: user.id,
      title: `${user.fullName} requests ${dto.amount} additional credits`, summary: dto.justification, payload: { amount: dto.amount },
    });
  }

  private async onCreditRequestDecided(request: ApprovalRequest, outcome: ApprovalOutcome, actor: AuthUser | null) {
    if (outcome !== 'APPROVED') return;
    // Requests submitted before 1.2 may still carry an expiry.
    const { amount, validDays } = request.payload as { amount: number; validDays?: number };
    const account = await this.credits.ensureAccount(request.organizationId, request.requesterId);
    await this.credits.allocate(account.id, amount, actor?.id ?? null, `Approved additional credits (request ${request.id})`, {
      expiresAt: validDays ? new Date(Date.now() + validDays * 86_400_000) : undefined, referenceType: 'ApprovalRequest', referenceId: request.id,
    });
    await this.approvals.complete(request.id);
  }
}
