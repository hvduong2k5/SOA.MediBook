import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * Service configuration. Non-sensitive values come from config.json, secrets from .env;
 * an environment variable with the listed name overrides either. Code never supplies values.
 */
export interface AppConfig {
  port: number;
  databaseUrl: string;
  jwt: JwtConfig;
  rateLimit: { max: number; windowMs: number };
  pagination: { defaultSize: number; maxSize: number };
  timezone: string; // IANA zone of the clinic; groups slot availability by local date.
  reservation: { holdTtlSeconds: number; expiryJobIntervalMs: number; expiryBatchSize: number };
  idempotency: { keyVersion: string; encryptionKey: Buffer }; // AES-256-GCM key for stored responses.
  events: EventsConfig;
}

/**
 * Bearer token verification (#206). `hs256`: shared secret JWT_SIGNING_KEY (dev and tests).
 * `jwks`: RS256/ES256 keys of Identity, fetched by `kid` from jwksUrl and cached; an unknown kid refetches the set
 * at most once per jwksRefreshIntervalMs.
 */
export type JwtConfig = { issuer: string; audience: string } & (
  | { verification: 'hs256'; signingKey: string }
  | { verification: 'jwks'; jwksUrl: string; jwksTimeoutMs: number; jwksRefreshIntervalMs: number }
);

