import './tracing';
import { NestFactory } from '@nestjs/core';
import { SchedulerService } from './admin/scheduler.service';
import { AppModule } from './app.module';
import { configureApp, setupSwagger } from './bootstrap';
import { JsonLogger } from './common/logger';
import { loadEnv } from './config/env';
import { QueueService } from './queue/queue.service';

async function main() {
  const env = loadEnv();
  const app = await NestFactory.create(AppModule, { logger: new JsonLogger(), bodyParser: false });
  configureApp(app);
  setupSwagger(app);
  if (env.RUN_WORKER_IN_API || env.QUEUE_DRIVER === 'inline') {
    // Single-process mode (development / very small installs): the API also consumes jobs and runs the scheduler.
    app.get(QueueService).startWorker();
    SchedulerService.enabled = true;
  }
  await app.listen(env.PORT, '0.0.0.0');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
