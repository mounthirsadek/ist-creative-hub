import { collectDefaultMetrics, Counter, Histogram, Registry } from 'prom-client';

export const registry = new Registry();
collectDefaultMetrics({ register: registry });

export const httpDuration = new Histogram({
  name: 'ich_http_request_duration_seconds',
  help: 'HTTP request duration',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.01, 0.05, 0.1, 0.3, 1, 3, 10],
  registers: [registry],
});

export const providerCalls = new Counter({
  name: 'ich_provider_api_calls_total',
  help: 'Outbound provider API calls',
  labelNames: ['provider', 'operation', 'outcome'],
  registers: [registry],
});

export const jobsProcessed = new Counter({
  name: 'ich_jobs_processed_total',
  help: 'Background jobs processed',
  labelNames: ['queue', 'outcome'],
  registers: [registry],
});

export const creditEvents = new Counter({
  name: 'ich_credit_events_total',
  help: 'Credit ledger events',
  labelNames: ['type'],
  registers: [registry],
});
