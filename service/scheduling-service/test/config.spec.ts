import { resolveConfig } from '../src/config';

// Fixture values only; the service reads real values from config.json and .env.
const file = {
  port: 8084,
  jwt: { issuer: 'https://issuer.test', audience: 'aud-test' },
  rateLimit: { max: 10, windowMs: 1000 },
  pagination: { defaultSize: 20, maxSize: 100 },
  timezone: 'Asia/Ho_Chi_Minh',
  reservation: { holdTtlSeconds: 300, expiryJobIntervalMs: 30000, expiryBatchSize: 200 },
  idempotency: { keyVersion: 'v1' },
};
const key32 = Buffer.alloc(32, 7);
const secrets = {
  SCHEDULING_DB_URL: 'postgresql://u:p@db.test:5432/x',
  JWT_SIGNING_KEY: 'k',
  IDEMPOTENCY_ENCRYPTION_KEY: key32.toString('base64'),
};

describe('resolveConfig', () => {
  it('builds the config from config.json and secrets from the environment', () => {
    const r = resolveConfig(file, secrets);
    expect(r).toEqual({
      ok: true,
      config: {
        port: 8084,
        databaseUrl: secrets.SCHEDULING_DB_URL,
        jwt: { issuer: 'https://issuer.test', audience: 'aud-test', signingKey: 'k' },
        rateLimit: { max: 10, windowMs: 1000 },
        pagination: { defaultSize: 20, maxSize: 100 },
        timezone: 'Asia/Ho_Chi_Minh',
        reservation: { holdTtlSeconds: 300, expiryJobIntervalMs: 30000, expiryBatchSize: 200 },
        idempotency: { keyVersion: 'v1', encryptionKey: key32 },
      },
    });
  });

  it('lets environment variables override config.json', () => {
    const r = resolveConfig(file, { ...secrets, PORT: '9000', RATE_LIMIT_MAX: '2', RESERVATION_HOLD_TTL_SECONDS: '2' });
    expect(r.ok && r.config.port).toBe(9000);
    expect(r.ok && r.config.rateLimit.max).toBe(2);
    expect(r.ok && r.config.reservation.holdTtlSeconds).toBe(2);
  });

  it('names a missing config.json key and where it belongs', () => {
    const r = resolveConfig({ ...file, jwt: { audience: 'aud-test' } }, secrets);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.problems).toEqual([
      'Missing config key "jwt.issuer": add it to config.json (or set JWT_ISSUER).',
    ]);
  });

  it('names a missing secret and points to .env', () => {
    const { JWT_SIGNING_KEY, ...rest } = secrets;
    const r = resolveConfig(file, rest);
    expect(!r.ok && r.problems).toEqual(['Missing secret "JWT_SIGNING_KEY": add it to .env (see .env.example).']);
  });

  it('rejects an idempotency key that is not 32 bytes and an unknown time zone', () => {
    const r = resolveConfig(
      { ...file, timezone: 'Mars/Olympus' },
      { ...secrets, IDEMPOTENCY_ENCRYPTION_KEY: Buffer.alloc(16).toString('base64') },
    );
    expect(!r.ok && r.problems).toEqual([
      'Invalid config key "timezone": "Mars/Olympus" is not an IANA time zone.',
      'Invalid secret "IDEMPOTENCY_ENCRYPTION_KEY": must be base64 of exactly 32 bytes (openssl rand -base64 32).',
    ]);
  });

  it('rejects a non-integer number and reports every problem at once', () => {
    const r = resolveConfig({ ...file, pagination: { defaultSize: 20 } }, { PORT: 'abc' });
    expect(!r.ok && r.problems).toEqual([
      'Invalid config key "port": expected an integer.',
      'Missing config key "pagination.maxSize": add it to config.json (or set PAGINATION_MAX_SIZE).',
      'Missing secret "SCHEDULING_DB_URL": add it to .env (see .env.example).',
      'Missing secret "JWT_SIGNING_KEY": add it to .env (see .env.example).',
      'Missing secret "IDEMPOTENCY_ENCRYPTION_KEY": add it to .env (see .env.example).',
    ]);
  });
});
