export function routeTarget(path: string): string | undefined {
  if (path === '/.well-known/jwks.json' || matchesPath('/api/v1/auth', path) || matchesPath('/api/v1/internal/auth', path) || [
    '/api/v1/admin/users',
    '/api/v1/admin/roles',
    '/api/v1/admin/permissions',
    '/api/v1/admin/sessions',
    '/api/v1/admin/identity-audit-logs',
  ].some((prefix) => matchesPath(prefix, path))) return process.env.IDENTITY_SERVICE_URL ?? 'http://localhost:8081';
  if ([
    '/api/v1/patients',
    '/api/v1/internal/patients',
    '/api/v1/statistics/patients',
  ].some((prefix) => matchesPath(prefix, path))) return process.env.CONSUMER_SERVICE_URL ?? 'http://localhost:8082';
  if ([
    '/api/v1/provider',
    '/api/v1/internal/doctors',
  ].some((prefix) => matchesPath(prefix, path))) return process.env.PROVIDER_SERVICE_URL ?? 'http://localhost:8083';
  if ([
    '/api/v1/affected-appointments',
    '/api/v1/appointments',
    '/api/v1/check-ins',
    '/api/v1/doctors',
    '/api/v1/queue-tickets',
    '/api/v1/queue-transfer-histories',
    '/api/v1/slot-reservations',
    '/api/v1/slots',
    '/api/v1/statistics/appointments',
    '/api/v1/statistics/queues',
    '/api/v1/walk-ins',
  ].some((prefix) => matchesPath(prefix, path)) || [
    '/api/v1/admin/booking-policy',
    '/api/v1/admin/queue-policy',
    '/api/v1/admin/scheduling-audit-logs',
  ].some((prefix) => matchesPath(prefix, path))) return process.env.SCHEDULING_SERVICE_URL ?? 'http://localhost:8084';
  if (matchesPath('/api/v1/clinical', path) || matchesPath('/api/v1/statistics/clinical', path)) {
    return process.env.CLINICAL_SERVICE_URL ?? 'http://localhost:8085';
  }
  if ([
    '/api/v1/notifications',
    '/api/v1/notification-preferences',
    '/api/v1/realtime',
    '/api/v1/admin/notification-',
  ].some((prefix) => prefix.endsWith('-') ? path.startsWith(prefix) : matchesPath(prefix, path))) {
    return process.env.REMINDER_SERVICE_URL ?? 'http://localhost:8086';
  }
  return undefined;
}

function matchesPath(prefix: string, path: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}
