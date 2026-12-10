export const PATIENT_PROFILE_RETRY_STEPS = [
  { suffix: '5s', ttl: 5_000 },
  { suffix: '30s', ttl: 30_000 },
  { suffix: '5m', ttl: 300_000 },
] as const;

type DeadLetterEntry = { queue?: string; count?: number };

/** Pick the next delay from RabbitMQ's x-death history, matching Reminder's retry policy. */
export function nextPatientProfileRetryStep(
  queue: string,
  xDeathHeader: unknown,
): (typeof PATIENT_PROFILE_RETRY_STEPS)[number] | undefined {
  const deaths = Array.isArray(xDeathHeader) ? xDeathHeader as DeadLetterEntry[] : [];
  const countFor = (suffix: string): number => {
    const count = deaths.find((entry) => entry.queue === `${queue}.retry.${suffix}`)?.count;
    return typeof count === 'number' && Number.isFinite(count) ? count : 0;
  };

  if (countFor('5s') === 0) return PATIENT_PROFILE_RETRY_STEPS[0];
  if (countFor('30s') === 0) return PATIENT_PROFILE_RETRY_STEPS[1];
  if (countFor('5m') === 0) return PATIENT_PROFILE_RETRY_STEPS[2];
  return undefined;
}
