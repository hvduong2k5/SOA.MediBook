import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * Service configuration. Non-sensitive values come from config.json, secrets from .env;
 * an environment variable with the listed name overrides either. Code never supplies values.
 */
export interface AppConfig {
  port: number;
  databaseUrl: string;
  jwt: { issuer: string; audience: string; signingKey: string };
  rateLimit: { max: number; windowMs: number };
  pagination: { defaultSize: number; maxSize: number };
  timezone: string; // IANA zone of the clinic; groups slot availability by local date.
  reservation: { holdTtlSeconds: number; expiryJobIntervalMs: number; expiryBatchSize: number };
  idempotency: { keyVersion: string; encryptionKey: Buffer }; // AES-256-GCM key for stored responses.
}

export const APP_CONFIG = Symbol('APP_CONFIG');

type Kind = 'int' | 'string';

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
  { path: 'rateLimit.max', env: 'RATE_LIMIT_MAX', kind: 'int' },
  { path: 'rateLimit.windowMs', env: 'RATE_LIMIT_WINDOW_MS', kind: 'int' },
  { path: 'pagination.defaultSize', env: 'PAGINATION_DEFAULT_SIZE', kind: 'int' },
  { path: 'pagination.maxSize', env: 'PAGINATION_MAX_SIZE', kind: 'int' },
  { path: 'timezone', env: 'TIMEZONE', kind: 'string' },
  { path: 'reservation.holdTtlSeconds', env: 'RESERVATION_HOLD_TTL_SECONDS', kind: 'int' },
  { path: 'reservation.expiryJobIntervalMs', env: 'RESERVATION_EXPIRY_INTERVAL_MS', kind: 'int' },
  { path: 'reservation.expiryBatchSize', env: 'RESERVATION_EXPIRY_BATCH_SIZE', kind: 'int' },
  { path: 'idempotency.keyVersion', env: 'IDEMPOTENCY_KEY_VERSION', kind: 'string' },
];

const SECRET_KEYS: SecretKey[] = [
  { env: 'SCHEDULING_DB_URL' },
  { env: 'JWT_SIGNING_KEY' },
  { env: 'IDEMPOTENCY_ENCRYPTION_KEY' },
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

function coerce(raw: unknown, kind: Kind): number | string | undefined {
  if (kind === 'string') {
    return typeof raw === 'string' && raw.trim() !== '' ? raw : undefined;
  }
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  return Number.isInteger(n) ? n : undefined;
}

/**
 * Pure resolution of config.json content + environment. Returns every problem at once.
 */
export function resolveConfig(file: unknown, env: NodeJS.ProcessEnv): ConfigResult {
  const problems: string[] = [];
  const values: Record<string, number | string> = {};

  for (const key of FILE_KEYS) {
    const fromEnv = env[key.env];
    const raw = fromEnv !== undefined && fromEnv !== '' ? fromEnv : lookup(file, key.path);
    if (raw === undefined || raw === null || raw === '') {
      problems.push(`Missing config key "${key.path}": add it to config.json (or set ${key.env}).`);
      continue;
    }
    const value = coerce(raw, key.kind);
    if (value === undefined) {
      problems.push(`Invalid config key "${key.path}": expected ${key.kind === 'int' ? 'an integer' : 'a non-empty string'}.`);
      continue;
    }
    values[key.path] = value;
  }

  for (const key of SECRET_KEYS) {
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
        signingKey: values['JWT_SIGNING_KEY'] as string,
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
