export const PATIENT_PROFILE_QUEUE = 'q.identity.patient-profile-created';
export const PATIENT_PROFILE_RETRY_EXCHANGE = 'identity.retry';
export const PATIENT_PROFILE_RETRY_RETURN_EXCHANGE = 'identity.retry.return';
export const PATIENT_PROFILE_DEAD_LETTER_EXCHANGE = 'identity.dlx';

export const PATIENT_PROFILE_RETRY_STAGES = [
  {
    suffix: '5s',
    ttl: 5_000,
    delayQueue: `${PATIENT_PROFILE_QUEUE}.retry.5s`,
    processingQueue: `${PATIENT_PROFILE_QUEUE}.retry-stage.1`,
  },
  {
    suffix: '30s',
    ttl: 30_000,
    delayQueue: `${PATIENT_PROFILE_QUEUE}.retry.30s`,
    processingQueue: `${PATIENT_PROFILE_QUEUE}.retry-stage.2`,
  },
  {
    suffix: '5m',
    ttl: 300_000,
    delayQueue: `${PATIENT_PROFILE_QUEUE}.retry.5m`,
    processingQueue: `${PATIENT_PROFILE_QUEUE}.retry-stage.3`,
  },
] as const;

export const PATIENT_PROFILE_PROCESSING_QUEUES = [
  {
    queue: PATIENT_PROFILE_QUEUE,
    deadLetterExchange: PATIENT_PROFILE_RETRY_EXCHANGE,
    deadLetterRoutingKey: PATIENT_PROFILE_RETRY_STAGES[0].delayQueue,
  },
  {
    queue: PATIENT_PROFILE_RETRY_STAGES[0].processingQueue,
    deadLetterExchange: PATIENT_PROFILE_RETRY_EXCHANGE,
    deadLetterRoutingKey: PATIENT_PROFILE_RETRY_STAGES[1].delayQueue,
  },
  {
    queue: PATIENT_PROFILE_RETRY_STAGES[1].processingQueue,
    deadLetterExchange: PATIENT_PROFILE_RETRY_EXCHANGE,
    deadLetterRoutingKey: PATIENT_PROFILE_RETRY_STAGES[2].delayQueue,
  },
  {
    queue: PATIENT_PROFILE_RETRY_STAGES[2].processingQueue,
    deadLetterExchange: PATIENT_PROFILE_DEAD_LETTER_EXCHANGE,
    deadLetterRoutingKey: PATIENT_PROFILE_QUEUE,
  },
] as const;
