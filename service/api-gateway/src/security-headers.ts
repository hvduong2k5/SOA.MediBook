export function applySecurityHeaders(
  setHeader: (name: string, value: string) => void,
  isProduction: boolean,
): void {
  setHeader('x-content-type-options', 'nosniff');
  setHeader('x-frame-options', 'DENY');
  setHeader('referrer-policy', 'no-referrer');
  if (isProduction) {
    setHeader('strict-transport-security', 'max-age=31536000; includeSubDomains');
  }
}
