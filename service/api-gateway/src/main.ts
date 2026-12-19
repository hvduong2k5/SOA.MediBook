import express, { type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import httpProxy from 'http-proxy';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import pino from 'pino';
import { matchesPath, routeTarget } from './route-target';
import { FixedWindowRateLimiter, GatewayRateLimiter } from './rate-limiter';
import { problemBody, sendProblem } from './problem-details';
import { isAllowedOrigin, parseCorsOrigins } from './cors';
import { applySecurityHeaders } from './security-headers';
import { stripClientSuppliedHeaders } from './header-hygiene';
import { SseConnectionLimiter } from './sse-connection-limiter';

const app = express();
const proxy = httpProxy.createProxyServer({ xfwd: true, changeOrigin: true });
const issuer = required('JWT_ISSUER');
const audience = required('JWT_AUDIENCE');
const jwksUrl = new URL(required('JWT_JWKS_URL'));
if (process.env.NODE_ENV === 'production' && jwksUrl.protocol !== 'https:') {
  throw new Error('JWT_JWKS_URL must use HTTPS in production');
}
const jwks = createRemoteJWKSet(jwksUrl, { timeoutDuration: 2_000, cooldownDuration: positiveInteger('JWT_JWKS_COOLDOWN_MS', 5_000), cacheMaxAge: 5 * 60_000 });
const gatewayRateLimiter = new GatewayRateLimiter(
  new FixedWindowRateLimiter(
    positiveInteger('GATEWAY_RATE_LIMIT_MAX_REQUESTS', 120),
    positiveInteger('GATEWAY_RATE_LIMIT_WINDOW_MS', 60_000),
  ),
  new FixedWindowRateLimiter(
    positiveInteger('GATEWAY_AUTH_RATE_LIMIT_MAX_REQUESTS', 10),
    positiveInteger('GATEWAY_AUTH_RATE_LIMIT_WINDOW_MS', 60_000),
  ),
);
const corsOrigins = parseCorsOrigins(process.env.GATEWAY_CORS_ORIGINS);
const sseConnectionLimiter = new SseConnectionLimiter(
  nonNegativeInteger('GATEWAY_SSE_MAX_CONNECTIONS', 1000),
);
const shutdownTimeoutMs = positiveInteger('GATEWAY_SHUTDOWN_TIMEOUT_MS', 10_000);
const isProduction = process.env.NODE_ENV === 'production';
const logger = pino({ level: process.env.GATEWAY_LOG_LEVEL ?? 'info', base: undefined });
let shuttingDown = false;

proxy.on('proxyRes', (proxyResponse, request) => {
  applySecurityHeaders((name, value) => { proxyResponse.headers[name] = value; }, isProduction);
  if (request.method === 'GET' && request.url?.split('?')[0] === '/api/v1/realtime/stream') {
    proxyResponse.headers['x-accel-buffering'] = 'no';
    proxyResponse.headers['cache-control'] = 'no-cache';
  }
});

app.disable('x-powered-by');

app.use((request: Request, response: Response, next: () => void) => {
  const correlationId = request.header('x-correlation-id') || request.header('x-request-id') || randomUUID();
  request.headers['x-correlation-id'] = correlationId;
  response.setHeader('x-correlation-id', correlationId);
  applySecurityHeaders((name, value) => response.setHeader(name, value), isProduction);
  stripClientSuppliedHeaders(request.headers);
  next();
});

app.use((request: Request, response: Response, next: () => void) => {
  const startedAt = performance.now();
  response.on('finish', () => {
    logger.info({
      correlationId: String(request.headers['x-correlation-id'] ?? 'unavailable'),
      method: request.method,
      path: request.path,
      status: response.statusCode,
      durationMs: Math.round(performance.now() - startedAt),
    }, 'request completed');
  });
  next();
});

app.use((request: Request, response: Response, next: () => void) => {
  const origin = request.header('origin');
  if (!origin) return next();
  const isPreflight = request.method === 'OPTIONS'
    && request.headers['access-control-request-method'] !== undefined;
  if (isAllowedOrigin(origin, corsOrigins)) {
    response.setHeader('access-control-allow-origin', origin);
    if (isPreflight) {
      response.setHeader('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD');
      response.setHeader(
        'access-control-allow-headers',
        request.header('access-control-request-headers') ?? 'Authorization, Content-Type, Idempotency-Key, X-Correlation-Id',
      );
      response.setHeader('access-control-max-age', '86400');
      response.setHeader('vary', 'Origin, Access-Control-Request-Headers, Access-Control-Request-Method');
      return response.status(204).end();
    }
    response.setHeader('access-control-expose-headers', 'X-Correlation-Id, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After');
    response.setHeader('vary', 'Origin');
    return next();
  }
  if (isPreflight) {
    // Disallowed origin: terminate preflight without Access-Control-Allow-Origin so the browser blocks it.
    response.setHeader('vary', 'Origin, Access-Control-Request-Headers, Access-Control-Request-Method');
    return response.status(204).end();
  }
  return next();
});

app.get('/health', (_request, response) => response.json({ status: 'ok' }));
app.get('/ready', (request, response) => {
  if (shuttingDown) {
    const traceId = String(request.headers['x-correlation-id'] ?? randomUUID());
    return sendProblem(response, 503, 'NOT_READY', 'Gateway is shutting down.', traceId);
  }
  return response.json({ status: 'ready' });
});

app.use(async (request: Request, response: Response) => {
  const correlationId = request.header('x-correlation-id') || request.header('x-request-id') || randomUUID();
  request.headers['x-correlation-id'] = correlationId;
  response.setHeader('x-correlation-id', correlationId);
  const target = routeTarget(request.path);
  if (!target) return sendProblem(response, 404, 'NOT_FOUND', 'Route not found.', correlationId);
  let authenticatedUserId: string | undefined;
  if (!isPublic(request.method, request.path)) {
    const token = request.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) {
      response.setHeader('www-authenticate', 'Bearer');
      return sendProblem(response, 401, 'UNAUTHENTICATED', 'Bearer token required.', correlationId);
    }
    try {
      const verified = await jwtVerify(token, jwks, { issuer, audience, algorithms: ['RS256'] });
      if (typeof verified.payload.sub === 'string' && verified.payload.sub) {
        authenticatedUserId = verified.payload.sub;
      }
    } catch {
      response.setHeader('www-authenticate', 'Bearer error="invalid_token"');
      return sendProblem(response, 401, 'INVALID_TOKEN', 'Bearer token is invalid or expired.', correlationId);
    }
    try {
      const introspectionToken = required('IDENTITY_INTROSPECTION_TOKEN');
      const identityUrl = process.env.IDENTITY_SERVICE_URL ?? 'http://localhost:8081';
      const check = await fetch(new URL('/api/v1/internal/auth/introspect', identityUrl), {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'x-identity-service-token': introspectionToken, 'x-correlation-id': correlationId },
        signal: AbortSignal.timeout(2_500),
      });
      if (check.status === 401) {
        response.setHeader('www-authenticate', 'Bearer error="invalid_token"');
        return sendProblem(response, 401, 'SESSION_REVOKED', 'Bearer session is no longer active.', correlationId);
      }
      if (!check.ok) throw new Error(`Identity introspection returned ${check.status}`);
    } catch {
      response.setHeader('retry-after', '5');
      return sendProblem(response, 503, 'IDENTITY_UNAVAILABLE', 'Identity session validation is unavailable.', correlationId);
    }
  }
  const rateLimitOutcome = gatewayRateLimiter.consume({
    clientIp: clientAddress(request),
    userId: authenticatedUserId,
    method: request.method,
    path: request.path,
  });
  const rateLimit = rateLimitOutcome.result;
  response.setHeader('x-ratelimit-limit', String(rateLimit.limit));
  response.setHeader('x-ratelimit-remaining', String(rateLimit.remaining));
  response.setHeader('x-ratelimit-reset', String(Math.ceil(rateLimit.resetAt / 1000)));
  if (!rateLimitOutcome.allowed) {
    response.setHeader('retry-after', String(rateLimit.retryAfterSeconds));
    return sendProblem(response, 429, 'RATE_LIMITED', 'Request rate limit exceeded.', correlationId);
  }
  stripClientSuppliedHeaders(request.headers);

  if (request.method === 'GET' && request.path === '/api/v1/realtime/stream') {
    if (!sseConnectionLimiter.tryAcquire()) {
      response.setHeader('retry-after', '5');
      return sendProblem(response, 503, 'SSE_CONNECTION_LIMIT_EXCEEDED', 'Too many realtime connections.', correlationId);
    }
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      sseConnectionLimiter.release();
    };
    response.once('close', release);
    response.once('finish', release);
    // http-proxy only aborts the upstream request on the request's 'aborted'
    // event, which Node does not emit once a GET response is established. Without
    // this, a closed SSE stream kept its upstream connection (and the reminder
    // service's per-user realtime quota) alive until the JWT expired.
    const onProxyReq = (
      proxyReq: import('node:http').ClientRequest,
      _proxyReqRequest: unknown,
      proxyReqResponse: unknown,
    ) => {
      if (proxyReqResponse !== response) return;
      proxy.off('proxyReq', onProxyReq);
      response.once('close', () => {
        if (!response.writableEnded) proxyReq.destroy();
      });
    };
    proxy.on('proxyReq', onProxyReq);
    proxy.web(request, response, { target, proxyTimeout: 0, timeout: 0 });
    return;
  }

  proxy.web(request, response, { target, proxyTimeout: 10_000, timeout: 10_000 });
});