/** RabbitMQ topic exchange, transactional outbox publisher and the DoctorScheduleChanged consumer (#32). */
export interface EventsConfig {
  rabbitmqUrl: string;
  exchange: string;
  producer: string;
  reconnectDelayMs: number; // Wait before the consumer reconnects after the broker goes away.
  connectTimeoutMs: number; // Socket timeout of the consumer's RabbitMQ connect (TCP and AMQP handshake).
  outbox: {
    enabled: boolean;
    pollIntervalMs: number;
    batchSize: number;
    leaseSeconds: number;
    backoffSeconds: number[]; // One retry per entry; the row is dead after the last one fails.
    deadLetterQueue: string;
  };
  scheduleConsumer: {
    enabled: boolean;
    queue: string;
    retryQueue: string;
    deadLetterQueue: string;
    retryDelaysMs: number[]; // One retry per entry, then the message goes to the dead-letter queue.
    prefetch: number;
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');

type Kind = 'int' | 'string' | 'bool' | 'intList';

interface FileKey {
  path: string; // dotted path in config.json
  env: string;
  kind: Kind;
}

interface SecretKey {
  env: string;
}

const FILE_KEYS: FileKey[] = [
  { path: 'port', env: 'PORT', kind: 'int' },
  { path: 'jwt.issuer', env: 'JWT_ISSUER', kind: 'string' },
  { path: 'jwt.audience', env: 'JWT_AUDIENCE', kind: 'string' },
  { path: 'jwt.verification', env: 'JWT_VERIFICATION', kind: 'string' },
  { path: 'rateLimit.max', env: 'RATE_LIMIT_MAX', kind: 'int' },
  { path: 'rateLimit.windowMs', env: 'RATE_LIMIT_WINDOW_MS', kind: 'int' },
  { path: 'pagination.defaultSize', env: 'PAGINATION_DEFAULT_SIZE', kind: 'int' },
  { path: 'pagination.maxSize', env: 'PAGINATION_MAX_SIZE', kind: 'int' },
  { path: 'timezone', env: 'TIMEZONE', kind: 'string' },
  { path: 'reservation.holdTtlSeconds', env: 'RESERVATION_HOLD_TTL_SECONDS', kind: 'int' },
  { path: 'reservation.expiryJobIntervalMs', env: 'RESERVATION_EXPIRY_INTERVAL_MS', kind: 'int' },
  { path: 'reservation.expiryBatchSize', env: 'RESERVATION_EXPIRY_BATCH_SIZE', kind: 'int' },
  { path: 'idempotency.keyVersion', env: 'IDEMPOTENCY_KEY_VERSION', kind: 'string' },
  { path: 'events.exchange', env: 'EVENTS_EXCHANGE', kind: 'string' },
  { path: 'events.producer', env: 'EVENTS_PRODUCER', kind: 'string' },
  { path: 'events.reconnectDelayMs', env: 'EVENTS_RECONNECT_DELAY_MS', kind: 'int' },
  { path: 'events.connectTimeoutMs', env: 'EVENTS_CONNECT_TIMEOUT_MS', kind: 'int' },
  { path: 'events.outbox.enabled', env: 'OUTBOX_ENABLED', kind: 'bool' },
  { path: 'events.outbox.pollIntervalMs', env: 'OUTBOX_POLL_INTERVAL_MS', kind: 'int' },
  { path: 'events.outbox.batchSize', env: 'OUTBOX_BATCH_SIZE', kind: 'int' },
  { path: 'events.outbox.leaseSeconds', env: 'OUTBOX_LEASE_SECONDS', kind: 'int' },
  { path: 'events.outbox.backoffSeconds', env: 'OUTBOX_BACKOFF_SECONDS', kind: 'intList' },
  { path: 'events.outbox.deadLetterQueue', env: 'OUTBOX_DEAD_LETTER_QUEUE', kind: 'string' },
  { path: 'events.scheduleConsumer.enabled', env: 'SCHEDULE_CONSUMER_ENABLED', kind: 'bool' },
  { path: 'events.scheduleConsumer.queue', env: 'SCHEDULE_CONSUMER_QUEUE', kind: 'string' },
  { path: 'events.scheduleConsumer.retryQueue', env: 'SCHEDULE_CONSUMER_RETRY_QUEUE', kind: 'string' },
  { path: 'events.scheduleConsumer.deadLetterQueue', env: 'SCHEDULE_CONSUMER_DEAD_LETTER_QUEUE', kind: 'string' },
  { path: 'events.scheduleConsumer.retryDelaysMs', env: 'SCHEDULE_CONSUMER_RETRY_DELAYS_MS', kind: 'intList' },
  { path: 'events.scheduleConsumer.prefetch', env: 'SCHEDULE_CONSUMER_PREFETCH', kind: 'int' },
];

/** Read only when jwt.verification is "jwks". */
const JWKS_KEYS: FileKey[] = [
  { path: 'jwt.jwksUrl', env: 'JWT_JWKS_URL', kind: 'string' },
  { path: 'jwt.jwksTimeoutMs', env: 'JWT_JWKS_TIMEOUT_MS', kind: 'int' },
  { path: 'jwt.jwksRefreshIntervalMs', env: 'JWT_JWKS_REFRESH_INTERVAL_MS', kind: 'int' },
];

const VERIFICATION_MODES = ['hs256', 'jwks'];

const SECRET_KEYS: SecretKey[] = [
  { env: 'SCHEDULING_DB_URL' },
  { env: 'JWT_SIGNING_KEY' },
  { env: 'IDEMPOTENCY_ENCRYPTION_KEY' },
  { env: 'RABBITMQ_URL' },
];

function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export type ConfigResult = { ok: true; config: AppConfig } | { ok: false; problems: string[] };

function lookup(obj: unknown, dotted: string): unknown {
  return dotted.split('.').reduce<unknown>(
    (acc, part) => (acc !== null && typeof acc === 'object' ? (acc as Record<string, unknown>)[part] : undefined),
    obj,
  );
}

type Value = number | string | boolean | number[];

const KIND_TEXT: Record<Kind, string> = {
  int: 'an integer',
  string: 'a non-empty string',
  bool: 'true or false',
  intList: 'a non-empty list of positive integers (JSON array, or comma-separated in the environment)',
};

function toInt(raw: unknown): number | undefined {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  return Number.isInteger(n) ? n : undefined;
}

function coerce(raw: unknown, kind: Kind): Value | undefined {
  switch (kind) {
    case 'string':
      return typeof raw === 'string' && raw.trim() !== '' ? raw : undefined;
    case 'int':
      return toInt(raw);
    case 'bool':
      if (typeof raw === 'boolean') return raw;
      return raw === 'true' ? true : raw === 'false' ? false : undefined;
    case 'intList': {
      const items = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
      const list = items.map(toInt);
      return list.length > 0 && list.every((n) => n !== undefined && n > 0) ? (list as number[]) : undefined;
    }
  }
}

/**
 * Pure resolution of config.json content + environment. Returns every problem at once.
 */
export function resolveConfig(file: unknown, env: NodeJS.ProcessEnv): ConfigResult {
  const problems: string[] = [];
  const values: Record<string, Value> = {};

  const readFileKey = (key: FileKey): void => {
    const fromEnv = env[key.env];
    const raw = fromEnv !== undefined && fromEnv !== '' ? fromEnv : lookup(file, key.path);
    if (raw === undefined || raw === null || raw === '') {
      problems.push(`Missing config key "${key.path}": add it to config.json (or set ${key.env}).`);
      return;
    }
    const value = coerce(raw, key.kind);
    if (value === undefined) {
      problems.push(`Invalid config key "${key.path}": expected ${KIND_TEXT[key.kind]}.`);
      return;
    }
    values[key.path] = value;
  };
  FILE_KEYS.forEach(readFileKey);

  const verification = values['jwt.verification'];
  if (typeof verification === 'string' && !VERIFICATION_MODES.includes(verification)) {
    problems.push('Invalid config key "jwt.verification": expected "hs256" or "jwks".');
  }
  if (verification === 'jwks') {
    JWKS_KEYS.forEach(readFileKey);
    const url = values['jwt.jwksUrl'];
    if (typeof url === 'string' && !/^https?:\/\/[^/\s]+/.test(url)) {
      problems.push(`Invalid config key "jwt.jwksUrl": "${url}" is not an http(s) URL.`);
    }
  }

  for (const key of SECRET_KEYS) {
    if (key.env === 'JWT_SIGNING_KEY' && verification === 'jwks') continue; // jwks mode verifies with public keys
    const raw = env[key.env];
    if (raw === undefined || raw.trim() === '') {
      problems.push(`Missing secret "${key.env}": add it to .env (see .env.example).`);
      continue;
    }
    values[key.env] = raw;
  }

  if (typeof values['timezone'] === 'string' && !isValidTimeZone(values['timezone'])) {
    problems.push(`Invalid config key "timezone": "${values['timezone']}" is not an IANA time zone.`);
  }
  let encryptionKey: Buffer | undefined;
  if (typeof values['IDEMPOTENCY_ENCRYPTION_KEY'] === 'string') {
    encryptionKey = Buffer.from(values['IDEMPOTENCY_ENCRYPTION_KEY'], 'base64');
    if (encryptionKey.length !== 32) {
      problems.push('Invalid secret "IDEMPOTENCY_ENCRYPTION_KEY": must be base64 of exactly 32 bytes (openssl rand -base64 32).');
    }
  }

  if (problems.length > 0) return { ok: false, problems };

  return {
    ok: true,
    config: {
      port: values['port'] as number,
      databaseUrl: values['SCHEDULING_DB_URL'] as string,
      jwt: {
        issuer: values['jwt.issuer'] as string,
        audience: values['jwt.audience'] as string,
        ...(verification === 'jwks'
          ? {
              verification,
              jwksUrl: values['jwt.jwksUrl'] as string,
              jwksTimeoutMs: values['jwt.jwksTimeoutMs'] as number,
              jwksRefreshIntervalMs: values['jwt.jwksRefreshIntervalMs'] as number,
            }
          : { verification: 'hs256', signingKey: values['JWT_SIGNING_KEY'] as string }),
      },
      rateLimit: {
        max: values['rateLimit.max'] as number,
        windowMs: values['rateLimit.windowMs'] as number,
      },
      pagination: {
        defaultSize: values['pagination.defaultSize'] as number,
        maxSize: values['pagination.maxSize'] as number,
      },
      timezone: values['timezone'] as string,
      reservation: {
        holdTtlSeconds: values['reservation.holdTtlSeconds'] as number,
        expiryJobIntervalMs: values['reservation.expiryJobIntervalMs'] as number,
        expiryBatchSize: values['reservation.expiryBatchSize'] as number,
      },
      idempotency: {
        keyVersion: values['idempotency.keyVersion'] as string,
        encryptionKey: encryptionKey as Buffer,
      },
      events: {
        rabbitmqUrl: values['RABBITMQ_URL'] as string,
        exchange: values['events.exchange'] as string,
        producer: values['events.producer'] as string,
        reconnectDelayMs: values['events.reconnectDelayMs'] as number,
        connectTimeoutMs: values['events.connectTimeoutMs'] as number,
        outbox: {
          enabled: values['events.outbox.enabled'] as boolean,
          pollIntervalMs: values['events.outbox.pollIntervalMs'] as number,
          batchSize: values['events.outbox.batchSize'] as number,
          leaseSeconds: values['events.outbox.leaseSeconds'] as number,
          backoffSeconds: values['events.outbox.backoffSeconds'] as number[],
          deadLetterQueue: values['events.outbox.deadLetterQueue'] as string,
        },
        scheduleConsumer: {
          enabled: values['events.scheduleConsumer.enabled'] as boolean,
          queue: values['events.scheduleConsumer.queue'] as string,
          retryQueue: values['events.scheduleConsumer.retryQueue'] as string,
          deadLetterQueue: values['events.scheduleConsumer.deadLetterQueue'] as string,
          retryDelaysMs: values['events.scheduleConsumer.retryDelaysMs'] as number[],
          prefetch: values['events.scheduleConsumer.prefetch'] as number,
        },
      },
    },
  };
}

/** Service root: the folder holding package.json, config.json and .env (src/ and dist/ sit one level below). */
const SERVICE_ROOT = join(__dirname, '..');

/**
 * Reads config.json and .env from the service root. On any problem, prints a short red error and exits(1).
 */
export function loadConfigOrExit(): AppConfig {
  const envPath = join(SERVICE_ROOT, '.env');
  if (existsSync(envPath)) process.loadEnvFile(envPath); // Variables already set in the shell win.

  const configPath = join(SERVICE_ROOT, 'config.json');
  let file: unknown;
  try {
    file = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (err) {
    const reason = (err as NodeJS.ErrnoException).code === 'ENOENT' ? 'file not found' : 'not valid JSON';
    exitWithProblems([`Cannot read ${configPath}: ${reason}.`]);
  }

  const result = resolveConfig(file, process.env);
  if (!result.ok) exitWithProblems(result.problems);
  return result.config;
}

function exitWithProblems(problems: string[]): never {
  const red = (s: string) => `\x1b[31m${s}\x1b[0m`;
  process.stderr.write(red('✖ scheduling-service: configuration error') + '\n');
  for (const p of problems) process.stderr.write(red(`  - ${p}`) + '\n');
  process.exit(1);
}
