export function routeTarget(path: string): string | undefined {
  if (
    path === '/.well-known/jwks.json' ||
    matchesPath('/api/v1/auth', path) ||
    [
      '/api/v1/admin/users',
      '/api/v1/admin/roles',
      '/api/v1/admin/permissions',
      '/api/v1/admin/data-scopes',
      '/api/v1/admin/sessions',
      '/api/v1/admin/identity-audit-logs',
    ].some((prefix) => matchesPath(prefix, path))
  ) {
    return process.env.IDENTITY_SERVICE_URL ?? 'http://localhost:8081';
  }

  if (
    matchesPath('/api/v1/patients', path) ||
    matchesPath('/api/v1/statistics/patients', path)
  ) {
    return process.env.CONSUMER_SERVICE_URL ?? 'http://localhost:8082';
  }

  if (matchesPath('/api/v1/provider', path) || matchesPath('/api/v2/provider', path)) {
    return process.env.PROVIDER_SERVICE_URL ?? 'http://localhost:8083';
  }

  if (
    matchesPath('/api/v1/clinical', path) ||
    matchesPath('/api/v1/statistics/clinical', path)
  ) {
    return process.env.CLINICAL_SERVICE_URL ?? 'http://localhost:8085';
  }

  if (
    matchesPath('/api/v1/notifications', path) ||
    matchesPath('/api/v1/notification-preferences', path) ||
    matchesPath('/api/v1/admin/notification-channels', path) ||
    matchesPath('/api/v1/admin/notification-templates', path) ||
    matchesPath('/api/v1/admin/reminder', path) ||
    matchesPath('/api/v1/admin/notification-delivery-logs', path) ||
    matchesPath('/api/v1/admin/notification-audit-logs', path) ||
    matchesPath('/api/v1/realtime', path)
  ) {
    return process.env.REMINDER_SERVICE_URL ?? 'http://localhost:8086';
  }

  if (
    matchesPath('/api/v1/appointments', path) ||
    matchesPath('/api/v1/affected-appointments', path) ||
    matchesPath('/api/v1/check-ins', path) ||
    matchesPath('/api/v1/walk-ins', path) ||
    matchesPath('/api/v1/queue-tickets', path) ||
    matchesPath('/api/v1/queue-transfer-histories', path) ||
    matchesPath('/api/v1/slots', path) ||
    matchesPath('/api/v1/slot-reservations', path) ||
    /^\/api\/v1\/doctors\/[^/]+\/operational-status$/.test(path) ||
    matchesPath('/api/v1/admin/booking-policy', path) ||
    matchesPath('/api/v1/admin/queue-policy', path) ||
    matchesPath('/api/v1/admin/scheduling-audit-logs', path) ||
    (matchesPath('/api/v1/statistics', path) &&
      !matchesPath('/api/v1/statistics/patients', path) &&
      !matchesPath('/api/v1/statistics/clinical', path))
  ) {
    return process.env.SCHEDULING_SERVICE_URL ?? 'http://localhost:8084';
  }

  return undefined;
}

export function matchesPath(prefix: string, path: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}