// No automatic retry on upstream error (issue #75): http-proxy has already piped the
// single-use IncomingMessage, so re-calling proxy.web on the same request is unsafe.
// A safe retry would require buffering the request or a custom agent; until that exists
// the gateway surfaces a 503 Problem Details instead of retrying blindly.
proxy.on('error', (error, request, response) => {
  const traceId = String(request.headers['x-correlation-id'] ?? 'unavailable');
  const errorCode = (error as NodeJS.ErrnoException).code;
  logger.error({
    correlationId: traceId,
    method: request.method,
    path: request.url?.split('?')[0],
    ...(errorCode ? { errorCode } : {}),
  }, 'upstream proxy error');
  if ('writeHead' in response && !response.headersSent) {
    response.writeHead(503, { 'content-type': 'application/problem+json', 'retry-after': '5', 'x-correlation-id': traceId });
    response.end(JSON.stringify(problemBody(503, 'DOWNSTREAM_UNAVAILABLE', 'Downstream service is unavailable.', traceId)));
  }
});

const port = Number(process.env.GATEWAY_PORT ?? 8080);
const server = app.listen(port, () => logger.info({ port }, 'API Gateway listening'));

function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal, activeSseConnections: sseConnectionLimiter.activeConnections }, 'gateway shutdown started');
  proxy.close();

  const forceTimer = setTimeout(() => {
    logger.warn({ signal, timeoutMs: shutdownTimeoutMs }, 'gateway shutdown timed out; forcing connections closed');
    server.closeAllConnections();
    setTimeout(() => process.exit(1), 1_000);
  }, shutdownTimeoutMs);

  server.close((error) => {
    clearTimeout(forceTimer);
    if (error) {
      logger.error({ signal }, 'gateway shutdown failed');
      process.exit(1);
    }
    logger.info({ signal }, 'gateway shutdown completed');
    process.exit(0);
  });
  server.closeIdleConnections();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

