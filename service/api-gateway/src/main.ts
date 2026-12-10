import express, { type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import httpProxy from 'http-proxy';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { matchesPath, routeTarget } from './route-target';
import { FixedWindowRateLimiter } from './rate-limiter';

const app = express();
const proxy = httpProxy.createProxyServer({ xfwd: true, changeOrigin: true });
const issuer = required('JWT_ISSUER');
const audience = required('JWT_AUDIENCE');
const jwksUrl = new URL(required('JWT_JWKS_URL'));
if (process.env.NODE_ENV === 'production' && jwksUrl.protocol !== 'https:') {
  throw new Error('JWT_JWKS_URL must use HTTPS in production');
}
const jwks = createRemoteJWKSet(jwksUrl, { timeoutDuration: 2_000, cooldownDuration: positiveInteger('JWT_JWKS_COOLDOWN_MS', 5_000), cacheMaxAge: 5 * 60_000 });
const rateLimiter = new FixedWindowRateLimiter(
  positiveInteger('GATEWAY_RATE_LIMIT_MAX_REQUESTS', 120),
  positiveInteger('GATEWAY_RATE_LIMIT_WINDOW_MS', 60_000),
);

proxy.on('proxyRes', (proxyResponse, request) => {
  if (request.method === 'GET' && request.url?.split('?')[0] === '/api/v1/realtime/stream') {
    proxyResponse.headers['x-accel-buffering'] = 'no';
    proxyResponse.headers['cache-control'] = 'no-cache';
  }
});

app.disable('x-powered-by');
app.get('/health', (_request, response) => response.json({ status: 'ok' }));
app.use(async (request: Request, response: Response) => {
  const correlationId = request.header('x-correlation-id') || request.header('x-request-id') || randomUUID();
  request.headers['x-correlation-id'] = correlationId;
  response.setHeader('x-correlation-id', correlationId);
  const target = routeTarget(request.path);
  if (!target) return response.status(404).json(problem(404, 'NOT_FOUND', 'Route not found.', correlationId));
  if (!isPublic(request.method, request.path)) {
    const token = request.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) return response.status(401).setHeader('www-authenticate', 'Bearer').json(problem(401, 'UNAUTHENTICATED', 'Bearer token required.', correlationId));
    const isLogout = request.method === 'POST' && request.path === '/api/v1/auth/logout';
    try {
      await jwtVerify(token, jwks, { issuer, audience, algorithms: ['RS256'] });
    } catch {
      return response.status(401).setHeader('www-authenticate', 'Bearer error="invalid_token"').json(problem(401, 'INVALID_TOKEN', 'Bearer token is invalid or expired.', correlationId));
    }
    if (!isLogout) {
      try {
        const introspectionToken = required('IDENTITY_INTROSPECTION_TOKEN');
        const identityUrl = process.env.IDENTITY_SERVICE_URL ?? 'http://localhost:8081';
        const check = await fetch(new URL('/api/v1/internal/auth/introspect', identityUrl), {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'x-identity-service-token': introspectionToken, 'x-correlation-id': correlationId },
          signal: AbortSignal.timeout(2_500),
        });
        if (check.status === 401) return response.status(401).setHeader('www-authenticate', 'Bearer error="invalid_token"').json(problem(401, 'SESSION_REVOKED', 'Bearer session is no longer active.', correlationId));
        if (!check.ok) throw new Error(`Identity introspection returned ${check.status}`);
      } catch {
        return response.status(503).setHeader('retry-after', '5').json(problem(503, 'IDENTITY_UNAVAILABLE', 'Identity session validation is unavailable.', correlationId));
      }
    }
  }
  const rateLimit = rateLimiter.consume(clientAddress(request));
  response.setHeader('ratelimit-limit', String(rateLimit.limit));
  response.setHeader('ratelimit-remaining', String(rateLimit.remaining));
  response.setHeader('ratelimit-reset', String(Math.ceil(rateLimit.resetAt / 1000)));
  if (!rateLimit.allowed) {
    response.setHeader('retry-after', String(rateLimit.retryAfterSeconds));
    return response.status(429).json(problem(429, 'RATE_LIMITED', 'Request rate limit exceeded.', correlationId));
  }
  for (const header of ['x-user-id', 'x-user-roles', 'x-user-permissions', 'x-data-scopes']) delete request.headers[header];

  if (request.method === 'GET' && request.path === '/api/v1/realtime/stream') {
    proxy.web(request, response, { target, proxyTimeout: 0, timeout: 0 });
    return;
  }

  proxy.web(request, response, { target, proxyTimeout: 10_000, timeout: 10_000 });
});

proxy.on('error', (_error, request, response) => {
  if ('writeHead' in response && !response.headersSent) {
    const traceId = String(request.headers['x-correlation-id'] ?? 'unavailable');
    response.writeHead(503, { 'content-type': 'application/problem+json', 'retry-after': '5', 'x-correlation-id': traceId });
    response.end(JSON.stringify(problem(503, 'DOWNSTREAM_UNAVAILABLE', 'Downstream service is unavailable.', traceId)));
  }
});

const port = Number(process.env.GATEWAY_PORT ?? 8080);
app.listen(port, () => process.stdout.write(`API Gateway listening on ${port}\n`));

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
  ];
  return publicCatalogs.some((prefix) => matchesPath(prefix, path)) &&
    !matchesPath('/api/v1/provider/doctors/me', path);
}

function problem(status: number, code: string, detail: string, traceId: string) {
  const title = ({ 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 429: 'Too Many Requests', 503: 'Service Unavailable' } as Record<number, string>)[status] ?? 'Internal Server Error';
  return { type: `https://medibook.invalid/problems/${code.toLowerCase()}`, title, status, detail, code, traceId };
}

function positiveInteger(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error(`${name} must be a positive integer`);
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

