import './tracing';
import { NestFactory } from '@nestjs/core';
import { createServer } from 'http';
import { SchedulerService } from './admin/scheduler.service';
import { AppModule } from './app.module';
import { JsonLogger } from './common/logger';
import { PrismaService } from './common/prisma.service';
import { RedisService } from './common/redis.service';
import { loadEnv } from './config/env';
import { QueueService } from './queue/queue.service';

/** Background worker: consumes the job queue (AI submissions, polling) and runs scheduled maintenance. No public HTTP API. */
async function main() {
  process.env.SERVICE_NAME ??= 'ich-worker';
  loadEnv();
  const app = await NestFactory.createApplicationContext(AppModule, { logger: new JsonLogger() });
  app.enableShutdownHooks();
  SchedulerService.enabled = true;
  app.get(QueueService).startWorker(Number(process.env.WORKER_CONCURRENCY ?? 5));

  // Minimal health endpoint for container orchestration.
  const port = Number(process.env.WORKER_HEALTH_PORT ?? 4001);
  createServer(async (_req, res) => {
    const ok = (await app.get(RedisService).ping()) && (await app.get(PrismaService).$queryRaw`SELECT 1`.then(() => true).catch(() => false));
    res.writeHead(ok ? 200 : 503, { 'content-type': 'application/json' }).end(JSON.stringify({ status: ok ? 'ok' : 'degraded' }));
  }).listen(port, '0.0.0.0');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