function isPublic(method: string, path: string): boolean {
  if (method === 'GET' && path === '/.well-known/jwks.json') return true;
  if (method === 'POST' && ['/api/v1/auth/register', '/api/v1/auth/login', '/api/v1/auth/refresh'].includes(path)) return true;
  if (method !== 'GET') return false;

  if (matchesPath('/api/v1/slots/availability', path)) return true;
  const publicCatalogs = [
    '/api/v1/provider/hospitals',
    '/api/v1/provider/branches',
    '/api/v1/provider/specialties',
    '/api/v1/provider/doctors',
    '/api/v1/provider/medical-services',
    '/api/v1/provider/rooms',
    '/api/v1/provider/doctor-schedules',
  ];
  return publicCatalogs.some((prefix) => matchesPath(prefix, path)) &&
    !matchesPath('/api/v1/provider/doctors/me', path);
}

function positiveInteger(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`${name} must be a positive integer`);
  return parsed;
}

function nonNegativeInteger(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) throw new Error(`${name} must be a non-negative integer`);
  return parsed;
}

function clientAddress(request: Request): string {
  if (process.env.GATEWAY_TRUST_PROXY === 'true') {
    const forwarded = request.header('x-forwarded-for')?.split(',')[0]?.trim();
    if (forwarded) return forwarded;
  }
  return request.socket.remoteAddress ?? 'unknown';
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}
