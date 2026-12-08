export function routeTarget(path: string): string | undefined {
  if (path === '/.well-known/jwks.json' || path.startsWith('/api/v1/auth/') || path.startsWith('/api/v1/internal/auth/') || [
    '/api/v1/admin/users',
    '/api/v1/admin/roles',
    '/api/v1/admin/permissions',
    '/api/v1/admin/sessions',
    '/api/v1/admin/identity-audit-logs',
  ].some((prefix) => matchesPath(prefix, path))) return process.env.IDENTITY_SERVICE_URL ?? 'http://localhost:8081';
  if (path.startsWith('/api/v1/patients')) return process.env.CONSUMER_SERVICE_URL ?? 'http://localhost:8082';
  if (path.startsWith('/api/v1/provider')) return process.env.PROVIDER_SERVICE_URL;
  if (matchesPath('/api/v1/affected-appointments', path) || path.startsWith('/api/v1/availability') || path.startsWith('/api/v1/appointments') ||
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
