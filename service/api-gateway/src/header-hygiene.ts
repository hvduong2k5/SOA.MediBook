const exactClientHeaders = new Set([
  'x-user-id',
  'x-user-roles',
  'x-user-permissions',
  'x-data-scopes',
  'x-identity-service-token',
]);

export function stripClientSuppliedHeaders(headers: Record<string, string | string[] | undefined>): void {
  for (const name of Object.keys(headers)) {
    const lower = name.toLowerCase();
    if (exactClientHeaders.has(lower) || lower.startsWith('x-user-') || lower.startsWith('x-internal-')) {
      delete headers[name];
    }
  }
}
