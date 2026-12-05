export function routeTarget(path: string): string | undefined {
  if (path === '/.well-known/jwks.json' || path.startsWith('/api/v1/auth/') || path.startsWith('/api/v1/internal/auth/')) return process.env.IDENTITY_SERVICE_URL ?? 'http://localhost:8081';
  if (path.startsWith('/api/v1/patients')) return process.env.CONSUMER_SERVICE_URL ?? 'http://localhost:8082';
  if (path.startsWith('/api/v1/provider')) return process.env.PROVIDER_SERVICE_URL;
  if (path === '/api/v1/affected-appointments' || path.startsWith('/api/v1/affected-appointments/')) return process.env.SCHEDULING_SERVICE_URL;
  if (path.startsWith('/api/v1/availability') || path.startsWith('/api/v1/appointments')) return process.env.SCHEDULING_SERVICE_URL;
  if (path.startsWith('/api/v1/clinical')) return process.env.CLINICAL_SERVICE_URL;
  if (path.startsWith('/api/v1/reminders')) return process.env.REMINDER_SERVICE_URL;
  return undefined;
}
