/** Writes the OpenAPI document to docs/openapi.json without starting the HTTP server:  node dist/cli/export-openapi.js [outfile] */
import { NestFactory } from '@nestjs/core';
import { writeFileSync } from 'fs';
import { AppModule } from '../app.module';
import { buildOpenApi, configureApp } from '../bootstrap';

async function main() {
  const app = await NestFactory.create(AppModule, { logger: false });
  configureApp(app);
  const out = process.argv[2] ?? 'openapi.json';
  writeFileSync(out, JSON.stringify(buildOpenApi(app), null, 2));
  await app.close();
  console.info(`OpenAPI document written to ${out}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
