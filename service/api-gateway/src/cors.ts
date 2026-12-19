export const DEFAULT_CORS_ORIGINS = ['http://localhost:3000', 'http://localhost:5173', 'http://localhost:4173'];

export function parseCorsOrigins(value: string | undefined): string[] {
  if (!value?.trim()) return [...DEFAULT_CORS_ORIGINS];
  return value.split(',').map((origin) => origin.trim()).filter((origin) => origin.length > 0);
}

export function isAllowedOrigin(origin: string, allowlist: readonly string[]): boolean {
  return allowlist.includes(origin);
}
