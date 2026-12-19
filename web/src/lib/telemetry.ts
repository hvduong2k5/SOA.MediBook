const SENSITIVE_KEYS = new Set([
  'token',
  'accesstoken',
  'refreshtoken',
  'authorization',
  'password',
  'phone',
  'email',
  'cccd',
  'patientname',
  'fullname',
  'dateofbirth',
  'address',
]);

/**
 * Redacts any sensitive PII or auth fields before minimal client error logging.
 */
export function sanitizeTelemetryContext(
  context?: Record<string, unknown>,
): Record<string, string> {
  if (!context) return {};
  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(context)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      safe[key] = '[REDACTED]';
    } else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      safe[key] = String(value).slice(0, 120);
    }
  }
  return safe;
}

export function reportClientError(
  error: unknown,
  context?: Record<string, unknown>,
): { name: string; context: Record<string, string> } {
  const name = error instanceof Error ? error.name : 'UnknownError';
  const safeContext = sanitizeTelemetryContext(context);
  if (import.meta.env.DEV) {
    console.warn('[client-error]', name, safeContext);
  }
  return { name, context: safeContext };
}
