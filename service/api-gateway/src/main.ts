import express, { type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import httpProxy from 'http-proxy';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const app = express();
const proxy = httpProxy.createProxyServer({ xfwd: true, changeOrigin: true });
const issuer = required('JWT_ISSUER');
const audience = required('JWT_AUDIENCE');
const jwksUrl = new URL(required('JWT_JWKS_URL'));
if (process.env.NODE_ENV === 'production' && jwksUrl.protocol !== 'https:') {
  throw new Error('JWT_JWKS_URL must use HTTPS in production');
}
const jwks = createRemoteJWKSet(jwksUrl, { timeoutDuration: 2_000, cooldownDuration: 5_000, cacheMaxAge: 5 * 60_000 });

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
    try {
      await jwtVerify(token, jwks, { issuer, audience, algorithms: ['RS256', 'ES256'] });
    } catch {
      return response.status(401).setHeader('www-authenticate', 'Bearer error="invalid_token"').json(problem(401, 'INVALID_TOKEN', 'Bearer token is invalid or expired.', correlationId));
    }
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
  for (const header of ['x-user-id', 'x-user-roles', 'x-user-permissions', 'x-data-scopes']) delete request.headers[header];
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

  if (path.startsWith('/api/v1/availability/')) return true;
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

function routeTarget(path: string): string | undefined {
  if (path === '/.well-known/jwks.json' || path.startsWith('/api/v1/auth/') || path.startsWith('/api/v1/internal/auth/') || [
    '/api/v1/admin/users',
    '/api/v1/admin/roles',
    '/api/v1/admin/permissions',
    '/api/v1/admin/sessions',
    '/api/v1/admin/identity-audit-logs',
  ].some((prefix) => matchesPath(prefix, path))) return process.env.IDENTITY_SERVICE_URL ?? 'http://localhost:8081';
  if (path.startsWith('/api/v1/patients')) return process.env.CONSUMER_SERVICE_URL ?? 'http://localhost:8082';
  if (path.startsWith('/api/v1/provider')) return process.env.PROVIDER_SERVICE_URL;
  if (path.startsWith('/api/v1/availability') || path.startsWith('/api/v1/appointments') ||
    /^\/api\/v1\/doctors\/[^/]+\/operational-status$/.test(path) || [
    '/api/v1/queue',
    '/api/v1/admin/booking-policy',
    '/api/v1/admin/queue-policy',
    '/api/v1/admin/scheduling-audit-logs',
  ].some((prefix) => matchesPath(prefix, path))) return process.env.SCHEDULING_SERVICE_URL;
  if (path.startsWith('/api/v1/clinical')) return process.env.CLINICAL_SERVICE_URL;
  if ([
    '/api/v1/reminders',
    '/api/v1/notifications',
    '/api/v1/notification-preferences',
    '/api/v1/admin/notification-',
    '/api/v1/admin/reminder-',
  ].some((prefix) => prefix.endsWith('-') ? path.startsWith(prefix) : matchesPath(prefix, path))) return process.env.REMINDER_SERVICE_URL;
  return undefined;
}

function matchesPath(prefix: string, path: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

function problem(status: number, code: string, detail: string, traceId: string) {
  return { type: `https://medibook.invalid/problems/${code.toLowerCase()}`, title: status === 401 ? 'Unauthorized' : status === 404 ? 'Not Found' : 'Service Unavailable', status, detail, code, traceId };
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}
