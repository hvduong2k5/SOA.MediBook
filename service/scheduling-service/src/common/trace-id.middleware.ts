import { Injectable, NestMiddleware } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { runWithCorrelation } from './request-context';

/** Correlation ids other services accept (the pattern Provider applies to X-Correlation-Id). */
const CORRELATION_ID = /^[A-Za-z0-9._-]{1,120}$/;

/**
 * Propagates or generates `x-trace-id` for every request so RFC 9457 errors always include traceId.
 * `x-correlation-id`, when valid, is kept as the correlationId of the events the request writes to the outbox;
 * without it the trace id is used (as Clinical and Consumer do). Both headers are echoed.
 */
@Injectable()
export class TraceIdMiddleware implements NestMiddleware {
  use(req: Request & { traceId?: string }, res: Response, next: NextFunction): void {
    const incoming = req.headers['x-trace-id'] ?? req.headers['x-request-id'];
    const traceId = typeof incoming === 'string' && incoming.trim().length > 0
      ? incoming.trim()
      : randomUUID();
    const incomingCorrelation = req.headers['x-correlation-id'];
    const correlationId =
      typeof incomingCorrelation === 'string' && CORRELATION_ID.test(incomingCorrelation.trim())
        ? incomingCorrelation.trim()
        : traceId;
    req.traceId = traceId;
    res.setHeader('x-trace-id', traceId);
    res.setHeader('x-correlation-id', correlationId);
    runWithCorrelation(correlationId, next);
  }
}
