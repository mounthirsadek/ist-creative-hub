import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import { jobsProcessed } from '../common/metrics';
import { loadEnv } from '../config/env';

export type JobHandler<T = any> = (data: T) => Promise<void>;
export interface AddOptions {
  delayMs?: number;
  /** Deduplication id: adding the same jobId twice is a no-op while the first is pending. */
  jobId?: string;
}

const QUEUE_NAME = 'ich-jobs';

/**
 * Thin job-queue abstraction.
 *  - `bullmq` driver: durable Redis queue; jobs are consumed by the worker process (or the API when RUN_WORKER_IN_API=true).
 *  - `inline` driver: in-process timers, used by automated tests and single-process development.
 * Jobs are added with attempts=1 on purpose: handlers that call paid provider endpoints must never be
 * retried automatically. Handlers implement their own safe, idempotent continuation (e.g. status polling).
 */
@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly env = loadEnv();
  private readonly logger = new Logger('Queue');
  private readonly handlers = new Map<string, JobHandler>();
  private queue?: Queue;
  private worker?: Worker;
  private connections: Redis[] = [];
  private timers = new Set<NodeJS.Timeout>();
  private inFlight = new Set<Promise<void>>();
  private closed = false;

  register<T>(name: string, handler: JobHandler<T>) {
    this.handlers.set(name, handler);
  }

  private connection() {
    const c = new Redis(this.env.REDIS_URL, { maxRetriesPerRequest: null });
    c.on('error', () => undefined);
    this.connections.push(c);
    return c;
  }

  async add<T>(name: string, data: T, opts: AddOptions = {}) {
    if (this.closed) return;
    if (this.env.QUEUE_DRIVER === 'inline') {
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        const p = this.run(name, data).finally(() => this.inFlight.delete(p));
        this.inFlight.add(p);
      }, opts.delayMs ?? 0);
      this.timers.add(timer);
      return;
    }
    this.queue ??= new Queue(QUEUE_NAME, { connection: this.connection() });
    await this.queue.add(name, data as object, {
      delay: opts.delayMs,
      jobId: opts.jobId,
      attempts: 1,
      removeOnComplete: { age: 3600, count: 1000 },
      removeOnFail: { age: 7 * 86400 },
    });
  }

  private async run(name: string, data: unknown) {
    const handler = this.handlers.get(name);
    if (!handler) {
      this.logger.error(`No handler registered for job "${name}"`);
      return;
    }
    try {
      await handler(data);
      jobsProcessed.inc({ queue: name, outcome: 'ok' });
    } catch (err) {
      jobsProcessed.inc({ queue: name, outcome: 'error' });
      this.logger.error({ msg: 'job failed', job: name, error: (err as Error).message });
    }
  }

  /** Starts consuming jobs (worker process). */
  startWorker(concurrency = 5) {
    if (this.env.QUEUE_DRIVER !== 'bullmq' || this.worker) return;
    this.worker = new Worker(QUEUE_NAME, async (job) => this.run(job.name, job.data), { connection: this.connection(), concurrency });
    this.worker.on('error', (err) => this.logger.error(`Worker error: ${err.message}`));
    this.logger.log(`Worker consuming "${QUEUE_NAME}" with concurrency ${concurrency}`);
  }

  async stats() {
    if (this.env.QUEUE_DRIVER === 'inline') return { driver: 'inline', waiting: this.timers.size, active: this.inFlight.size };
    this.queue ??= new Queue(QUEUE_NAME, { connection: this.connection() });
    const counts = await this.queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
    return { driver: 'bullmq', ...counts };
  }

  /** Test helper: waits until all inline jobs (including delayed ones up to `maxMs`) have finished. */
  async drain(maxMs = 10_000) {
    const start = Date.now();
    while ((this.timers.size || this.inFlight.size) && Date.now() - start < maxMs) {
      await Promise.all([...this.inFlight]);
      await new Promise((r) => setTimeout(r, 20));
    }
  }

  async onModuleDestroy() {
    this.closed = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    await Promise.allSettled([...this.inFlight]);
    await this.worker?.close();
    await this.queue?.close();
    for (const c of this.connections) c.disconnect();
  }
}
