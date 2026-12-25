import { Injectable } from '@nestjs/common';
import { UsageType } from '@prisma/client';
import { AppError } from '../common/http';
import { PrismaService } from '../common/prisma.service';

/** Daily and monthly download limits set on the user account. */
@Injectable()
export class LimitsService {
  constructor(private readonly prisma: PrismaService) {}

  async assertDownloadAllowed(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { dailyDownloadLimit: true, monthlyDownloadLimit: true } });
    const now = new Date();
    const count = (since: Date) => this.prisma.downloadRequest.count({ where: { userId, createdAt: { gte: since }, status: { notIn: ['REJECTED', 'CANCELLED', 'FAILED', 'EXPIRED'] } } });
    if (user?.dailyDownloadLimit != null && (await count(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())))) >= user.dailyDownloadLimit) {
      throw new AppError(429, 'DAILY_DOWNLOAD_LIMIT_REACHED', `Your daily download limit (${user.dailyDownloadLimit}) has been reached.`);
    }
    if (user?.monthlyDownloadLimit != null && (await count(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)))) >= user.monthlyDownloadLimit) {
      throw new AppError(429, 'MONTHLY_DOWNLOAD_LIMIT_REACHED', `Your monthly download limit (${user.monthlyDownloadLimit}) has been reached.`);
    }
  }
}

export const USAGE_FOR_GENERATION: Record<string, UsageType> = {
  TEXT_TO_IMAGE: 'AI_IMAGE', IMAGE_TO_IMAGE: 'AI_IMAGE', TEXT_TO_VIDEO: 'AI_VIDEO', IMAGE_TO_VIDEO: 'AI_VIDEO', UPSCALE: 'UPSCALE',
  REMOVE_BACKGROUND: 'REMOVE_BACKGROUND', EXPAND: 'IMAGE_EDIT', EDIT: 'IMAGE_EDIT', PROMPT_ENHANCE: 'PROMPT_ENHANCE',
};
