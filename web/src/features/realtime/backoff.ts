/**
 * Exponential backoff with jitter.
 *
 * Returns the delay in milliseconds for a given attempt (0-indexed).
 * Delay formula: min(base * 2^attempt, cap) + rand(0, jitter)
 */
export function calcBackoff(
  attempt: number,
  base = 1000,
  cap = 30_000,
  jitter = 1000,
): number {
  const exp = Math.min(base * Math.pow(2, attempt), cap);
  return exp + Math.random() * jitter;
}
