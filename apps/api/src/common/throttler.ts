import { ExecutionContext, Injectable } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerStorage } from '@nestjs/throttler';
import { RedisService } from './redis.service';

interface StorageRecord { totalHits: number; timeToExpire: number; isBlocked: boolean; timeToBlockExpire: number }

/** Redis-backed throttler storage so rate limits hold across horizontally scaled API replicas. */
@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly redis: RedisService) {}

  async increment(key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string): Promise<StorageRecord> {
    const k = `throttle:${throttlerName}:${key}`;
    const script = `
      local hits = redis.call('INCR', KEYS[1])
      if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
      return { hits, redis.call('PTTL', KEYS[1]) }`;
    const [hits, pttl] = (await this.redis.client.eval(script, 1, k, ttl)) as [number, number];
    const isBlocked = hits > limit;
    const seconds = Math.ceil(Math.max(pttl, 0) / 1000);
    return { totalHits: hits, timeToExpire: seconds, isBlocked, timeToBlockExpire: isBlocked ? seconds : 0 };
  }
}

/** Tracks authenticated callers by user id and anonymous callers by IP. */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, any>): Promise<string> {
    return req.user?.id ?? req.ip ?? 'unknown';
  }
  protected override async shouldSkip(context: ExecutionContext): Promise<boolean> {
    const path: string = context.switchToHttp().getRequest().path ?? '';
    return path.startsWith('/health') || path === '/metrics';
  }
}
