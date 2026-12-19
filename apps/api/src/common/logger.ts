import { LoggerService } from '@nestjs/common';
import pino from 'pino';

/** Structured JSON logger (pino) with secret redaction. */
export class JsonLogger implements LoggerService {
  private readonly pino = pino({
    level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
    redact: { paths: ['password', 'apiKey', '*.password', '*.apiKey', 'headers.authorization', 'headers.cookie'], censor: '[REDACTED]' },
    base: { service: process.env.SERVICE_NAME ?? 'ich-api' },
  });

  private write(level: 'info' | 'error' | 'warn' | 'debug', message: unknown, context?: string, trace?: string) {
    const payload = typeof message === 'object' && message !== null ? { ...(message as object) } : { msg: String(message) };
    this.pino[level]({ context, ...(trace ? { trace } : {}), ...payload });
  }
  log(message: unknown, context?: string) { this.write('info', message, context); }
  error(message: unknown, trace?: string, context?: string) { this.write('error', message, context, trace); }
  warn(message: unknown, context?: string) { this.write('warn', message, context); }
  debug(message: unknown, context?: string) { this.write('debug', message, context); }
  verbose(message: unknown, context?: string) { this.write('debug', message, context); }
}
